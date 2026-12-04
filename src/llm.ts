// LLM calls: analyze the input once (English), then write localized content per language x audience.
// Provider: Google Gemini if GEMINI_API_KEY is set (free tier), otherwise Anthropic Claude.
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { MODEL, GEMINI_MODELS, LANGS, AUDIENCES, ICON_KEYS, OFFICIAL, type LangCode, type Audience } from "./config.js";

export const PROVIDER = process.env.GEMINI_API_KEY ? "gemini" : "claude";

let client: Anthropic | null = null;
function claude(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("No AI key found. Add GEMINI_API_KEY (free) or ANTHROPIC_API_KEY to .env (see .env.example).");
  client ??= new Anthropic();
  return client;
}
let gclient: GoogleGenAI | null = null;
function gemini(): GoogleGenAI {
  gclient ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  return gclient;
}

// Gemini's responseJsonSchema accepts a JSON-Schema subset: drop keys it does not know.
function cleanSchema(s: any): any {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (s && typeof s === "object") {
    const o: any = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === "$schema" || k === "additionalProperties") continue;
      o[k] = cleanSchema(v);
    }
    return o;
  }
  return s;
}

const Icon = z.enum(ICON_KEYS as [string, ...string[]]);

export const AnalysisSchema = z.object({
  isScamRelated: z.boolean().describe("false if the input has nothing to do with fraud/scams"),
  inputKind: z.enum(["scam_itself", "about_a_scam"]).describe("scam_itself = the actual scam message/call/site/offer; about_a_scam = news, advisory or victim story"),
  scamType: z.string().describe("Short English name, e.g. 'Digital arrest scam', 'Fake KYC update scam'"),
  summary: z.string().describe("2 sentences in English: how this scam works, from the victim's point of view. Never explain how to run it."),
  hook: z.string().describe("Scroll-stopping English hook, max 8 words, e.g. 'Police will NEVER arrest you on video call'"),
  warningSigns: z.array(z.object({ sign: z.string().describe("max 10 words"), icon: Icon })).min(2).max(4),
  targets: z.string().describe("Who this scam targets"),
  whatToDo: z.array(z.string()).min(2).max(3).describe("Protective actions. Reporting advice must only point to 1930, cybercrime.gov.in, or Chakshu on sancharsaathi.gov.in"),
  messageSnippet: z.string().nullable().describe("If the input is a scam message: its opening line paraphrased in max 8 words, personal details removed, links written as hxxp://name[.]tld. Else null."),
  personNames: z.array(z.string()).describe("Every real person name found in the input (victims, scammers, officers) so they can be removed"),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

export const ContentSchema = z.object({
  scamType: z.string().describe("Short scam name in the target language, max 4 words"),
  snippet: z.string().nullable().describe("The analysis messageSnippet translated into the target language, max 8 words; null if the analysis snippet is null"),
  poster: z.object({
    headline: z.string().describe("max 6 words, the hook"),
    subhead: z.string().describe("max 10 words: what the scam is"),
    signs: z.array(z.string().describe("max 6 words")).min(3).max(3),
    action: z.string().describe("max 8 words: the single most important thing to do"),
  }),
  carousel: z.array(z.object({
    title: z.string().describe("max 5 words"),
    body: z.string().describe("max 7 words; title+body together max 12 words"),
    icon: Icon,
  })).min(3).max(5).describe("Content slides in order: what happens, each warning sign, what to do. One idea per slide."),
  reel: z.object({
    hook: z.string().describe("max 7 words, spoken in the first 2 seconds"),
    scenes: z.array(z.object({
      title: z.string().describe("max 4 words shown big on screen"),
      say: z.string().describe("one spoken sentence, max 14 words; also used as the caption"),
      icon: Icon,
    })).min(3).max(4),
  }),
  altText: z.object({
    poster: z.string(),
    carousel: z.string(),
  }).describe("Accessible image descriptions in the target language"),
  shareText: z.string().describe("WhatsApp forward message in the target language, max 35 words, ending with the advice to call 1930 written in the target language. No other links or numbers."),
});
export type Content = z.infer<typeof ContentSchema>;

const SAFETY_RULES = `
SAFETY RULES (mandatory):
- Never include any personal detail: names, phone numbers, UPI IDs, account numbers, addresses. Use "[hidden]" if needed.
- Never write a live link. If you must mention a scam link, write it like hxxp://fake-site[.]in
- Explain warning signs only. Never explain how to run, script or improve the scam.
- Advice and reporting: only ${OFFICIAL.helpline} (National Cyber Crime Helpline), ${OFFICIAL.portal}, and Chakshu on ${OFFICIAL.chakshu}. Never name any other number, app or website, not even other government or bank websites: say "the official website/app you already use" or "your bank's number on your passbook/card" instead.
- Do not name real companies/banks/brands as culprits; say "your bank", "a courier company", "police" generically.
- No victim-blaming, no stereotypes about region, religion, gender, age or class. Empathetic tone.
`;

async function callTool<T>(schema: z.ZodType<T>, toolName: string, system: string, content: Anthropic.ContentBlockParam[], maxTokens = 4000): Promise<T> {
  if (PROVIDER === "gemini") return callGemini(schema, system, content);
  const input_schema = z.toJSONSchema(schema, { target: "draft-7" }) as Anthropic.Tool.InputSchema;
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const msgs: Anthropic.MessageParam[] = [{ role: "user", content }];
    if (lastErr) msgs.push({ role: "assistant", content: "I will fix the problems." }, { role: "user", content: `Your previous output failed validation: ${lastErr}. Call the tool again with corrected values.` });
    const res = await claude().messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      tools: [{ name: toolName, description: "Return the structured result", input_schema }],
      tool_choice: { type: "tool", name: toolName },
      messages: msgs,
    });
    const block = res.content.find((b) => b.type === "tool_use");
    const parsed = schema.safeParse(block && "input" in block ? block.input : undefined);
    if (parsed.success) return parsed.data;
    lastErr = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 1500);
  }
  throw new Error(`Claude output failed validation: ${lastErr}`);
}

async function callGemini<T>(schema: z.ZodType<T>, system: string, content: Anthropic.ContentBlockParam[]): Promise<T> {
  const responseJsonSchema = cleanSchema(z.toJSONSchema(schema, { target: "draft-7", io: "input" }));
  const parts: any[] = content.map((b: any) =>
    b.type === "image" ? { inlineData: { mimeType: b.source.media_type, data: b.source.data } } : { text: b.text },
  );
  let lastErr = "";
  let mi = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const p = lastErr ? [...parts, { text: `Your previous answer failed validation: ${lastErr}. Answer again with corrected values.` }] : parts;
    let raw = "";
    try {
      const res = await gemini().models.generateContent({
        model: GEMINI_MODELS[mi],
        contents: [{ role: "user", parts: p }],
        config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema, temperature: 0.6 },
      });
      raw = res.text ?? "";
    } catch (e: any) {
      const msg = String(e?.message || e);
      // Model missing for this key, or quota hit: move to the next model in the list.
      if (/404|NOT_FOUND|429|RESOURCE_EXHAUSTED/i.test(msg) && mi < GEMINI_MODELS.length - 1) {
        mi++;
        continue;
      }
      // Free tier: back off on rate limits / overload, then retry.
      if (/429|RESOURCE_EXHAUSTED|503|UNAVAILABLE|overloaded/i.test(msg) && attempt < 5) {
        await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
        continue;
      }
      throw new Error(`Gemini request failed: ${msg.slice(0, 500)}`);
    }
    let json: unknown;
    try { json = JSON.parse(raw); } catch { lastErr = "response was not valid JSON"; continue; }
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;
    lastErr = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 1500);
  }
  throw new Error(`Gemini output failed validation: ${lastErr}`);
}

export interface AnalyzeInput {
  text?: string; // already-redacted text
  image?: { mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; base64: string };
  sourceNote: string; // e.g. "SMS screenshot", "news article"
}

export async function analyze(inp: AnalyzeInput): Promise<Analysis> {
  const system = `You are a fraud-awareness analyst for India working with official cyber-crime guidance (I4C, RBI, DoT). You read a scam or a story about a scam and extract an accurate, protective analysis for public-awareness content.
Known patterns to recognise: digital arrest (fake police/CBI/customs video calls), fake KYC/account block, job/task scams (like videos, then deposit), fake e-challan links, electricity bill disconnection, courier/parcel with drugs, lottery/prize, loan apps, investment/stock tips groups, UPI collect request / QR scams ("scan to receive money" is always false), OTP sharing, sextortion, impersonating relatives/officials.
${SAFETY_RULES}`;
  const content: Anthropic.ContentBlockParam[] = [];
  if (inp.image) content.push({ type: "image", source: { type: "base64", media_type: inp.image.mediaType, data: inp.image.base64 } });
  content.push({
    type: "text",
    text: `Input type: ${inp.sourceNote}.\n${inp.text ? `Input text (personal details already masked):\n"""\n${inp.text.slice(0, 15000)}\n"""` : "Read the attached image carefully (it may be a screenshot of a message, website, QR code or offer)."}\n\nAnalyze it with the tool.`,
  });
  return callTool(AnalysisSchema, "scam_analysis", system, content, 3000);
}

// Websites mentioned as advice, other than the official ones (scam links written as hxxp/[.] are fine).
function unofficialSites(text: string): string[] {
  const found = text.match(/\b(?:[a-z0-9-]+\.)+(?:gov\.in|nic\.in|co\.in|in|com|org|net|app|info)\b/gi) ?? [];
  return [...new Set(found.filter((d) => !/(^|\.)(cybercrime\.gov\.in|sancharsaathi\.gov\.in)$/i.test(d)))];
}

const wc = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export async function localize(a: Analysis, lang: LangCode, audience: Audience): Promise<Content> {
  const L = LANGS[lang];
  const system = `You write viral, accurate scam-awareness content for India: WhatsApp forwards, Instagram carousels, reels and printed posters.
Write natively in ${L.name} (${L.native}) as people actually speak it, not a stiff word-for-word translation. ${lang === "hi" ? "Use simple everyday Hindi in Devanagari; common English words like OTP, UPI, KYC, link, app are fine." : ""}${lang === "en" ? "Use simple Indian English." : ""}${lang !== "en" && lang !== "hi" ? `Use the ${L.name} script; common English words like OTP, UPI, KYC may stay in English.` : ""}
Audience: ${AUDIENCES[audience]}.
Style: pictures-first, very few words, one idea per line, strong verbs, no exclamation spam, no emojis.
Strictly respect word limits (count words separated by spaces).
${SAFETY_RULES}`;
  const user = `Scam analysis (English, verified):\n${JSON.stringify(a, null, 2)}\n\nWrite the content in ${L.name} for the tool. The official-help end slide/end card with 1930, ${OFFICIAL.portal} and Chakshu is added automatically, so do not repeat helpline details in carousel slides; the poster action and reel can still say "call 1930".`;
  const schema = ContentSchema.superRefine((c, ctx) => {
    const bad = unofficialSites(JSON.stringify(c));
    if (bad.length) ctx.addIssue({ code: "custom", path: [], message: `mentions non-official websites ${bad.join(", ")}; only ${OFFICIAL.portal} and ${OFFICIAL.chakshu} are allowed` });
    c.carousel.forEach((s, i) => {
      if (wc(s.title) + wc(s.body) > 12) ctx.addIssue({ code: "custom", path: ["carousel", i], message: `slide has ${wc(s.title) + wc(s.body)} words; max 12 for title+body` });
    });
    if (wc(c.poster.headline) > 8) ctx.addIssue({ code: "custom", path: ["poster", "headline"], message: "max 6 words" });
    c.reel.scenes.forEach((s, i) => {
      if (wc(s.say) > 20) ctx.addIssue({ code: "custom", path: ["reel", "scenes", i, "say"], message: "max 14 words" });
    });
  });
  return callTool(schema, "awareness_content", system, [{ type: "text", text: user }], 4000);
}

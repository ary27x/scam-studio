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

export const AnalysisSchema = z
  .object({
    verdict: z
      .enum(["scam_related", "uncertain", "unrelated"])
      .describe("scam_related = clear evidence of a scam or a source describing one; uncertain = a concerning claim without enough evidence; unrelated = ordinary or irrelevant input"),
    verificationTarget: z
      .enum(["caller", "debit", "other"])
      .nullable()
      .describe("For an uncertain verdict: caller = verify who called, debit = verify whether an account was debited, other = all other unclear cases. Null for any other verdict."),
    reportedOfficialCallerId: z
      .enum([OFFICIAL.helpline])
      .nullable()
      .describe(
        "Return the official number only if it matches the displayed or reported incoming caller ID exactly. Return null for outgoing calls, mentions of the helpline by name, and other numbers.",
      ),
    inputKind: z.enum(["scam_itself", "about_a_scam"]).describe("scam_itself = a direct message, call, site or offer under review; about_a_scam = news, advisory or a story describing an incident"),
    scamType: z.string().describe("Short English name, e.g. 'Digital arrest scam', 'Fake KYC update scam'"),
    summary: z.string().describe("2 sentences in English: how this scam works, from the victim's point of view. Never explain how to run it."),
    hook: z.string().describe("Scroll-stopping English hook, max 8 words, e.g. 'Police will NEVER arrest you on video call'"),
    warningSigns: z
      .array(z.object({ sign: z.string().describe("One source-supported warning sign, max 10 words"), icon: Icon }))
      .max(4)
      .describe("2–4 source-supported signs for scam_related; empty for uncertain or unrelated"),
    targets: z.string().describe("Who this scam targets"),
    whatToDo: z.array(z.string()).max(3).describe("Protective actions. Reporting advice must only point to 1930, cybercrime.gov.in, or Chakshu on sancharsaathi.gov.in"),
    messageSnippet: z
      .string()
      .nullable()
      .describe("If the input is a scam message: its opening line paraphrased in max 8 words, personal details removed, links written as hxxp://name[.]tld. Else null."),
    personNames: z.array(z.string()).describe("Every real person name found in the input (victims, scammers, officers) so they can be removed"),
    detailOwners: z
      .array(
        z.object({
          token: z.string().describe('A hidden-detail token copied exactly from the input, e.g. "[phone-1 hidden]"'),
          owner: z
            .enum(["suspected_scammer", "victim_or_reporter", "official_or_genuine", "unclear"])
            .describe(
              "suspected_scammer = the input ties it to the scam or the scammer: the number that called or messaged, a link they sent, the scam website, app or group the story describes (e.g. 'the website was ...'), the UPI ID or account victims were asked to pay to, their email or handle. victim_or_reporter = belongs to the person targeted, the writer, or their family (e.g. 'her UPI ID', 'my number'), including accounts that received money from the scammer. official_or_genuine = a real bank, police or helpline contact. unclear = anything else.",
            ),
        }),
      )
      .describe("One entry for EVERY token of the form [type-N hidden] in the input text, for every verdict including uncertain. Empty only if the input has no such tokens."),
  })
  .superRefine((analysis, ctx) => {
    if (analysis.verdict !== "scam_related") return;
    if (analysis.warningSigns.length < 2)
      ctx.addIssue({ code: "custom", path: ["warningSigns"], message: "A scam warning needs at least two source-supported signs. Use uncertain if the source does not support them." });
    if (analysis.whatToDo.length < 2) ctx.addIssue({ code: "custom", path: ["whatToDo"], message: "Provide at least two protective actions for a scam warning." });
    checkAccuracy(analysis, ctx);
  });
export type Analysis = z.infer<typeof AnalysisSchema>;

export const ContentSchema = z.object({
  scamType: z.string().describe("Short scam name in the target language, max 4 words"),
  snippet: z.string().nullable().describe("The analysis messageSnippet translated into the target language, max 8 words; null if the analysis snippet is null"),
  poster: z.object({
    headline: z.string().describe("max 6 words, the hook"),
    subhead: z.string().describe("max 10 words: what the scam is"),
    signs: z.array(z.string().describe("One of the analysis warning signs, max 6 words")).min(2).max(4),
    action: z.string().describe("max 8 words: the single most important thing to do"),
  }),
  carousel: z
    .array(
      z.object({
        title: z.string().describe("max 5 words"),
        body: z.string().describe("max 7 words; title+body together max 12 words"),
        icon: Icon,
      }),
    )
    .min(3)
    .max(5)
    .describe("Content slides in order: what happens, each warning sign, what to do. One idea per slide."),
  reel: z.object({
    hook: z.string().describe("max 7 words, spoken in the first 2 seconds"),
    scenes: z
      .array(
        z.object({
          title: z.string().describe("max 4 words shown big on screen"),
          say: z.string().describe("one spoken sentence, max 14 words; also used as the caption"),
          icon: Icon,
        }),
      )
      .min(3)
      .max(4),
  }),
  altText: z
    .object({
      poster: z.string(),
      carousel: z.string(),
    })
    .describe("Accessible image descriptions in the target language"),
  shareText: z.string().describe("WhatsApp forward message in the target language, max 35 words. If it mentions 1930, say when to call. No links or other numbers."),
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

const ACCURACY_RULES = `
ACCURACY RULES:
- Ground each case detail in the source. Preserve the communication channel, what was requested, and whether money was sent or lost. An SMS asking for an OTP is not evidence of a phone call. A demand to transfer money is not a request for bank account details.
- Separate what the source actually shows or reports from general safety advice. Do not treat allegations, a debit alert, or an unverified message as confirmation of what happened. Preserve uncertainty when shortening or translating, including in headlines, captions, and share text.
- UPI: receiving money does not require entering a UPI PIN. Using the PIN to approve an outgoing payment can debit money. Never claim that scanning a QR code or entering a PIN alone always debits money or empties the account.
- Job and task scams: focus on demands to pay to unlock tasks or withdraw earnings when present. Being offered payment for likes or ratings alone does not prove fraud.
- For suspicious calls, SMS, or WhatsApp messages, Chakshu is an official reporting option. For financial loss or a confirmed unauthorized debit, prioritize 1930 or cybercrime.gov.in. Digital arrest threats can be reported via 1930 or cybercrime.gov.in even if no money was sent.
`;

const ACCURACY_CHECKS = [
  {
    patterns: [
      /\bpin\s+(?:always\s+(?:sends|debits|deducts|withdraws)|(?:will\s+(?:empty|drain)|empties|drains)\s+(?:your|the)\s+account)\b/i,
      /(?:\bpin\b|पिन)\s+(?:डाल|भर)(?:ते ही|ने से)\s+(?:हमेशा[^"।\n]{0,35}पैसे कट|खाता खाली (?:हो|कर))/iu,
      /(?:\bpin\b|पिन)\s+(?:सिर्फ|केवल)\s+पैसे भेजने के लिए/iu,
    ],
    correction: "Receiving money does not require a UPI PIN. Explain that a PIN can authorize an outgoing payment and avoid claiming it always debits money or empties the account.",
  },
  {
    patterns: [/\bno real job pays (?:you )?(?:for|to) (?:likes?|liking|rating)\b/i],
    correction: "Use the demand for an upfront deposit or a withdrawal fee as the job scam warning sign instead of a blanket claim about paid online tasks.",
  },
];

function checkAccuracy(value: Analysis | Content, ctx: z.RefinementCtx) {
  const serialized = JSON.stringify(value);
  for (const { patterns, correction } of ACCURACY_CHECKS) {
    if (patterns.some((pattern) => pattern.test(serialized))) ctx.addIssue({ code: "custom", message: correction });
  }
}

async function callTool<T>(schema: z.ZodType<T>, toolName: string, system: string, content: Anthropic.ContentBlockParam[], maxTokens = 4000): Promise<T> {
  if (PROVIDER === "gemini") return callGemini(schema, system, content);
  const input_schema = z.toJSONSchema(schema, { target: "draft-7" }) as Anthropic.Tool.InputSchema;
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const msgs: Anthropic.MessageParam[] = [{ role: "user", content }];
    if (lastErr)
      msgs.push(
        { role: "assistant", content: "I will fix the problems." },
        { role: "user", content: `Your previous output failed validation: ${lastErr}. Call the tool again with corrected values.` },
      );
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
    lastErr = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ")
      .slice(0, 1500);
  }
  throw new Error(`Claude output failed validation: ${lastErr}`);
}

/** Plain-text multi-turn Gemini call (used by the website assistant). Same client and model fallback as content generation. */
export async function geminiChat(system: string, turns: { role: "user" | "model"; text: string }[]): Promise<string> {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set");
  const contents = turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] }));
  let mi = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await gemini().models.generateContent({
        model: GEMINI_MODELS[mi],
        contents,
        config: { systemInstruction: system, temperature: 0.4, maxOutputTokens: 900 },
      });
      const text = (res.text ?? "").trim();
      if (text) return text;
    } catch (e: any) {
      const msg = String(e?.message || e);
      if (/404|NOT_FOUND|429|RESOURCE_EXHAUSTED/i.test(msg) && mi < GEMINI_MODELS.length - 1) {
        mi++;
        continue;
      }
      if (/429|RESOURCE_EXHAUSTED|503|UNAVAILABLE|overloaded/i.test(msg) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      throw new Error(`Gemini request failed: ${msg.slice(0, 300)}`);
    }
  }
  throw new Error("Gemini returned an empty answer");
}

async function callGemini<T>(schema: z.ZodType<T>, system: string, content: Anthropic.ContentBlockParam[]): Promise<T> {
  const responseJsonSchema = cleanSchema(z.toJSONSchema(schema, { target: "draft-7", io: "input" }));
  const parts: any[] = content.map((b: any) => (b.type === "image" ? { inlineData: { mimeType: b.source.media_type, data: b.source.data } } : { text: b.text }));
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
    try {
      json = JSON.parse(raw);
    } catch {
      lastErr = "response was not valid JSON";
      continue;
    }
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;
    lastErr = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ")
      .slice(0, 1500);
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
Known patterns to recognise: digital arrest, fake KYC/account block, job/task scams, fake e-challan links, electricity bill disconnection, courier/parcel impersonation, lottery/prize, loan apps, investment/stock tips groups, UPI collect request or QR scams, OTP requests, sextortion, and impersonation.
Use scam_related for a scam supported by the input or a source clearly discussing one. A caller's claimed identity or displayed number, including ${OFFICIAL.helpline}, does not establish who called or whether the call was a scam. A short report like "I got a scam call from [number hidden]" is uncertain with verificationTarget caller. If the caller impersonates an authority and asks for an OTP or payment, evaluate those concrete warning signs. Never identify a caller from a displayed number alone.
Return reportedOfficialCallerId as "${OFFICIAL.helpline}" only if the source says the incoming call was from ${OFFICIAL.helpline} or that the incoming number displayed was exactly ${OFFICIAL.helpline}. Compare numerals by their numeric value even if shown in a local script. Use null if the caller only claims to represent the helpline, tells someone to call ${OFFICIAL.helpline}, or if someone contacts ${OFFICIAL.helpline} separately for help. Use null for a longer incoming number that contains these digits, such as ${OFFICIAL.helpline}1.
An ordinary KYC reminder directing someone to their bank's own app or branch, without asking for credentials or payment, is unrelated. An outgoing call to the official helpline, with no described scam incident, is also unrelated. A debit notification the recipient has not verified, without other evidence, is uncertain with verificationTarget debit. Use verificationTarget other for all other uncertain cases. For uncertain and unrelated verdicts, use empty strings, empty warning signs and actions, and a null snippet for unused scam-specific fields.
${SAFETY_RULES}
${ACCURACY_RULES}`;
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
If the analysis verdict is uncertain, write general prevention guidance. Present listed signs as things to watch for, including in the headlines, reel narration and share text. Do not claim that any sign occurred, that a number is fraudulent, or that anyone lost money. Keep any reporting advice conditional on the situation.
${SAFETY_RULES}
${ACCURACY_RULES}`;
  const user = `Source-grounded analysis (English):\n${JSON.stringify(a, null, 2)}\n\nWrite the content in ${L.name} without adding case details beyond the analysis. Use the same ${a.warningSigns.length} warning signs in the poster in the same order. The official-help end slide/end card with 1930, ${OFFICIAL.portal} and Chakshu is added automatically, so do not repeat helpline details in carousel slides; the poster action and reel can still say "call 1930" where appropriate.`;
  const schema = ContentSchema.superRefine((c, ctx) => {
    checkAccuracy(c, ctx);
    if (c.poster.signs.length !== a.warningSigns.length)
      ctx.addIssue({ code: "custom", path: ["poster", "signs"], message: `Use the ${a.warningSigns.length} analyzed warning signs in the same order.` });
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

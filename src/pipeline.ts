// End-to-end: input -> normalize -> redact -> analyze -> localize -> render -> manifest.
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { LANGS, BRAND, OFFICIAL, type LangCode, type Audience } from "./config.js";
import { normalize, type RawInput } from "./ingest.js";
import { analyze, localize, PROVIDER, type Analysis, type Content } from "./llm.js";
import { redact, redactDeep, audit, type RedactionReport } from "./safety.js";
import { renderPoster, renderCarousel, renderReel } from "./render.js";
import { tokenizeIndicators, pickScammerIndicators, scrubTokens, type Indicator } from "./indicators.js";
import { recordIndicators, scamDbEnabled } from "./scamdb.js";
import type { ProgressEvent } from "./progress.js";

export type Format = "reel" | "carousel" | "poster";
export class InputAssessmentError extends Error {
  constructor(
    readonly code: "unrelated" | "official_caller_id",
    message: string,
  ) {
    super(message);
  }
}

const GENERAL_GUIDANCE = {
  caller: {
    scamType: "Suspicious call",
    summary: "A suspicious call was reported. The details provided cannot establish who called or what they wanted.",
    hook: "Suspicious call? Pause before you act.",
    warningSigns: [
      { sign: "Watch for requests for OTPs or PINs", icon: "otp" },
      { sign: "Watch for pressure to pay immediately", icon: "rupee" },
    ],
    whatToDo: ["Hang up and verify through a trusted official channel.", "Keep OTPs and PINs private.", `If you lost money to fraud, dial ${OFFICIAL.helpline} promptly.`],
  },
  debit: {
    scamType: "Unverified debit alert",
    summary: "A debit alert was reported. The details provided do not establish whether money was debited.",
    hook: "Unexpected debit alert? Check your bank app.",
    warningSigns: [
      { sign: "Watch for links asking you to sign in", icon: "link" },
      { sign: "Watch for requests to share bank codes", icon: "otp" },
    ],
    whatToDo: ["Check the transaction directly in your bank app or with your bank.", `If you confirm an unauthorized debit, dial ${OFFICIAL.helpline} promptly.`],
  },
  other: {
    scamType: "Suspicious contact",
    summary: "A possible scam was reported. The details provided do not establish the type of scam.",
    hook: "Unexpected request? Pause and verify.",
    warningSigns: [
      { sign: "Watch for pressure to act or pay", icon: "clock" },
      { sign: "Watch for requests for private codes", icon: "otp" },
    ],
    whatToDo: ["Verify the request through a trusted official channel.", `If you lost money to fraud, dial ${OFFICIAL.helpline} promptly.`],
  },
} satisfies Record<NonNullable<Analysis["verificationTarget"]>, Pick<Analysis, "scamType" | "summary" | "hook" | "warningSigns" | "whatToDo">>;

const INPUT_DIGIT_SETS = ["०१२३४५६७८९", "০১২৩৪৫৬৭৮৯", "௦௧௨௩௪௫௬௭௮௯", "౦౧౨౩౪౫౬౭౮౯"];
const INPUT_DIGITS = new Map(INPUT_DIGIT_SETS.flatMap((digits) => [...digits].map((digit, index) => [digit, String(index)] as const)));
const OFFICIAL_CALLER_NUMBER = `(?<![\\p{L}\\p{N}+])${OFFICIAL.helpline}(?![\\p{L}\\p{N}]|[ -]+\\d)`;
const OFFICIAL_NUMBER_IN_TEXT = new RegExp(OFFICIAL_CALLER_NUMBER, "u");
const OFFICIAL_CALLER_REPORT = new RegExp(
  [
    `\\b(?:i|we|he|she|they)\\s+(?:(?:just|recently)\\s+)?(?:got|received|missed|answered)\\s+(?:(?:a|an|the|another)\\s+)?(?:(?:scam|fake|fraudulent|suspicious|incoming|phone)\\s+){0,3}(?:call|callback)\\s+from\\s+\\(?${OFFICIAL_CALLER_NUMBER}`,
    `\\b(?:caller[ -]?id|incoming number|incoming call|phone screen)\\s+(?:showed|shows|displayed|displays|said|was)\\s+(?:the number\\s+)?\\(?${OFFICIAL_CALLER_NUMBER}`,
    `${OFFICIAL_CALLER_NUMBER}\\s+से\\s+(?:(?:फर्जी|फ़र्ज़ी|फ्रॉड|स्कैम|संदिग्ध)\\s+)?(?:कॉल|फ़ोन|फोन)\\s+(?:आया|आयी|आई|आए|दिखा|दिखी|मिला|मिली)`,
  ].join("|"),
  "iu",
);

function officialCallerIdError() {
  return new InputAssessmentError(
    "official_caller_id",
    `${OFFICIAL.helpline} is India’s official cyber fraud helpline and a trusted number to dial. Please double-check the number in your call log. Caller IDs can be spoofed, so hang up and dial ${OFFICIAL.helpline} yourself if you’re unsure. Keep OTPs, PINs and bank details private. If you lost money, report it promptly at ${OFFICIAL.portal} or by dialing ${OFFICIAL.helpline}.`,
  );
}

export interface RunOptions {
  input: RawInput;
  langs: LangCode[];
  audience: Audience;
  formats: Format[];
  outDir: string;
  log?: (m: string) => void;
  keepHtml?: boolean;
  recordIndicators?: boolean; // web reports only; the CLI (used for samples) never writes to the Scam Database
  progress?: (e: ProgressEvent) => void; // structured stage events for the Studio's progress UI
}

export async function run(opts: RunOptions) {
  const log = opts.log ?? ((m: string) => console.log(m));
  const emit = opts.progress ?? (() => {});
  const t0 = Date.now();
  const report: RedactionReport = {};

  log(`Reading ${opts.input.kind} input...`);
  emit({ stage: "read", status: "active", label: { text: "Reading text input", image: "Reading screenshot", audio: "Transcribing audio", url: "Fetching article" }[opts.input.kind] });
  const norm = await normalize(opts.input, log);
  // Scam Database: for typed/pasted text reports, swap identifiers for tokens before anything reaches the AI.
  let indicators: Indicator[] = [];
  if (norm.text) {
    let text = norm.text.replace(/\p{Nd}/gu, (digit) => INPUT_DIGITS.get(digit) ?? digit);
    if (opts.recordIndicators && norm.kind === "text" && scamDbEnabled()) ({ text, indicators } = tokenizeIndicators(text));
    norm.text = redact(text, [], report);
  }
  if (norm.text && OFFICIAL_CALLER_REPORT.test(norm.text)) throw officialCallerIdError();
  emit({ stage: "read", status: "done" });

  log(`Analyzing the scam with ${PROVIDER === "gemini" ? "Gemini" : "Claude"}...`);
  emit({ stage: "analyze", status: "active", label: `Analyzing the scam with ${PROVIDER === "gemini" ? "Gemini" : "Claude"}` });
  const raw = await analyze({ text: norm.text, image: norm.image, sourceNote: norm.sourceNote });
  const scammerIndicators = pickScammerIndicators(
    indicators,
    raw.detailOwners?.filter((d) => d.owner === "suspected_scammer").map((d) => d.token),
  );
  raw.detailOwners = [];
  if (raw.reportedOfficialCallerId === OFFICIAL.helpline && (!norm.text || OFFICIAL_NUMBER_IN_TEXT.test(norm.text))) throw officialCallerIdError();
  if (raw.verdict === "unrelated") {
    throw new InputAssessmentError("unrelated", "The details provided do not show a scam pattern. Verify any request through a trusted official channel before acting.");
  }
  const names = raw.personNames ?? [];
  const details = raw.verdict === "uncertain" ? { ...raw, ...GENERAL_GUIDANCE[raw.verificationTarget ?? "other"], targets: "", messageSnippet: null } : raw;
  const analysis = scrubTokens(redactDeep({ ...details, isScamRelated: raw.verdict === "scam_related", personNames: [] as string[] }, names, report));
  log(`${raw.verdict === "uncertain" ? "Preparing general safety advice" : "Detected"}: ${analysis.scamType}`);
  emit({ stage: "analyze", status: "done", label: raw.verdict === "uncertain" ? `Preparing general safety advice: ${analysis.scamType}` : `Detected: ${analysis.scamType}` });

  // Store only identifiers the report ties to the scammer. A database problem never blocks the warning content.
  let scamDb: { recorded: number } | { error: string } | undefined;
  if (scammerIndicators.length) {
    const n = `${scammerIndicators.length} suspicious identifier${scammerIndicators.length > 1 ? "s" : ""}`;
    emit({ stage: "scamdb", status: "active" });
    try {
      scamDb = { recorded: await recordIndicators(scammerIndicators) };
      log(`Added ${n} to the Scam Database`);
      emit({ stage: "scamdb", status: "done", label: `Added ${n} to the Scam Database` });
    } catch (e) {
      console.error(String((e as Error)?.message || e));
      scamDb = { error: "Could not update the Scam Database" };
      emit({ stage: "scamdb", status: "skipped", label: "Scam Database not updated", detail: "Your warning content is still being made." });
    }
  }

  log(`Writing content for ${opts.langs.map((l) => LANGS[l].name).join(", ")} (${opts.audience})...`);
  emit({ stage: "write", status: "active" });
  const contents = await Promise.all(opts.langs.map(async (l) => [l, scrubTokens(redactDeep(await localize(analysis, l, opts.audience), names, report))] as [LangCode, Content]));
  emit({ stage: "write", status: "done" });

  await mkdir(opts.outDir, { recursive: true });
  const outputs: Record<string, any> = {};
  for (const [lang, c] of contents) {
    const dir = path.join(opts.outDir, lang);
    await mkdir(dir, { recursive: true });
    const entry: any = { language: LANGS[lang].name, files: {}, altText: c.altText, shareText: c.shareText };
    if (opts.formats.includes("poster")) {
      log(`[${lang}] rendering poster (phone + A4)...`);
      emit({ stage: `${lang}:poster`, status: "active" });
      entry.files.poster = rel(opts.outDir, await renderPoster(c, analysis, lang, dir));
      emit({ stage: `${lang}:poster`, status: "done", detail: "Phone + A4 print" });
    }
    if (opts.formats.includes("carousel")) {
      log(`[${lang}] rendering carousel...`);
      emit({ stage: `${lang}:carousel`, status: "active" });
      entry.files.carousel = rel(opts.outDir, await renderCarousel(c, analysis, lang, dir));
      emit({ stage: `${lang}:carousel`, status: "done", detail: `${entry.files.carousel.length} slides` });
    }
    if (opts.formats.includes("reel")) {
      const ts = Date.now();
      emit({ stage: `${lang}:voice`, status: "active" });
      const r = await renderReel(c, analysis, lang, dir, log, {
        onVoiceDone: (scenes) => {
          emit({ stage: `${lang}:voice`, status: "done", detail: `${scenes} scenes` });
          emit({ stage: `${lang}:reel`, status: "active" });
        },
        onFrames: (done, total, seconds) => emit({ frames: { lang, done, total, seconds } }),
      });
      entry.files.reel = rel(opts.outDir, r.files);
      entry.reelSeconds = +r.duration.toFixed(1);
      entry.reelRenderSeconds = Math.round((Date.now() - ts) / 1000);
      log(`[${lang}] reel ${entry.reelSeconds}s rendered in ${entry.reelRenderSeconds}s`);
      emit({ stage: `${lang}:reel`, status: "done", detail: `${entry.reelSeconds}s reel, rendered in ${entry.reelRenderSeconds}s` });
    }
    emit({ stage: `${lang}:done`, status: "done" });
    const texts = collectStrings(c);
    entry.safetyAudit = audit(texts);
    await writeFile(path.join(dir, "content.json"), JSON.stringify(c, null, 2), "utf8");
    await writeFile(path.join(dir, "alt-text.txt"), `Poster: ${c.altText.poster}\n\nCarousel: ${c.altText.carousel}\n`, "utf8");
    await writeFile(path.join(dir, "share.txt"), c.shareText, "utf8");
    if (!opts.keepHtml) {
      await rm(path.join(dir, "_html"), { recursive: true, force: true });
      await rm(path.join(dir, "_reel"), { recursive: true, force: true });
    }
    outputs[lang] = entry;
  }

  const manifest = {
    brand: BRAND,
    aiProvider: PROVIDER,
    createdAt: new Date().toISOString(),
    input: { kind: norm.kind, source: norm.sourceNote },
    audience: opts.audience,
    analysis,
    safety: {
      redactions: report,
      namesRemoved: names.length,
      note: "Input images are never reused in outputs; links are defanged; advice only from 1930, cybercrime.gov.in and Chakshu (sancharsaathi.gov.in).",
    },
    outputs,
    scamDatabase: scamDb ? { identifiers: scammerIndicators.length, ...scamDb } : undefined,
    totalSeconds: Math.round((Date.now() - t0) / 1000),
  };
  if (norm.text) await writeFile(path.join(opts.outDir, "input-redacted.txt"), norm.text, "utf8");
  await writeFile(path.join(opts.outDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  log(`Done in ${manifest.totalSeconds}s -> ${opts.outDir}`);
  return manifest;
}

const rel = (base: string, files: string[]) => files.map((f) => path.relative(base, f).replace(/\\/g, "/"));
function collectStrings(o: unknown, acc: string[] = []): string[] {
  if (typeof o === "string") acc.push(o);
  else if (Array.isArray(o)) o.forEach((x) => collectStrings(x, acc));
  else if (o && typeof o === "object") Object.values(o).forEach((x) => collectStrings(x, acc));
  return acc;
}

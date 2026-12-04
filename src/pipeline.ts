// End-to-end: input -> normalize -> redact -> analyze -> localize -> render -> manifest.
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { LANGS, BRAND, type LangCode, type Audience } from "./config.js";
import { normalize, type RawInput } from "./ingest.js";
import { analyze, localize, PROVIDER, type Content } from "./llm.js";
import { redact, redactDeep, audit, type RedactionReport } from "./safety.js";
import { renderPoster, renderCarousel, renderReel } from "./render.js";

export type Format = "reel" | "carousel" | "poster";
export interface RunOptions {
  input: RawInput;
  langs: LangCode[];
  audience: Audience;
  formats: Format[];
  outDir: string;
  log?: (m: string) => void;
  keepHtml?: boolean;
}

export async function run(opts: RunOptions) {
  const log = opts.log ?? ((m: string) => console.log(m));
  const t0 = Date.now();
  await mkdir(opts.outDir, { recursive: true });
  const report: RedactionReport = {};

  log(`Reading ${opts.input.kind} input...`);
  const norm = await normalize(opts.input, log);
  if (norm.text) norm.text = redact(norm.text, [], report);

  log(`Analyzing the scam with ${PROVIDER === "gemini" ? "Gemini" : "Claude"}...`);
  const raw = await analyze({ text: norm.text, image: norm.image, sourceNote: norm.sourceNote });
  if (!raw.isScamRelated) throw new Error("This input does not look scam-related. Please share a scam message, call, offer, or a story/advisory about a scam.");
  const names = raw.personNames ?? [];
  const analysis = redactDeep({ ...raw, personNames: [] as string[] }, names, report);
  log(`Detected: ${analysis.scamType}`);

  log(`Writing content for ${opts.langs.map((l) => LANGS[l].name).join(", ")} (${opts.audience})...`);
  const contents = await Promise.all(opts.langs.map(async (l) => [l, redactDeep(await localize(analysis, l, opts.audience), names, report)] as [LangCode, Content]));

  const outputs: Record<string, any> = {};
  for (const [lang, c] of contents) {
    const dir = path.join(opts.outDir, lang);
    await mkdir(dir, { recursive: true });
    const entry: any = { language: LANGS[lang].name, files: {}, altText: c.altText, shareText: c.shareText };
    if (opts.formats.includes("poster")) {
      log(`[${lang}] rendering poster (phone + A4)...`);
      entry.files.poster = rel(opts.outDir, await renderPoster(c, analysis, lang, dir));
    }
    if (opts.formats.includes("carousel")) {
      log(`[${lang}] rendering carousel...`);
      entry.files.carousel = rel(opts.outDir, await renderCarousel(c, analysis, lang, dir));
    }
    if (opts.formats.includes("reel")) {
      const ts = Date.now();
      const r = await renderReel(c, analysis, lang, dir, log);
      entry.files.reel = rel(opts.outDir, r.files);
      entry.reelSeconds = +r.duration.toFixed(1);
      entry.reelRenderSeconds = Math.round((Date.now() - ts) / 1000);
      log(`[${lang}] reel ${entry.reelSeconds}s rendered in ${entry.reelRenderSeconds}s`);
    }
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
    safety: { redactions: report, namesRemoved: names.length, note: "Input images are never reused in outputs; links are defanged; advice only from 1930, cybercrime.gov.in and Chakshu (sancharsaathi.gov.in)." },
    outputs,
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

// Usage: npm run generate -- <file-or-url> [--lang hi,en] [--audience general] [--formats reel,carousel,poster] [--out output/name]
import "dotenv/config";
import path from "node:path";
import { fromFile, type RawInput } from "./ingest.js";
import { run, type Format } from "./pipeline.js";
import { closeBrowser } from "./render.js";
import { LANGS, AUDIENCES, type LangCode, type Audience } from "./config.js";

const args = process.argv.slice(2);
const opt = (k: string, d: string) => {
  const i = args.indexOf("--" + k);
  return i >= 0 ? args[i + 1] : d;
};
const target = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!target) {
  console.log("Usage: npm run generate -- <file-or-url> [--lang hi,en] [--audience general|elderly|youth|shopkeepers] [--formats reel,carousel,poster] [--out dir]");
  process.exit(1);
}
const langs = opt("lang", "hi,en").split(",") as LangCode[];
for (const l of langs) if (!LANGS[l]) throw new Error(`Unknown language ${l}. Use: ${Object.keys(LANGS).join(",")}`);
const audience = opt("audience", "general") as Audience;
if (!AUDIENCES[audience]) throw new Error(`Unknown audience ${audience}`);
const formats = opt("formats", "poster,carousel,reel").split(",") as Format[];

const input: RawInput = /^https?:\/\//.test(target) ? { kind: "url", url: target } : await fromFile(target);
input.spokenLang = opt("spoken", "hi");
const name = /^https?:\/\//.test(target) ? "url-" + Date.now() : path.basename(target).replace(/\.[^.]+$/, "");
const outDir = opt("out", path.join("output", name));
try {
  await run({ input, langs, audience, formats, outDir });
} finally {
  await closeBrowser();
}

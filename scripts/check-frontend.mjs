// Frontend validation (the UI is static HTML/CSS/JS with no build step):
// - every inline <script> and every public/*.js file must parse
// - every local src/href in the pages must point to a file that exists in public/
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const PUBLIC = "public";
const problems = [];
let checked = 0;

const parse = (code, where) => {
  try {
    new vm.Script(code, { filename: where });
    checked++;
  } catch (e) {
    problems.push(`${where}: ${e.message}`);
  }
};

for (const file of readdirSync(PUBLIC)) {
  const full = path.join(PUBLIC, file);
  if (file.endsWith(".js")) parse(readFileSync(full, "utf8"), full);
  if (!file.endsWith(".html")) continue;
  const html = readFileSync(full, "utf8");
  let i = 0;
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) parse(m[1], `${full} inline script #${++i}`);
  for (const m of html.matchAll(/\b(?:src|href)="(\/[^"#?]*)"/g)) {
    const ref = m[1];
    if (ref === "/" || ref.startsWith("/api/") || ref.startsWith("/output/")) continue;
    if (!existsSync(path.join(PUBLIC, ref))) problems.push(`${full}: missing local asset ${ref}`);
    else checked++;
  }
}

if (problems.length) {
  console.error(`Frontend check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Frontend check passed (${checked} scripts and asset references).`);

// Renders a poster and carousel from committed sample content with headless Chromium (no AI, no network).
// The reel is not rendered here because its voiceover needs the online Edge TTS service.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildSlides, closeBrowser, renderCarousel, renderPoster } from "../../src/render.ts";

const sample = "samples/01-digital-arrest-whatsapp";
const analysis = JSON.parse(readFileSync(path.join(sample, "manifest.json"), "utf8")).analysis;
const content = JSON.parse(readFileSync(path.join(sample, "hi", "content.json"), "utf8"));
const dir = mkdtempSync(path.join(tmpdir(), "scam-studio-render-"));

after(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

const isPng = (f: string) =>
  readFileSync(f)
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

test("renders the Hindi phone poster, A4 poster and print PDF", async () => {
  const files = await renderPoster(content, analysis, "hi", dir);
  assert.ok(files.length >= 3, files.join(", "));
  for (const f of files) {
    const full = path.isAbsolute(f) ? f : path.join(dir, f);
    assert.ok(statSync(full).size > 10_000, `${f} looks empty`);
    if (f.endsWith(".png")) assert.ok(isPng(full), `${f} is not a PNG`);
    if (f.endsWith(".pdf")) assert.equal(readFileSync(full).subarray(0, 4).toString(), "%PDF");
  }
});

test("renders one carousel image per slide, 5–8 slides", async () => {
  const slides = buildSlides(content, analysis, "hi");
  assert.ok(slides.length >= 5 && slides.length <= 8, `slide count ${slides.length}`);
  const files = await renderCarousel(content, analysis, "hi", dir);
  assert.equal(files.length, slides.length);
  for (const f of files) assert.ok(isPng(path.isAbsolute(f) ? f : path.join(dir, f)));
});

// Browser tests: drive the real pages in headless Chromium against the real server (no AI keys).
// The finished-results view is exercised by replaying a committed sample's manifest and files through request interception.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { startServer, type TestServer } from "../helpers/server.ts";

let s: TestServer;
let browser: Browser;

before(async () => {
  s = await startServer();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await s?.stop();
});

/** Opens a page and records console errors and failed requests, except expected ones. */
async function open(url: string, opts: { viewport?: { width: number; height: number }; allow?: RegExp } = {}) {
  const page = await browser.newPage({ viewport: opts.viewport ?? { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !(opts.allow && opts.allow.test(m.text() + " " + (m.location().url ?? "")))) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(s.url + url);
  await page.waitForLoadState("networkidle");
  return { page, errors };
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

describe("Studio page", () => {
  test("loads without errors; tabs switch the input panel", async () => {
    const { page, errors } = await open("/");
    assert.equal(await page.locator("[name=lang]").count(), 6);
    assert.deepEqual(await page.locator("[name=lang]:checked").evaluateAll((x) => x.map((e) => (e as HTMLInputElement).value)), ["en", "hi"]);
    for (const t of ["image", "audio", "url", "text"]) {
      await page.click(`[role=tab][data-t=${t}]`);
      assert.equal(await page.isVisible(`[data-p=${t}]`), true, t);
      assert.equal(await page.getAttribute(`[role=tab][data-t=${t}]`, "aria-selected"), "true");
    }
    assert.ok(await noOverflow(page));
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("empty submit shows the validation dialog", async () => {
    const { page } = await open("/");
    await page.click("#go");
    await page.waitForSelector("#error-dialog[open]");
    assert.equal(await page.textContent("#error-title"), "Add your input");
    await page.click("#error-dialog form button");
    assert.equal(await page.locator("#error-dialog[open]").count(), 0);
    await page.close();
  });

  test("a failed generation stops the progress panel at the failed stage with a retry", async () => {
    const { page, errors } = await open("/");
    await page.fill("#text", "Got an SMS saying my KYC expired and to click a link.");
    await page.click("#go");
    await page.waitForSelector("#progress.is-failed", { timeout: 30_000 });
    assert.notEqual(await page.textContent("#pPct"), "100%");
    assert.equal(await page.locator('[data-id="analyze"][data-st="error"]').count(), 1);
    assert.equal(await page.isVisible("#pRetry"), true);
    assert.match((await page.textContent("#pErrText")) ?? "", /couldn't create your content/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("finished results show the analysis, media, share panel and report draft", async () => {
    const sample = path.resolve("samples/01-digital-arrest-whatsapp");
    const manifest = JSON.parse(readFileSync(path.join(sample, "manifest.json"), "utf8"));
    const stages = ["queued", "read", "analyze", "write", "hi:poster", "hi:carousel", "hi:voice", "hi:reel", "hi:done"].map((id) => ({
      id,
      group: id.includes(":") ? "hi" : "general",
      label: id,
      status: "done",
    }));
    const job = {
      id: "e2e",
      status: "done",
      log: ["Done"],
      base: "/output/e2e-sample",
      manifest: { ...manifest, outputs: { hi: manifest.outputs.hi } },
      progress: { percent: 100, stages, live: null, startedAt: Date.now() - 60_000, endedAt: Date.now() },
    };
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("**/api/generate", (r) => r.fulfill({ json: { id: "e2e" } }));
    await page.route("**/api/jobs/e2e", (r) => r.fulfill({ json: job }));
    await page.route("**/output/e2e-sample/**", (r) => r.fulfill({ path: path.join(sample, new URL(r.request().url()).pathname.replace("/output/e2e-sample/", "")) }));
    await page.goto(s.url + "/");
    await page.fill("#text", "I got a call from +91 98765 43210 today at 11 am saying I'm under digital arrest.\nMoney lost: no");
    await page.click("#go");
    await page.waitForSelector("#progress.is-done");
    assert.equal(await page.textContent("#pPct"), "100%");
    assert.equal(await page.isVisible("#pView"), true);

    assert.match((await page.textContent(".analysis")) ?? "", /Warning signs/);
    assert.equal(await page.locator(".lang video").count(), 1);
    assert.equal(await page.locator(".car img").count(), 7);
    assert.equal(await page.locator('.lang [data-destination="whatsapp"]').count(), 3, "WhatsApp share icon on reel, poster and carousel");
    const posterLoaded = await page.locator(".poster img").evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth));
    assert.ok(posterLoaded > 0);

    await page.locator('.poster [data-destination="instagram"]').click();
    await page.waitForSelector("#share-dialog[open]");
    assert.match((await page.textContent("#share-title")) ?? "", /Instagram/);
    assert.equal(await page.isVisible("#share-instagram"), true);
    assert.equal(await page.locator("#share-downloads a").count(), 1);
    await page.click("#share-dialog form button");

    await page.click("#prepare-report");
    await page.waitForSelector("#report-dialog[open]");
    assert.equal(await page.inputValue("#report-channel"), "Phone call");
    assert.equal(await page.inputValue("#report-caller"), "+91 98765 43210");
    assert.equal(await page.inputValue("#report-loss"), "No");
    assert.match(await page.inputValue("#report-preview"), /Subject: Report of suspected cyber fraud/);
    assert.deepEqual(errors, []);
    await page.close();
  });
});

describe("Scam Database page", () => {
  test("shows a readable state when the database isn't configured", async () => {
    const { page, errors } = await open("/database.html", { allow: /503|scam-db/ });
    await page.waitForSelector("#state strong");
    assert.match((await page.textContent("#state")) ?? "", /Couldn't load the Scam Database[\s\S]*isn't set up/);
    assert.equal(await page.isVisible("#retry"), true);
    assert.deepEqual(errors, []);
    await page.close();
  });
});

describe("Assistant", () => {
  for (const url of ["/", "/database.html"]) {
    test(`floating button opens and minimizes the chat on ${url}`, async () => {
      const { page } = await open(url, { allow: /503|scam-db/ });
      await page.click(".asst-fab");
      await page.waitForSelector(".asst.open .asst-panel");
      assert.equal(await page.locator(".asst-sug button").count(), 5);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".asst.open").count(), 0);
      await page.close();
    });
  }

  test("shows a friendly error with retry when the assistant is unavailable, and keeps the chat when minimized", async () => {
    const { page } = await open("/", { allow: /503|api\/chat/ });
    await page.click(".asst-fab");
    await page.click(".asst-sug button >> nth=1");
    await page.waitForSelector(".asst-msg.err");
    assert.match((await page.textContent(".asst-msg.err")) ?? "", /isn't set up/);
    assert.equal(await page.isVisible(".asst-retry"), true);
    await page.click('[data-act="min"]');
    await page.click(".asst-fab");
    assert.equal(await page.locator(".asst-msg.me").count(), 1, "conversation kept after minimize");
    await page.reload();
    await page.click(".asst-fab");
    assert.equal(await page.locator(".asst-msg.me").count(), 0, "a reload starts a new conversation");
    await page.close();
  });

  test("answers are rendered as safe Markdown and Enter sends", async () => {
    const page = await browser.newPage();
    await page.route("**/api/chat", (r) => r.fulfill({ json: { reply: "Steps:\n1. Click **Make warning content**\n2. Wait <img src=x onerror=alert(1)>" } }));
    await page.goto(s.url + "/");
    await page.click(".asst-fab");
    await page.fill("#asst-input", "How do I start?");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".asst-msg.ai ol li");
    assert.equal(await page.locator(".asst-msg.ai ol li").count(), 2);
    assert.equal(await page.textContent(".asst-msg.ai ol strong"), "Make warning content");
    assert.equal(await page.locator(".asst-msg.ai img").count(), 0, "HTML in answers is escaped");
    await page.close();
  });

  test("on phones the chat opens full screen without horizontal scrolling", async () => {
    const { page } = await open("/", { viewport: { width: 375, height: 812 } });
    assert.ok(await noOverflow(page));
    await page.click(".asst-fab");
    const box = await page.locator(".asst-panel").boundingBox();
    assert.ok(box && Math.round(box.width) === 375, `panel width ${box?.width}`);
    await page.close();
  });
});

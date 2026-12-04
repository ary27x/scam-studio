// HTTP-level tests against the real Express server. No external services are needed (keys are unset or invalid).
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startServer, type TestServer } from "../helpers/server.ts";

describe("server without any keys", () => {
  let s: TestServer;
  before(async () => {
    s = await startServer();
  });
  after(() => s?.stop());

  test("serves both pages with the shared theme, report draft and assistant scripts", async () => {
    const home = await (await fetch(s.url + "/")).text();
    for (const ref of ["/theme.css", "/assistant.css", "/assistant.js", "/report-draft.js", 'id="progress"', 'id="share-dialog"', 'id="report-dialog"'])
      assert.ok(home.includes(ref), `index.html missing ${ref}`);
    const db = await (await fetch(s.url + "/database.html")).text();
    for (const ref of ["/theme.css", "/assistant.js"]) assert.ok(db.includes(ref), `database.html missing ${ref}`);
    for (const [file, type] of [
      ["/assistant.js", "javascript"],
      ["/report-draft.js", "javascript"],
      ["/theme.css", "css"],
      ["/assistant.css", "css"],
    ]) {
      const r = await fetch(s.url + file);
      assert.equal(r.status, 200, file);
      assert.match(r.headers.get("content-type") ?? "", new RegExp(type), file);
    }
  });

  test("never serves secrets or server source", async () => {
    for (const p of ["/.env", "/src/server.ts", "/package.json"]) assert.equal((await fetch(s.url + p)).status, 404, p);
  });

  test("GET /api/options lists languages, audiences and official reporting destinations", async () => {
    const o = await (await fetch(s.url + "/api/options")).json();
    assert.deepEqual(
      o.langs.map((l: { code: string }) => l.code),
      ["en", "hi", "ta", "bn", "te", "mr"],
    );
    assert.deepEqual(o.audiences, ["general", "elderly", "youth", "shopkeepers"]);
    assert.deepEqual(o.reporting, { helpline: "1930", portal: "https://cybercrime.gov.in/", chakshu: "https://sancharsaathi.gov.in/sfc/" });
  });

  test("POST /api/generate validates input", async () => {
    let r = await fetch(s.url + "/api/generate", { method: "POST", body: new FormData() });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Give a text/);
    const fd = new FormData();
    fd.append("text", "scam text");
    fd.append("langs", "xx");
    r = await fetch(s.url + "/api/generate", { method: "POST", body: fd });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /at least one language/);
  });

  test("uploads over 25 MB are rejected with a readable message", async () => {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array(26 * 1024 * 1024)], { type: "image/png" }), "big.png");
    const r = await fetch(s.url + "/api/generate", { method: "POST", body: fd });
    assert.equal(r.status, 413);
    assert.match((await r.json()).error, /25 MB/);
  });

  test("a generation that fails reports a failed stage and never 100%", async () => {
    const fd = new FormData();
    fd.append("text", "Got an SMS saying my KYC expired and to click a link.");
    fd.append("langs", "en");
    fd.append("formats", "poster");
    const { id } = await (await fetch(s.url + "/api/generate", { method: "POST", body: fd })).json();
    assert.ok(id);
    let job: any;
    for (let i = 0; i < 120; i++) {
      job = await (await fetch(s.url + "/api/jobs/" + id)).json();
      if (job.status !== "running") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(job.status, "error");
    assert.equal(job.error, "The studio couldn't create your content. Try again in a moment.", "internal error details are not leaked");
    assert.ok(job.progress.percent < 100);
    assert.deepEqual(
      job.progress.stages.filter((x: any) => x.status === "error").map((x: any) => x.id),
      ["analyze"],
    );
    assert.equal("tracker" in job, false);
  });

  test("unknown jobs return 404", async () => {
    assert.equal((await fetch(s.url + "/api/jobs/does-not-exist")).status, 404);
  });

  test("Scam Database reports that it is not configured", async () => {
    const r = await fetch(s.url + "/api/scam-db");
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /isn't set up/);
  });

  test("assistant reports that it is not configured", async () => {
    const r = await fetch(s.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", text: "hi" }] }) });
    assert.equal(r.status, 503);
  });
});

describe("assistant endpoint with an invalid Gemini key", () => {
  let s: TestServer;
  before(async () => {
    s = await startServer({ GEMINI_API_KEY: "invalid-test-key" });
  });
  after(() => s?.stop());
  const chat = (body: unknown) => fetch(s.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  test("rejects malformed conversations without calling Gemini", async () => {
    for (const body of [{}, { messages: [{ role: "system", text: "x" }] }, { messages: [{ role: "model", text: "hi" }] }]) {
      const r = await chat(body);
      assert.equal(r.status, 400);
      assert.match((await r.json()).error, /Type a question/);
    }
  });

  test("a failing Gemini call returns a friendly 502 without details", async () => {
    const r = await chat({ messages: [{ role: "user", text: "What is the Scam Database?" }] });
    assert.equal(r.status, 502);
    const { error } = await r.json();
    assert.equal(error, "The assistant couldn't answer right now. Try again in a moment.");
  });

  test("rate-limits bursts of messages", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 16; i++) codes.push((await chat({})).status);
    assert.ok(codes.includes(429), `no 429 in ${codes.join(",")}`);
  });
});

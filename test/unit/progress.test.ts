import assert from "node:assert/strict";
import { test } from "node:test";
import { ProgressTracker } from "../../src/progress.ts";

const ids = (t: ProgressTracker) => t.snapshot().stages.map((s) => s.id);

test("plan lists general stages, then each language's chosen formats", () => {
  const t = new ProgressTracker(["en", "hi"], ["poster", "reel"]);
  assert.deepEqual(ids(t), ["queued", "read", "analyze", "write", "en:poster", "en:voice", "en:reel", "en:done", "hi:poster", "hi:voice", "hi:reel", "hi:done"]);
  assert.equal(t.snapshot().percent, 0);
  assert.equal(t.snapshot().stages[0].status, "active");
});

test("percent grows with real stages and reel frames, and never shows 100 before finish", () => {
  const t = new ProgressTracker(["en"], ["poster", "carousel", "reel"]);
  let last = 0;
  const step = (e: Parameters<ProgressTracker["apply"]>[0]) => {
    t.apply(e);
    const p = t.snapshot().percent;
    assert.ok(p >= last, `percent went backwards: ${last} -> ${p}`);
    last = p;
  };
  step({ stage: "read", status: "active" });
  assert.equal(t.snapshot().stages[0].status, "done", "reading marks the queue done");
  for (const s of ["read", "analyze", "write", "en:poster", "en:carousel", "en:voice"]) {
    step({ stage: s, status: "active" });
    step({ stage: s, status: "done" });
  }
  step({ stage: "en:reel", status: "active" });
  step({ frames: { lang: "en", done: 300, total: 600, seconds: 20 } });
  assert.deepEqual(t.snapshot().live, { lang: "en", language: "English", framesDone: 300, framesTotal: 600, reelSeconds: 20 });
  step({ frames: { lang: "en", done: 600, total: 600, seconds: 20 } });
  step({ stage: "en:reel", status: "done" });
  step({ stage: "en:done", status: "done" });
  assert.equal(t.snapshot().percent, 99, "everything done but not finished yet");
  assert.equal(t.snapshot().live, null);
  t.finish();
  assert.equal(t.snapshot().percent, 100);
  assert.ok(t.snapshot().endedAt);
});

test("Scam Database stage is inserted right after analysis when used", () => {
  const t = new ProgressTracker(["en"], ["poster"]);
  t.apply({ stage: "scamdb", status: "active" });
  assert.deepEqual(ids(t).slice(0, 5), ["queued", "read", "analyze", "scamdb", "write"]);
});

test("fail() marks the running stage as error and never reports 100", () => {
  const t = new ProgressTracker(["hi"], ["reel"]);
  t.apply({ stage: "read", status: "done" });
  t.apply({ stage: "analyze", status: "active" });
  t.fail();
  const s = t.snapshot();
  assert.equal(s.stages.find((x) => x.id === "analyze")?.status, "error");
  assert.ok(s.percent < 100);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDomain, normalizePhone, normalizeUpi, pickScammerIndicators, scrubTokens, tokenizeIndicators } from "../../src/indicators.ts";

test("tokenizeIndicators replaces every identifier with a token before the AI sees the text", () => {
  const { text, indicators } = tokenizeIndicators("Pay to scam@ybl, call +91 98765-43210, site http://www.Fake-Bank.in/login, mail x.y@gmail.com, t.me/fakeagent, @fraud_guy");
  assert.equal(text, "Pay to [upi-1 hidden], call [phone-1 hidden], site [domain-1 hidden], mail [email-1 hidden], [social-1 hidden], [social-2 hidden]");
  const byType = Object.fromEntries(indicators.map((i) => [i.token, i.entity]));
  assert.deepEqual(byType, {
    "[upi-1 hidden]": "scam@ybl",
    "[phone-1 hidden]": "9876543210",
    "[domain-1 hidden]": "fake-bank.in",
    "[email-1 hidden]": "x.y@gmail.com",
    "[social-1 hidden]": "telegram:@fakeagent",
    "[social-2 hidden]": "@fraud_guy",
  });
});

test("the same identifier written twice gets one token", () => {
  const { indicators } = tokenizeIndicators("Call 9876543210 or +91-98765 43210");
  assert.equal(indicators.length, 1);
});

test("normalizers produce canonical forms and skip official/placeholder values", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "9876543210");
  assert.equal(normalizePhone("1930"), null);
  assert.equal(normalizeDomain("http://www.Fake-Bank.in/login"), "fake-bank.in");
  assert.equal(normalizeDomain("https://cybercrime.gov.in/x"), null);
  assert.equal(normalizeUpi("Scam@YBL"), "scam@ybl");
});

test("only identifiers attributed to the scammer are kept", () => {
  const { indicators } = tokenizeIndicators("Scammer 9876543210 asked me to pay from my UPI me@okicici");
  const kept = pickScammerIndicators(indicators, ["[phone-1 hidden]"]);
  assert.deepEqual(
    kept.map((i) => i.entity),
    ["9876543210"],
  );
  assert.equal(pickScammerIndicators(indicators, undefined).length, 0);
});

test("scrubTokens removes leftover tokens from nested AI output", () => {
  assert.deepEqual(scrubTokens({ a: ["x [upi-1 hidden] y"], b: "[Phone-2 hidden]" }), { a: ["x [hidden] y"], b: "[hidden]" });
});

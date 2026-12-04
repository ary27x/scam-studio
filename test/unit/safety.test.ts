import assert from "node:assert/strict";
import { test } from "node:test";
import { audit, defangLinks, type RedactionReport, redact } from "../../src/safety.ts";

test("redact removes phone, UPI, card and Aadhaar numbers and disables links", () => {
  const report: RedactionReport = {};
  const out = redact("Call 98765 43210 or pay to ramesh@okaxis. Card 4111 1111 1111 1111, Aadhaar 2345 6789 0123. Visit http://fake-sbi.in/kyc now.", [], report);
  assert.ok(!out.includes("98765"), out);
  assert.ok(!out.includes("ramesh@okaxis"), out);
  assert.ok(!out.includes("4111"), out);
  assert.ok(!out.includes("2345 6789"), out);
  assert.match(out, /hxxp:\/\/fake-sbi\[\.\]in\/kyc now\./, "link defanged and the full stop kept");
  assert.deepEqual(report, { email_or_upi: 1, account_or_card: 1, aadhaar: 1, phone: 1, link: 1 });
});

test("redact keeps official helpline numbers", () => {
  assert.match(redact("If cheated, dial 1930 immediately."), /1930/);
});

test("redact removes the person names it is given", () => {
  const out = redact("Ramesh Kumar called me about my KYC.", ["Ramesh Kumar"]);
  assert.ok(!out.includes("Ramesh"), out);
});

test("defangLinks leaves official sites clickable and defangs others", () => {
  assert.equal(defangLinks("See https://cybercrime.gov.in and www.fake-bank.com/login."), "See https://cybercrime.gov.in and www[.]fake-bank[.]com/login.");
});

test("audit flags output text that still contains a phone number", () => {
  assert.equal(audit(["visit cybercrime.gov.in", "all good"]).length, 0);
  assert.equal(audit(["call 9876543210"]).length, 1);
});

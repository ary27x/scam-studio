// Runs the browser script public/report-draft.js against the real report dialog markup from public/index.html.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const html = readFileSync("public/index.html", "utf8");
const dialog = html.match(/<dialog class="error-dialog report-dialog"[\s\S]*?<\/dialog>/)?.[0];
const script = readFileSync("public/report-draft.js", "utf8");
const destinations = { helpline: "1930", portal: "https://cybercrime.gov.in/", chakshu: "https://sancharsaathi.gov.in/sfc/" };

function setup() {
  assert.ok(dialog, "report dialog markup found in index.html");
  const dom = new JSDOM(`<!doctype html><body>${dialog}<button id="prepare-report"></button></body>`, { runScripts: "outside-only" });
  const w = dom.window as any;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.eval(script);
  const $ = (id: string) => w.document.getElementById(id);
  return { w, $ };
}

test("prepare() pre-fills the draft from the submitted text", () => {
  const { w, $ } = setup();
  const text = "I got a call from +91 98765 43210 yesterday at 4 pm saying my KYC expired.\nMoney lost: no";
  w.scamStudioReport.prepare({ verdict: "scam", summary: "Fake KYC update call.", scamType: "Fake KYC" }, text, destinations);
  assert.equal($("report-channel").value, "Phone call");
  assert.equal($("report-caller").value, "+91 98765 43210");
  assert.equal($("report-time").value, "yesterday at 4 pm");
  assert.equal($("report-loss").value, "No");
  assert.match($("report-details").value, /suspected scam call[\s\S]*Fake KYC update call\./);
});

test("opening the dialog builds the preview and routes to Chakshu for calls without money loss", () => {
  const { w, $ } = setup();
  w.scamStudioReport.prepare({ verdict: "scam", summary: "x", scamType: "y" }, "Got a WhatsApp message asking for my OTP", destinations);
  $("prepare-report").click();
  assert.equal($("report-dialog").open, true);
  assert.match($("report-preview").value, /^Subject: Report of suspected cyber fraud\nContact channel: WhatsApp/);
  assert.equal($("report-site").href, destinations.chakshu);
  assert.equal($("report-call").hidden, true);
});

test("money lost routes to 1930 and the national portal", () => {
  const { w, $ } = setup();
  w.scamStudioReport.prepare({ verdict: "scam", summary: "x", scamType: "y" }, "SMS said my account is blocked.\nMoney lost: yes", destinations);
  $("prepare-report").click();
  assert.equal($("report-call").hidden, false);
  assert.equal($("report-call").getAttribute("href"), "tel:1930");
  assert.equal($("report-site").href, destinations.portal);
});

test("uncertain analyses don't add a scam summary to the draft", () => {
  const { w, $ } = setup();
  w.scamStudioReport.prepare({ verdict: "uncertain", summary: "General guidance", scamType: "Suspicious contact" }, "someone messaged me", destinations);
  assert.ok(!$("report-details").value.includes("General guidance"));
});

// Safety layer: remove personal details, disable links, and scan outputs before rendering.
import { OFFICIAL_DOMAINS } from "./config.js";

const SAFE_NUMBERS = new Set(["1930", "112", "100", "181", "1098", "14422"]);

// Turn any link into a non-clickable form, e.g. hxxp://fake-sbi[.]in
export function defangUrl(u: string): string {
  return u
    .replace(/^https?/i, (m) => m.toLowerCase().replace("http", "hxxp"))
    .replace(/\./g, "[.]");
}

function isOfficial(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return OFFICIAL_DOMAINS.some((d) => h === d || h.endsWith("." + d));
}

const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"')\]]+|(?<![@\w])[a-z0-9][a-z0-9-]{1,62}(?:\.[a-z0-9-]{2,63})*\.(?:in|com|net|org|co|info|xyz|top|online|site|live|app|io|me|ly|link|click|shop|store|gov\.in|co\.in)(?:\/[^\s<>"')\]]*)?)/gi;

export function defangLinks(text: string): string {
  return text.replace(URL_RE, (full) => {
    const trail = full.match(/[.,;:!?]+$/)?.[0] ?? "";
    const m = trail ? full.slice(0, -trail.length) : full;
    if (m.includes("[.]")) return full;
    const host = m.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
    if (isOfficial(host)) return full;
    return defangUrl(m) + trail;
  });
}

export interface RedactionReport { [kind: string]: number }

const RULES: { kind: string; re: RegExp; repl: string | ((m: string) => string) }[] = [
  { kind: "email_or_upi", re: /\b[\w.+-]{2,}@[a-zA-Z][\w.-]{1,}\b/g, repl: "[UPI/email hidden]" },
  { kind: "account_or_card", re: /\b(?:\d[ -]?){13,19}\b/g, repl: "[number hidden]" },
  { kind: "aadhaar", re: /\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/g, repl: "XXXX XXXX XXXX" },
  { kind: "pan", re: /\b[A-Z]{5}\d{4}[A-Z]\b/g, repl: "[PAN hidden]" },
  { kind: "ifsc", re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g, repl: "[IFSC hidden]" },
  { kind: "phone", re: /(?:\+?91[\s-]?|\b0)?\b[6-9](?:\d[\s-]?){8}\d\b/g, repl: "XXXXX-XXXXX" },
  {
    kind: "long_number",
    re: /\b\d[\d\s-]{6,}\d\b/g,
    repl: (m: string) => (SAFE_NUMBERS.has(m.replace(/\D/g, "")) ? m : "[number hidden]"),
  },
];

export function redact(text: string, names: string[] = [], report: RedactionReport = {}): string {
  let out = text;
  for (const r of RULES) {
    out = out.replace(r.re, (m) => {
      const rep = typeof r.repl === "function" ? r.repl(m) : r.repl;
      if (rep !== m) report[r.kind] = (report[r.kind] || 0) + 1;
      return rep;
    });
  }
  for (const n of names) {
    const name = n.trim();
    if (name.length < 3) continue;
    const re = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    out = out.replace(re, () => {
      report.name = (report.name || 0) + 1;
      return "[name hidden]";
    });
  }
  const before = out;
  out = defangLinks(out);
  if (before !== out) report.link = (report.link || 0) + 1;
  return out;
}

// Deep-apply redaction to every string in an object.
export function redactDeep<T>(obj: T, names: string[], report: RedactionReport): T {
  if (typeof obj === "string") return redact(obj, names, report) as unknown as T;
  if (Array.isArray(obj)) return obj.map((x) => redactDeep(x, names, report)) as unknown as T;
  if (obj && typeof obj === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) o[k] = redactDeep(v, names, report);
    return o as T;
  }
  return obj;
}

// Final audit: list anything risky still present in output text.
export function audit(texts: string[]): string[] {
  const issues: string[] = [];
  for (const t of texts) {
    const probe: RedactionReport = {};
    const red = redact(t, [], probe);
    if (red !== t) issues.push(`Unsafe content found and blocked in: "${t.slice(0, 60)}"`);
  }
  return issues;
}

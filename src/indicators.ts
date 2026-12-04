// Scam indicator extraction for the public Scam Database.
// 1. Find candidate identifiers (phone, domain, email, UPI ID, social handle) in a text report with strict patterns.
// 2. Replace each with a token like [phone-1 hidden] before the text reaches the AI, so no raw details leave the server.
// 3. The analysis step lists which tokens belong to the scammer; only those are stored (never the victim's own details).
import { OFFICIAL_DOMAINS } from "./config.js";

export type EntityType = "phone" | "domain" | "email" | "upi" | "social";
export interface Indicator {
  type: EntityType;
  entity: string;
  token: string;
}

// Domains that are never scam indicators on their own (official sites and large platforms).
const SAFE_DOMAINS = new Set([
  ...OFFICIAL_DOMAINS,
  "gov.in",
  "nic.in",
  "rbi.org.in",
  "npci.org.in",
  "google.com",
  "youtube.com",
  "youtu.be",
  "whatsapp.com",
  "wa.me",
  "telegram.org",
  "t.me",
  "telegram.me",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "wikipedia.org",
  "apple.com",
  "microsoft.com",
  "amazon.in",
  "amazon.com",
]);
const SOCIAL_HOSTS: Record<string, string> = {
  "t.me": "telegram",
  "telegram.me": "telegram",
  "instagram.com": "instagram",
  "facebook.com": "facebook",
  "fb.com": "facebook",
  "x.com": "x",
  "twitter.com": "x",
};
const RESERVED_HANDLE_PATHS = new Set(["share", "joinchat", "login", "p", "reel", "reels", "explore", "home", "intent", "watch", "s"]);

const EMAIL_RE = /(?<![\w.+-])[a-z0-9][\w.+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}(?![\w-])/gi;
const UPI_RE = /(?<![\w.+-])[a-z0-9][\w.-]{1,63}@[a-z]{2,20}(?![\w@-]|\.\w)/gi;
const URL_RE = /(?<![\w@.-])(?:https?:\/\/)?(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{2,5})?(?:\/[^\s<>"'`)\]]*)?/gi;
const PHONE_RE = /(?<![\d\w])(?:(?:\+|00)?91[\s-]?|0)?[6-9]\d(?:[\s-]?\d){8}(?![\d\w])|(?<![\d\w])1[86]00[\s-]?\d{2,3}[\s-]?\d{3,4}(?![\d\w])/g;
const HANDLE_RE = /(?<![\w@./])@([a-z0-9_](?:[a-z0-9_.]{2,29}))(?![\w@])/gi;

const tld = (host: string) => host.split(".").pop() ?? "";
const isSafeDomain = (host: string) => [...SAFE_DOMAINS].some((d) => host === d || host.endsWith("." + d)) || /\.(gov|nic)\.in$/.test(host);

export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, "");
  if (/^1[86]00\d{6,7}$/.test(d)) return d; // toll-free style numbers often used by fake helplines
  if (d.length === 13 && d.startsWith("0091")) d = d.slice(4);
  else if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  if (/^(\d)\1{9}$/.test(d)) return null; // 9999999999 etc. are placeholders, not real numbers
  return d;
}

export function normalizeDomain(raw: string): string | null {
  const s = raw.trim().replace(/[.,;:!?]+$/, "");
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(s) ? s : "http://" + s).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!host.includes(".") || host.length > 253 || (!/^[a-z]{2,24}$/.test(tld(host)) && !tld(host).startsWith("xn--"))) return null;
  if (/^\d+(\.\d+){3}$/.test(host)) return null;
  if (isSafeDomain(host)) return null;
  return host;
}

export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  if (!/^[a-z0-9][\w.+-]{0,63}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(e)) return null;
  const domain = e.split("@")[1];
  if (OFFICIAL_DOMAINS.some((d) => domain === d || domain.endsWith("." + d)) || /\.(gov|nic)\.in$/.test(domain)) return null;
  return e;
}

export function normalizeUpi(raw: string): string | null {
  const u = raw.trim().toLowerCase();
  return /^[a-z0-9][\w.-]{1,63}@[a-z]{2,20}$/.test(u) ? u : null;
}

function socialFromUrl(raw: string): string | null {
  const m = raw.match(/^(?:https?:\/\/)?(?:www\.)?([a-z.]+)\/(?:@)?([a-z0-9_.]{3,32})/i);
  if (!m) return null;
  const platform = SOCIAL_HOSTS[m[1].toLowerCase()];
  const handle = m[2].toLowerCase().replace(/\.+$/, "");
  if (!platform || RESERVED_HANDLE_PATHS.has(handle) || handle.length < 3) return null;
  return `${platform}:@${handle}`;
}

/** Find indicators in text and replace each with a token. Returns the tokenized text and the indicators found. */
export function tokenizeIndicators(text: string): { text: string; indicators: Indicator[] } {
  const indicators: Indicator[] = [];
  const counters: Record<EntityType, number> = { phone: 0, domain: 0, email: 0, upi: 0, social: 0 };
  const seen = new Map<string, string>(); // type:entity -> token (same entity twice gets one token)
  const add = (type: EntityType, entity: string) => {
    const key = `${type}:${entity}`;
    let token = seen.get(key);
    if (!token) {
      token = `[${type}-${++counters[type]} hidden]`;
      seen.set(key, token);
      indicators.push({ type, entity, token });
    }
    return token;
  };

  let out = text.replace(EMAIL_RE, (m) => {
    const e = normalizeEmail(m);
    return e ? add("email", e) : m;
  });
  out = out.replace(UPI_RE, (m) => {
    const u = normalizeUpi(m);
    return u ? add("upi", u) : m;
  });
  out = out.replace(URL_RE, (m) => {
    const trail = m.match(/[.,;:!?]+$/)?.[0] ?? "";
    const core = trail ? m.slice(0, -trail.length) : m;
    const social = socialFromUrl(core);
    if (social) return add("social", social) + trail;
    const d = normalizeDomain(core);
    return d ? add("domain", d) + trail : m;
  });
  out = out.replace(PHONE_RE, (m) => {
    const p = normalizePhone(m);
    return p ? add("phone", p) : m;
  });
  out = out.replace(HANDLE_RE, (m, h: string) => add("social", `@${h.toLowerCase().replace(/\.+$/, "")}`));
  return { text: out, indicators };
}

/** Keep only the indicators whose tokens the analysis attributed to the scammer. */
export function pickScammerIndicators(indicators: Indicator[], tokens: string[] | undefined): Indicator[] {
  const wanted = new Set((tokens ?? []).map((t) => t.trim().toLowerCase()));
  return indicators.filter((i) => wanted.has(i.token.toLowerCase()));
}

const TOKEN_RE = /\[(?:phone|domain|email|upi|social)-\d+ hidden\]/gi;
/** Replace leftover tokens in AI output with a neutral placeholder. */
export function scrubTokens<T>(value: T): T {
  if (typeof value === "string") return value.replace(TOKEN_RE, "[hidden]") as unknown as T;
  if (Array.isArray(value)) return value.map(scrubTokens) as unknown as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubTokens(v)])) as T;
  return value;
}

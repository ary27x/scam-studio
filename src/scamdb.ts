// Supabase access for the public Scam Database. Server-side only: the service role key never reaches the browser.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { EntityType, Indicator } from "./indicators.js";
import { normalizePhone } from "./indicators.js";

export const ENTITY_TYPES: EntityType[] = ["phone", "domain", "email", "upi", "social"];
const TABLE = "scam_entities";
const PAGE_SIZE = 50;
// Optional: hide entities until they have this many independent reports (default: show all).
const MIN_REPORTS = Math.max(1, Number(process.env.SCAM_DB_MIN_REPORTS) || 1);

let client: SupabaseClient | null = null;
export function scamDbEnabled(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}
function db(): SupabaseClient {
  if (!scamDbEnabled()) throw new ScamDbUnavailable();
  client ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
export class ScamDbUnavailable extends Error {
  constructor() {
    super("The Scam Database is not set up on this server.");
  }
}

/** Atomically add one report for each indicator (new ones are created, existing ones get +1). */
export async function recordIndicators(indicators: Indicator[]): Promise<number> {
  if (!indicators.length) return 0;
  const payload = indicators.map((i) => ({ entity: i.entity, entity_type: i.type }));
  const { data, error } = await db().rpc("record_scam_entities", { p_entities: payload });
  if (error) throw new Error(`Scam Database write failed: ${error.message}`);
  return Number(data ?? 0);
}

export interface ListQuery {
  q?: string;
  type?: string;
  sort?: string;
  page?: number;
}
export interface EntityRow {
  entity: string;
  entity_type: EntityType;
  report_count: number;
  first_reported_at: string;
  last_reported_at: string;
}

/** Search, filter and sort entities. Returns one page plus the filtered and overall totals. */
export async function listIndicators(query: ListQuery) {
  const page = Math.max(0, Math.floor(query.page ?? 0));
  const type = ENTITY_TYPES.includes(query.type as EntityType) ? (query.type as EntityType) : undefined;
  const sort = query.sort === "recent" ? "recent" : "reports";

  let rows = db().from(TABLE).select("entity, entity_type, report_count, first_reported_at, last_reported_at", { count: "exact" }).gte("report_count", MIN_REPORTS);
  if (type) rows = rows.eq("entity_type", type);
  const q = searchTerm(query.q);
  if (q) rows = rows.ilike("entity", `%${q}%`);
  rows =
    sort === "recent"
      ? rows.order("last_reported_at", { ascending: false }).order("report_count", { ascending: false })
      : rows.order("report_count", { ascending: false }).order("last_reported_at", { ascending: false });
  rows = rows.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

  const totalQuery = db().from(TABLE).select("id", { count: "exact", head: true }).gte("report_count", MIN_REPORTS);
  const [list, total] = await Promise.all([rows, totalQuery]);
  if (list.error) throw new Error(`Scam Database read failed: ${list.error.message}`);
  if (total.error) throw new Error(`Scam Database read failed: ${total.error.message}`);
  const matched = list.count ?? 0;
  return {
    items: (list.data ?? []) as EntityRow[],
    matched,
    total: total.count ?? 0,
    page,
    pageSize: PAGE_SIZE,
    hasMore: (page + 1) * PAGE_SIZE < matched,
  };
}

// Normalize the search box the same way entities are stored, and escape LIKE wildcards.
function searchTerm(raw: string | undefined): string {
  let q = String(raw ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 100);
  if (!q) return "";
  if (/^[+\d][\d\s()-]{6,}$/.test(q)) q = normalizePhone(q) ?? q.replace(/\D/g, "");
  else
    q = q
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/\/.*$/, "");
  return q.replace(/[\\%_]/g, (c) => "\\" + c);
}

-- Public Scam Database: suspicious identifiers extracted from scam reports.
-- Run once in the Supabase SQL editor (or with `supabase db push`).

create table if not exists public.scam_entities (
  id                bigint generated always as identity primary key,
  entity            text        not null check (char_length(entity) between 3 and 255),
  entity_type       text        not null check (entity_type in ('phone', 'domain', 'email', 'upi', 'social')),
  report_count      integer     not null default 1 check (report_count > 0),
  first_reported_at timestamptz not null default now(),
  last_reported_at  timestamptz not null default now(),
  unique (entity_type, entity)
);

create index if not exists scam_entities_reports_idx on public.scam_entities (report_count desc, last_reported_at desc);
create index if not exists scam_entities_recent_idx  on public.scam_entities (last_reported_at desc);

-- Only the Scam Studio server (service role) reads or writes this table; the browser goes through the server API.
alter table public.scam_entities enable row level security;

-- Record one report's indicators atomically.
-- p_entities: [{"entity": "8787333220", "entity_type": "phone"}, ...]
-- New entities are inserted; existing ones get report_count + 1 and a fresh last_reported_at.
-- INSERT ... ON CONFLICT is a single atomic statement, so simultaneous reports never create duplicates or lose counts.
create or replace function public.record_scam_entities(p_entities jsonb)
returns integer
language sql
security invoker
set search_path = public
as $$
  with incoming as (
    select distinct lower(trim(e.entity)) as entity, e.entity_type
    from jsonb_to_recordset(p_entities) as e(entity text, entity_type text)
    where e.entity is not null and e.entity_type is not null
  ),
  upserted as (
    insert into public.scam_entities as s (entity, entity_type)
    select entity, entity_type from incoming
    on conflict (entity_type, entity) do update
      set report_count     = s.report_count + 1,
          last_reported_at = now()
    returning 1
  )
  select count(*)::integer from upserted;
$$;

revoke execute on function public.record_scam_entities(jsonb) from public, anon, authenticated;
grant execute on function public.record_scam_entities(jsonb) to service_role;

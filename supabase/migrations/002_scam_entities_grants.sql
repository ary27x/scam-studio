-- Newer Supabase projects don't grant table access to API roles automatically.
-- The Scam Studio server (service role) needs to read, insert and update scam_entities.
-- The browser never talks to this table directly, so anon/authenticated get nothing.
grant usage on schema public to service_role;
grant select, insert, update on table public.scam_entities to service_role;
grant usage, select on sequence public.scam_entities_id_seq to service_role;

-- Apply once as the project administrator. Set a unique login password separately.
-- Keep this schema out of the Supabase Data API's exposed schemas.
create role sealbyte_app login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
alter role sealbyte_app set statement_timeout = '5s';
create schema sealbyte;
revoke all on schema sealbyte from public, anon, authenticated, service_role;
grant usage on schema sealbyte to sealbyte_app;

-- No review IDs, credentials, addresses or evidence. One aggregate row per UTC day.
create table sealbyte.model_usage (
  day date primary key,
  attempts integer not null default 0 check (attempts >= 0),
  completed integer not null default 0 check (completed between 0 and attempts),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0)
);
alter table sealbyte.model_usage enable row level security;
revoke all on sealbyte.model_usage from public, anon, authenticated, service_role;
grant select, insert, update on sealbyte.model_usage to sealbyte_app;
create policy runtime_only on sealbyte.model_usage for all to sealbyte_app
  using (true) with check (true);

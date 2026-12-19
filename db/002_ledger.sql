-- Run as the owner of 001. Never bootstrap or repair a shared database here.
begin;
set local search_path = pg_catalog;

do $$
declare
  app constant oid := 'sealbyte_app'::regrole;
  meter constant oid := 'sealbyte.model_usage'::regclass;
begin
  if not exists (
    select from pg_roles where oid = app and rolcanlogin and not
      (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls or rolinherit)
  ) or exists (select from pg_auth_members where member = app) then
    raise exception 'Incompatible sealbyte_app role';
  end if;

  if not exists (
    select from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.oid = meter and c.relkind = 'r' and c.relpersistence = 'p'
      and c.relowner = current_user::regrole and n.nspowner = c.relowner
      and c.relrowsecurity
  ) then
    raise exception 'Expected the administrator-owned 001 schema and RLS table';
  end if;

  if (select array_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                       || case when a.attnotnull then '' else ' nullable' end
                       || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
                       order by a.attnum)
      from pg_attribute a left join pg_attrdef d
        on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = meter and a.attnum > 0 and not a.attisdropped)
    is distinct from array['day date', 'attempts integer default 0', 'completed integer default 0',
                           'input_tokens bigint default 0', 'output_tokens bigint default 0'] then
    raise exception 'Incompatible 001 columns or defaults';
  end if;

  if array(
    select translate(pg_get_constraintdef(oid), '()', '') from pg_constraint
    where conrelid = meter and contype <> 'n' order by 1
  ) <> array['CHECK attempts >= 0', 'CHECK completed >= 0 AND completed <= attempts',
             'CHECK input_tokens >= 0', 'CHECK output_tokens >= 0', 'PRIMARY KEY day'] then
    raise exception 'Incompatible 001 key or counter checks';
  end if;

  if (select count(*) from pg_policy where polrelid = meter) <> 1 or not exists (
    select from pg_policy where polrelid = meter and polname = 'runtime_only'
      and polcmd = '*' and polpermissive and polroles = array[app]
      and pg_get_expr(polqual, polrelid) = 'true' and pg_get_expr(polwithcheck, polrelid) = 'true'
  ) then
    raise exception 'Incompatible 001 RLS policy';
  end if;

  if exists (
    select from pg_roles where rolname in ('anon', 'authenticated', 'service_role')
      and has_schema_privilege(oid, 'sealbyte', 'USAGE,CREATE')
  ) or array(
    select case when g.grantee = app and not g.is_grantable then g.privilege_type end
    from pg_namespace n, aclexplode(n.nspacl) g
    where n.nspname = 'sealbyte' and g.grantee <> n.nspowner
  ) <> array['USAGE'] or array(
    select case when g.grantee = app and not g.is_grantable then g.privilege_type end
    from pg_class c, aclexplode(c.relacl) g
    where c.oid = meter and g.grantee <> c.relowner order by 1
  ) <> array['INSERT', 'SELECT', 'UPDATE'] or exists (
    select from pg_attribute where attrelid = meter and cardinality(attacl) > 0
  ) then
    raise exception 'Incompatible 001 grants';
  end if;
end;
$$;

create table if not exists sealbyte.schema_migrations (
  version text primary key,
  recorded_at timestamptz not null default now()
);
alter table sealbyte.schema_migrations enable row level security;
revoke all on sealbyte.schema_migrations from public, anon, authenticated, service_role, sealbyte_app;

do $$
declare
  ledger constant oid := 'sealbyte.schema_migrations'::regclass;
begin
  if not exists (
    select from pg_class where oid = ledger and relkind = 'r' and relpersistence = 'p'
      and relowner = current_user::regrole and relrowsecurity and not relforcerowsecurity
  ) or not exists (
    select from pg_attribute where attrelid = ledger and attname = 'recorded_at'
      and atttypid = 'timestamptz'::regtype and attnotnull and not attisdropped
  ) or exists (select from pg_policy where polrelid = ledger)
    or exists (select from pg_class c, aclexplode(c.relacl) g
               where c.oid = ledger and g.grantee <> c.relowner)
    or exists (select from pg_attribute where attrelid = ledger and cardinality(attacl) > 0) then
    raise exception 'Expected an administrator-only migration ledger';
  end if;
end;
$$;

insert into sealbyte.schema_migrations (version)
values ('001_gateway_usage.sql'), ('002_ledger.sql')
on conflict (version) do nothing;
commit;

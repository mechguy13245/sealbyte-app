-- Run as the owner of 001. Missing relations or roles also raise errors.
begin transaction read only;
set local search_path = pg_catalog;

do $$
declare
  app constant oid := 'sealbyte_app'::regrole;
  meter constant oid := 'sealbyte.model_usage'::regclass;
  ledger constant oid := 'sealbyte.schema_migrations'::regclass;
  exposed regclass;
begin
  if not exists (
    select from pg_roles where oid = app and rolcanlogin and not
      (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls or rolinherit)
  ) or exists (select from pg_auth_members where member = app) then
    raise exception 'Incompatible sealbyte_app role';
  end if;

  if exists (
    select from pg_namespace where nspname = 'sealbyte' and nspowner <> current_user::regrole
  ) or exists (
    select from pg_class where oid in (meter, ledger)
      and (relowner <> current_user::regrole or relkind <> 'r' or relpersistence <> 'p'
           or not relrowsecurity)
  ) then
    raise exception 'Expected administrator ownership and RLS on both SealByte tables';
  end if;

  -- Reject inherited API access, PUBLIC grants and grant options.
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
    select from pg_class c, aclexplode(c.relacl) g
    where c.oid = ledger and g.grantee <> c.relowner
  ) or exists (
    select from pg_attribute where attrelid in (meter, ledger) and cardinality(attacl) > 0
  ) then
    raise exception 'Unexpected SealByte schema, table or column privileges';
  end if;

  if (select count(*) from pg_policy where polrelid in (meter, ledger)) <> 1 or not exists (
    select from pg_policy where polrelid = meter and polname = 'runtime_only'
      and polcmd = '*' and polpermissive and polroles = array[app]
      and pg_get_expr(polqual, polrelid) = 'true' and pg_get_expr(polwithcheck, polrelid) = 'true'
  ) then
    raise exception 'Expected only the 001 runtime_only policy and no ledger policies';
  end if;

  if exists (
    select from pg_namespace
    where (nspname in ('gateleaf', 'vidlash') and has_schema_privilege(app, oid, 'USAGE,CREATE'))
       or (nspname = 'public' and has_schema_privilege(app, oid, 'CREATE'))
  ) then
    raise exception 'sealbyte_app has access to a reserved schema or CREATE on public';
  end if;

  -- Check effective grants even without schema USAGE. Skip system and extension catalogs.
  select c.oid::regclass into exposed
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
    and c.relkind in ('r', 'p', 'v', 'm', 'f') and c.oid not in (meter, ledger)
    and not exists (select from pg_depend d where d.classid = 'pg_class'::regclass
                    and d.objid = c.oid and d.deptype = 'e')
    and (c.relowner = app or has_table_privilege(app, c.oid,
         'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER' ||
         case when current_setting('server_version_num')::int >= 170000 then ',MAINTAIN' else '' end)
         or has_any_column_privilege(app, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
  limit 1;
  if exposed is not null then
    raise exception 'sealbyte_app has privileges on %', exposed;
  end if;

  if (select count(distinct version) from sealbyte.schema_migrations
      where version in ('001_gateway_usage.sql', '002_ledger.sql') and recorded_at is not null) <> 2 then
    raise exception 'Missing SealByte migration records';
  end if;
end;
$$;
commit;

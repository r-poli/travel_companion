-- Read-only. Prints the structure of the database: tables, access rules, functions.
-- It changes nothing and shows no trips, bookings, flights or passwords.
select string_agg(line, E'\n' order by ord, line) as paste_this
from (
  select 1 as ord, 'COLUMN ' || table_name || '.' || column_name || ' ' || data_type || ' (' || udt_name || ')'
         || case when is_nullable = 'NO' then ' not null' else '' end
         || coalesce(' default ' || column_default, '') as line
    from information_schema.columns where table_schema = 'public'
  union all
  select 2, 'CONSTRAINT ' || conrelid::regclass::text || ': ' || pg_get_constraintdef(oid)
    from pg_constraint where connamespace = 'public'::regnamespace
  union all
  select 3, 'RLS ' || relname || ': ' || case when relrowsecurity then 'on' else 'OFF' end
    from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
  union all
  select 4, 'POLICY ' || schemaname || '.' || tablename || ' | ' || policyname || ' | ' || cmd || ' | to ' || array_to_string(roles, ',')
         || ' | using: ' || coalesce(qual, '-') || ' | check: ' || coalesce(with_check, '-')
    from pg_policies where schemaname in ('public', 'storage')
  union all
  select 5, 'GRANT ' || table_name || ' to ' || grantee || ': ' || string_agg(privilege_type, ',' order by privilege_type)
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated') group by table_name, grantee
  union all
  select 5, 'GRANT ' || table_name || '(' || string_agg(column_name, ',' order by column_name) || ') to ' || grantee || ': ' || privilege_type
    from information_schema.column_privileges
   where table_schema = 'public' and grantee in ('anon', 'authenticated')
     and (table_name, grantee, privilege_type) not in (select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public')
   group by table_name, grantee, privilege_type
  union all
  select 6, 'TRIGGER ' || t.tgrelid::regclass::text || ': ' || pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not t.tgisinternal and n.nspname in ('public', 'auth')
  union all
  select 7, 'REALTIME ' || schemaname || '.' || tablename from pg_publication_tables where pubname = 'supabase_realtime'
  union all
  select 8, 'BUCKET ' || id || ' public=' || public::text from storage.buckets
  union all
  select 9, 'FUNCTION anon may run: ' || has_function_privilege('anon', p.oid, 'execute')::text
         || ', signed-in may run: ' || has_function_privilege('authenticated', p.oid, 'execute')::text || E'\n' || pg_get_functiondef(p.oid)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
) s;

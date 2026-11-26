-- محاكاة بسيطة لما يوفّره Supabase، لتشغيل الـ migrations والاختبارات على PGlite بلا Docker.
-- لا يُشغَّل على Supabase الحقيقي.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

grant usage on schema public to anon, authenticated, service_role;

-- مثل Supabase: كل جديد في public ممنوح لـ anon وauthenticated افتراضياً.
-- الـ migrations يجب أن تسحب هذا بنفسها؛ هذه المحاكاة تتأكد أنها تفعل.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text unique,
  encrypted_password text
);

create function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

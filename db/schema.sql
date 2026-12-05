-- PANCARE institutional platform — PostgreSQL schema (13+ / Supabase compatible)
-- Applied by `npm run db:migrate`. Safe to re-run: every statement is idempotent.

-- gen_random_uuid() is core in PostgreSQL 13+, so no extension is required.
-- pgcrypto is created only where it is available (older clusters).
do $$
begin
  create extension if not exists pgcrypto;
exception when others then
  raise notice 'pgcrypto unavailable, using the built-in gen_random_uuid()';
end
$$;

-- ---------------------------------------------------------------- content rows
-- Every CMS resource (projects, albums, images, news, reports, partners,
-- locations) is one row here. `data` keeps the editor payload, while status and
-- published are promoted to real columns so the public site and RLS can filter
-- on them without parsing JSON.
create table if not exists content (
  id          uuid primary key default gen_random_uuid(),
  collection  text not null,
  data        jsonb not null default '{}'::jsonb,
  status      text not null default 'draft' check (status in ('draft', 'pending', 'published')),
  published   boolean not null default false,
  created_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Ownership tracking for existing installs (idempotent).
alter table content add column if not exists created_by text;
create index if not exists content_created_by_idx on content (created_by);

create index if not exists content_collection_idx on content (collection);
create index if not exists content_public_idx on content (collection, published);
create index if not exists content_status_idx on content (collection, status);
create index if not exists content_data_gin_idx on content using gin (data);

-- ------------------------------------------------------------------- accounts
create table if not exists app_users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  name          text,
  role          text not null default 'viewer'
                check (role in ('super_admin', 'admin', 'content_manager', 'editor', 'viewer')),
  password_hash text not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------- audit trail
create table if not exists audit_log (
  id         uuid primary key default gen_random_uuid(),
  actor      text not null default 'system',
  action     text not null,
  collection text,
  item       text,
  at         timestamptz not null default now()
);
create index if not exists audit_log_at_idx on audit_log (at desc);

-- ------------------------------------------------------------ media in the DB
-- Uploaded photographs are stored in PostgreSQL so the gallery survives a
-- container restart on hosting plans without a persistent disk.
create table if not exists media (
  id          uuid primary key default gen_random_uuid(),
  filename    text not null unique,
  mime        text not null,
  size_bytes  integer not null,
  body        bytea not null,
  uploaded_by text,
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------------- settings
create table if not exists app_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------- contact form
create table if not exists messages (
  id         uuid primary key default gen_random_uuid(),
  data       jsonb not null default '{}'::jsonb,
  read       boolean not null default false,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ row level security
-- The Node server connects with a privileged role, so RLS protects *direct*
-- access (Supabase anon/authenticated keys, psql users, BI tools). The effective
-- role is read from `pancare.role`, or from the Supabase JWT claims.
create or replace function pancare_role() returns text
language plpgsql stable as $$
declare
  claims text;
  role text;
begin
  role := nullif(current_setting('pancare.role', true), '');
  if role is not null then
    return role;
  end if;
  claims := nullif(current_setting('request.jwt.claims', true), '');
  if claims is not null then
    begin
      return coalesce(nullif(claims::jsonb ->> 'pancare_role', ''), 'authenticated');
    exception when others then
      return 'authenticated';
    end;
  end if;
  return 'anon';
end;
$$;

alter table content      enable row level security;
alter table app_users    enable row level security;
alter table audit_log    enable row level security;
alter table media        enable row level security;
alter table messages     enable row level security;
alter table app_settings enable row level security;

drop policy if exists content_public_read on content;
create policy content_public_read on content for select
  using (published and pancare_role() in ('anon', 'authenticated', 'editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists content_staff_read on content;
create policy content_staff_read on content for select
  using (pancare_role() in ('editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists content_staff_insert on content;
create policy content_staff_insert on content for insert
  with check (
    pancare_role() in ('editor', 'content_manager', 'admin', 'super_admin')
    and (status <> 'published' or pancare_role() in ('content_manager', 'admin', 'super_admin'))
  );

drop policy if exists content_manager_write on content;
create policy content_manager_write on content for update
  using (pancare_role() in ('content_manager', 'admin', 'super_admin'))
  with check (pancare_role() in ('content_manager', 'admin', 'super_admin'));

drop policy if exists content_manager_delete on content;
create policy content_manager_delete on content for delete
  using (pancare_role() in ('content_manager', 'admin', 'super_admin'));

drop policy if exists users_admin_read on app_users;
create policy users_admin_read on app_users for select
  using (pancare_role() in ('admin', 'super_admin'));

drop policy if exists users_admin_write on app_users;
create policy users_admin_write on app_users for update
  using (pancare_role() in ('admin', 'super_admin'))
  with check (pancare_role() in ('admin', 'super_admin'));

drop policy if exists audit_staff_read on audit_log;
create policy audit_staff_read on audit_log for select
  using (pancare_role() in ('content_manager', 'admin', 'super_admin'));

drop policy if exists audit_staff_insert on audit_log;
create policy audit_staff_insert on audit_log for insert
  with check (pancare_role() in ('editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists media_public_read on media;
create policy media_public_read on media for select
  using (pancare_role() in ('anon', 'authenticated', 'editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists media_staff_insert on media;
create policy media_staff_insert on media for insert
  with check (pancare_role() in ('editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists media_manager_delete on media;
create policy media_manager_delete on media for delete
  using (pancare_role() in ('content_manager', 'admin', 'super_admin'));

drop policy if exists messages_staff_read on messages;
create policy messages_staff_read on messages for select
  using (pancare_role() in ('content_manager', 'admin', 'super_admin'));

drop policy if exists messages_public_insert on messages;
create policy messages_public_insert on messages for insert
  with check (pancare_role() in ('anon', 'authenticated', 'editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists settings_staff_read on app_settings;
create policy settings_staff_read on app_settings for select
  using (pancare_role() in ('editor', 'content_manager', 'admin', 'super_admin'));

drop policy if exists settings_manager_write on app_settings;
create policy settings_manager_write on app_settings for all
  using (pancare_role() in ('content_manager', 'admin', 'super_admin'))
  with check (pancare_role() in ('content_manager', 'admin', 'super_admin'));

-- ------------------------------------------------------------------- sessions
-- Durable CMS sessions: sign-in survives a restart or a second instance.
create table if not exists app_sessions (
  token       text primary key,
  user_id     uuid not null,
  role        text not null,
  csrf        text not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index if not exists app_sessions_expires_idx on app_sessions (expires_at);

alter table app_sessions enable row level security;
-- No policies: only the privileged server role may read session tokens.
-- Supabase exposes the anon/authenticated roles; revoke from them when present.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on app_sessions from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on app_sessions from authenticated';
  end if;
end
$$;

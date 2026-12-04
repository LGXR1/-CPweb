-- Run in the SQL editor of the dedicated Supabase project for this site.
-- This script is repeatable and does not erase existing records.
create table if not exists public.cpweb_space (
  id smallint primary key check (id = 1),
  revision bigint not null default 0 check (revision >= 0),
  body jsonb
);
insert into public.cpweb_space (id, revision, body)
values (1, 0, null) on conflict (id) do nothing;

create table if not exists public.cpweb_pin_attempts (
  id smallint primary key check (id = 1),
  attempts integer not null default 0,
  expires_at timestamptz not null default now()
);
insert into public.cpweb_pin_attempts (id) values (1) on conflict (id) do nothing;

alter table public.cpweb_space enable row level security;
alter table public.cpweb_pin_attempts enable row level security;
revoke all on public.cpweb_space, public.cpweb_pin_attempts from public, anon, authenticated;
grant select, update on public.cpweb_space to service_role;
grant select, update on public.cpweb_pin_attempts to service_role;

create or replace function public.cpweb_reserve_pin_attempt()
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed integer;
begin
  update public.cpweb_pin_attempts
  set attempts = case when expires_at <= now() then 1 else attempts + 1 end,
      expires_at = case when expires_at <= now() then now() + interval '15 minutes' else expires_at end
  where id = 1 and (expires_at <= now() or attempts < 5);
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

create or replace function public.cpweb_reset_pin_attempts()
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.cpweb_pin_attempts set attempts = 0, expires_at = now() where id = 1;
$$;

revoke all on function public.cpweb_reserve_pin_attempt() from public, anon, authenticated;
revoke all on function public.cpweb_reset_pin_attempts() from public, anon, authenticated;
grant execute on function public.cpweb_reserve_pin_attempt() to service_role;
grant execute on function public.cpweb_reset_pin_attempts() to service_role;

-- Create a private bucket named cpweb-photos through the Storage dashboard.

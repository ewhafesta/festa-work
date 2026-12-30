begin;

create table if not exists public.portal_festival_info (
 id uuid primary key default gen_random_uuid(),
 category text not null check (category in ('operation','timetable','map','program','manual')),
 title text not null check (length(trim(title)) between 1 and 160),
 content text not null default '',
 responsible_team_id text references public.portal_teams(id) on delete set null,
 starts_at timestamptz,
 ends_at timestamptz,
 url text,
 sort_order integer not null default 0,
 updated_by uuid references public.portal_members(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint portal_festival_info_dates check (ends_at is null or starts_at is null or ends_at >= starts_at)
);
create index if not exists portal_festival_info_category_order
 on public.portal_festival_info(category, sort_order, starts_at);

create table if not exists public.portal_emergency_contacts (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(trim(name)) between 1 and 100),
 role text not null default '',
 team_id text references public.portal_teams(id) on delete set null,
 phone text not null check (length(trim(phone)) between 3 and 50),
 sort_order integer not null default 0,
 updated_by uuid references public.portal_members(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists portal_emergency_contacts_order
 on public.portal_emergency_contacts(sort_order, team_id, name);

create or replace function public.portal_can_manage_reference_info()
returns boolean language sql stable security definer set search_path = '' as $$
 select public.portal_is_member() and (
  public.portal_is_admin() or exists(
   select 1 from public.portal_members m
   where m.id=(select auth.uid()) and m.job_title in ('chair','vice','team_lead','part_lead')
  )
 )
$$;

alter table public.portal_festival_info enable row level security;
alter table public.portal_emergency_contacts enable row level security;
drop policy if exists portal_festival_info_read on public.portal_festival_info;
drop policy if exists portal_festival_info_insert on public.portal_festival_info;
drop policy if exists portal_festival_info_update on public.portal_festival_info;
drop policy if exists portal_festival_info_delete on public.portal_festival_info;
drop policy if exists portal_emergency_contacts_read on public.portal_emergency_contacts;
drop policy if exists portal_emergency_contacts_insert on public.portal_emergency_contacts;
drop policy if exists portal_emergency_contacts_update on public.portal_emergency_contacts;
drop policy if exists portal_emergency_contacts_delete on public.portal_emergency_contacts;

create policy portal_festival_info_read on public.portal_festival_info
 for select to authenticated using ((select public.portal_is_member()));
create policy portal_festival_info_insert on public.portal_festival_info
 for insert to authenticated with check ((select public.portal_can_manage_reference_info()));
create policy portal_festival_info_update on public.portal_festival_info
 for update to authenticated using ((select public.portal_can_manage_reference_info()))
 with check ((select public.portal_can_manage_reference_info()));
create policy portal_festival_info_delete on public.portal_festival_info
 for delete to authenticated using ((select public.portal_can_manage_reference_info()));

create policy portal_emergency_contacts_read on public.portal_emergency_contacts
 for select to authenticated using ((select public.portal_is_member()));
create policy portal_emergency_contacts_insert on public.portal_emergency_contacts
 for insert to authenticated with check ((select public.portal_can_manage_reference_info()));
create policy portal_emergency_contacts_update on public.portal_emergency_contacts
 for update to authenticated using ((select public.portal_can_manage_reference_info()))
 with check ((select public.portal_can_manage_reference_info()));
create policy portal_emergency_contacts_delete on public.portal_emergency_contacts
 for delete to authenticated using ((select public.portal_can_manage_reference_info()));

grant select, insert, update, delete on public.portal_festival_info to authenticated;
grant select, insert, update, delete on public.portal_emergency_contacts to authenticated;

commit;

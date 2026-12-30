-- EFWork festival operations. Existing festival entries and attachments are preserved.
begin;
alter table public.portal_festival_info
 add column if not exists summary text not null default '',
 add column if not exists location text not null default '',
 add column if not exists audience_scope text not null default 'all',
 add column if not exists manual_id uuid references public.portal_festival_info(id) on delete set null,
 add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.portal_festival_info drop constraint if exists portal_festival_info_category_check;
alter table public.portal_festival_info add constraint portal_festival_info_category_check
 check (category in ('operation','timetable','map','program','manual','rain'));
alter table public.portal_festival_info drop constraint if exists portal_festival_info_scope_check;
alter table public.portal_festival_info add constraint portal_festival_info_scope_check
 check (audience_scope in ('all','leaders','booth','operations','safety','program','partnership','stage','promotion','design','media','pr'));
drop policy if exists portal_festival_info_read on public.portal_festival_info;
create policy portal_festival_info_read on public.portal_festival_info for select to authenticated using (
 (select public.portal_is_member()) and
 (category<>'timetable' or public.portal_can_view_entry('schedule',audience_scope,audience_scope,array[]::text[]))
);

create table if not exists public.portal_festival_shifts (
 id uuid primary key default gen_random_uuid(),
 staff_name text not null check (char_length(btrim(staff_name)) between 1 and 100),
 team_id text not null references public.portal_teams(id),
 position text not null default '' check (char_length(position)<=100),
 location text not null default '' check (char_length(location)<=200),
 starts_at timestamptz not null,
 ends_at timestamptz not null,
 checked_in_at timestamptz,
 checked_out_at timestamptz,
 updated_by uuid references public.portal_members(id) on delete set null,
 created_at timestamptz not null default now(),
 check (ends_at>starts_at),
 check (checked_out_at is null or (checked_in_at is not null and checked_out_at>=checked_in_at))
);
create index if not exists portal_festival_shifts_start_idx on public.portal_festival_shifts(starts_at,team_id);
alter table public.portal_festival_shifts enable row level security;
drop policy if exists festival_shifts_read on public.portal_festival_shifts;
drop policy if exists festival_shifts_insert on public.portal_festival_shifts;
drop policy if exists festival_shifts_update on public.portal_festival_shifts;
drop policy if exists festival_shifts_delete on public.portal_festival_shifts;
create policy festival_shifts_read on public.portal_festival_shifts for select to authenticated using ((select public.portal_is_member()));
create policy festival_shifts_insert on public.portal_festival_shifts for insert to authenticated with check ((select public.portal_can_manage_reference_info()));
create policy festival_shifts_update on public.portal_festival_shifts for update to authenticated using ((select public.portal_can_manage_reference_info())) with check ((select public.portal_can_manage_reference_info()));
create policy festival_shifts_delete on public.portal_festival_shifts for delete to authenticated using ((select public.portal_can_manage_reference_info()));
revoke all on public.portal_festival_shifts from anon;
grant select,insert,update,delete on public.portal_festival_shifts to authenticated;
commit;

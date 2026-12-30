begin;
create table if not exists public.portal_meeting_slots (
 id uuid primary key default gen_random_uuid(),
 record_id uuid not null references public.portal_records(id) on delete cascade,
 start_at timestamptz not null,
 end_at timestamptz not null,
 created_by uuid not null default auth.uid() references public.portal_members(id),
 created_at timestamptz not null default now(),
 constraint portal_meeting_slots_time check (end_at > start_at and end_at-start_at <= interval '7 days'),
 unique (record_id,start_at,end_at)
);
create table if not exists public.portal_slot_votes (
 slot_id uuid not null references public.portal_meeting_slots(id) on delete cascade,
 member_id uuid not null default auth.uid() references public.portal_members(id),
 response text not null check (response in ('yes','maybe','no')),
 updated_at timestamptz not null default now(),
 primary key (slot_id,member_id)
);
alter table public.portal_meeting_slots enable row level security;
alter table public.portal_slot_votes enable row level security;
revoke all on public.portal_meeting_slots, public.portal_slot_votes from anon;
grant select,insert on public.portal_meeting_slots to authenticated;
grant select,insert,update on public.portal_slot_votes to authenticated;
drop policy if exists portal_slots_read on public.portal_meeting_slots;
create policy portal_slots_read on public.portal_meeting_slots for select to authenticated using ((select public.portal_is_member()));
drop policy if exists portal_slots_insert on public.portal_meeting_slots;
create policy portal_slots_insert on public.portal_meeting_slots for insert to authenticated with check (
 (select public.portal_is_member()) and created_by=(select auth.uid()) and exists (
  select 1 from public.portal_records r where r.id=record_id and r.kind='meeting' and r.status<>'cancelled'
  and ((select public.portal_is_admin()) or r.team_id=(select public.portal_my_team()))
 )
);
drop policy if exists portal_votes_read on public.portal_slot_votes;
create policy portal_votes_read on public.portal_slot_votes for select to authenticated using ((select public.portal_is_member()));
drop policy if exists portal_votes_insert on public.portal_slot_votes;
create policy portal_votes_insert on public.portal_slot_votes for insert to authenticated with check (
 (select public.portal_is_member()) and member_id=(select auth.uid()) and exists (
  select 1 from public.portal_meeting_slots s join public.portal_records r on r.id=s.record_id
  where s.id=slot_id and r.kind='meeting' and r.status<>'cancelled'
 )
);
drop policy if exists portal_votes_update on public.portal_slot_votes;
create policy portal_votes_update on public.portal_slot_votes for update to authenticated using (
 (select public.portal_is_member()) and member_id=(select auth.uid())
) with check (
 (select public.portal_is_member()) and member_id=(select auth.uid()) and exists (
  select 1 from public.portal_meeting_slots s join public.portal_records r on r.id=s.record_id
  where s.id=slot_id and r.kind='meeting' and r.status<>'cancelled'
 )
);
commit;

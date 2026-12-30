begin;
create table if not exists public.portal_member_status_messages (
 member_id uuid primary key references public.portal_members(id) on delete cascade,
 message text not null default '' check (char_length(message)<=12),
 updated_at timestamptz not null default now()
);
alter table public.portal_member_status_messages enable row level security;
drop policy if exists member_status_read on public.portal_member_status_messages;
drop policy if exists member_status_insert on public.portal_member_status_messages;
drop policy if exists member_status_update on public.portal_member_status_messages;
create policy member_status_read on public.portal_member_status_messages for select to authenticated
 using ((select public.portal_is_member()));
create policy member_status_insert on public.portal_member_status_messages for insert to authenticated
 with check ((select public.portal_is_member()) and member_id=(select auth.uid()));
create policy member_status_update on public.portal_member_status_messages for update to authenticated
 using ((select public.portal_is_member()) and member_id=(select auth.uid()))
 with check ((select public.portal_is_member()) and member_id=(select auth.uid()));
revoke all on public.portal_member_status_messages from anon;
grant select,insert,update on public.portal_member_status_messages to authenticated;
commit;

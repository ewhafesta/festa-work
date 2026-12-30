begin;
create table if not exists public.portal_member_private (
 member_id uuid primary key references public.portal_members(id) on delete cascade,
 department text check (char_length(department)<=100),
 student_number text check (char_length(student_number)<=20),
 phone text check (char_length(phone)<=25),
 updated_at timestamptz not null default now()
);
alter table public.portal_member_private enable row level security;
revoke all on public.portal_member_private from public,anon,authenticated;
grant select,insert,update on public.portal_member_private to authenticated;
drop policy if exists member_private_own on public.portal_member_private;
create policy member_private_own on public.portal_member_private for all to authenticated
 using ((select public.portal_is_member()) and member_id=(select auth.uid()))
 with check ((select public.portal_is_member()) and member_id=(select auth.uid()));
commit;

begin;
alter table public.portal_team_checklist add column if not exists due_on date;
update public.portal_team_checklist
 set due_on=(created_at at time zone 'Asia/Seoul')::date where due_on is null;
alter table public.portal_team_checklist
 alter column due_on set default ((now() at time zone 'Asia/Seoul')::date),
 alter column due_on set not null;
alter table public.portal_members add column if not exists account_deleted_at timestamptz;
create or replace function public.portal_can_manage_calendar()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(
  select 1 from public.portal_members where id=(select auth.uid())
   and (can_manage_calendar or job_title='deputy_lead'))
$$;
commit;

begin;
alter table public.portal_members
 add column if not exists can_delete_all boolean not null default false,
 add column if not exists can_manage_calendar boolean not null default false;
update public.portal_members set
 can_delete_all=(job_title in ('chair','vice','team_lead','part_lead')),
 can_manage_calendar=(job_title in ('chair','vice','team_lead','part_lead'));
alter table public.portal_members
 add constraint portal_permissions_leadership_only check (
  job_title in ('chair','vice','team_lead','part_lead') or (not can_delete_all and not can_manage_calendar)
 ),
 add constraint portal_chair_permissions check (
  job_title not in ('chair','vice') or (can_delete_all and can_manage_calendar)
 );
create or replace function public.portal_can_delete_all()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(
  select 1 from public.portal_members where id=(select auth.uid()) and can_delete_all)
$$;
create or replace function public.portal_can_manage_calendar()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(
  select 1 from public.portal_members where id=(select auth.uid()) and can_manage_calendar)
$$;
alter policy portal_record_delete on public.portal_records using (
 (select public.portal_is_member()) and
 (created_by=(select auth.uid()) or (select public.portal_can_delete_all()))
);
alter policy portal_record_insert on public.portal_records with check (
 (select public.portal_is_member()) and created_by=(select auth.uid())
 and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team()))
 and (kind<>'schedule' or (select public.portal_can_manage_calendar()))
);
alter policy portal_record_update on public.portal_records using (
 (select public.portal_is_member()) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
) with check (
 (select public.portal_is_member()) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
);
commit;

begin;
create or replace function public.portal_dashboard_can_edit_status(p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_members m where m.id=(select auth.uid())
  and m.team_id=p_team and (
   m.job_title in ('team_lead','deputy_lead','part_lead')
   or (m.job_title='chair' and p_team='chair')
   or (m.job_title='vice' and p_team='vice')
  )
 );
$$;
revoke all on function public.portal_dashboard_can_edit_status(text) from public,anon;
grant execute on function public.portal_dashboard_can_edit_status(text) to authenticated;
commit;

begin;
-- Only the chair may read or change full member information.
create or replace function public.portal_can_manage_member_info()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(select 1 from public.portal_members
  where id=(select auth.uid()) and job_title='chair')
$$;
revoke all on function public.portal_can_manage_member_info() from public,anon;
grant execute on function public.portal_can_manage_member_info() to authenticated;
drop policy if exists member_private_own on public.portal_member_private;
drop policy if exists member_private_chair on public.portal_member_private;
create policy member_private_chair on public.portal_member_private for all to authenticated
 using ((select public.portal_can_manage_member_info()))
 with check ((select public.portal_can_manage_member_info()));
-- The organization chart receives only the department and the first two digits.
create or replace function public.portal_org_member_summary()
returns table(member_id uuid,department text,student_prefix text)
language sql stable security definer set search_path='' as $$
 select p.member_id,p.department,
  case when p.student_number ~ '^[0-9]{2}' then left(p.student_number,2) else null end
 from public.portal_member_private p join public.portal_members m on m.id=p.member_id
 where (select public.portal_is_member()) and m.active and m.removed_at is null
$$;
revoke all on function public.portal_org_member_summary() from public,anon;
grant execute on function public.portal_org_member_summary() to authenticated;
commit;

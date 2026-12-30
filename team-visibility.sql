begin;
alter table public.portal_records add column if not exists meeting_team_ids text[] not null default '{}';

-- Preserve the existing calendar tag on meetings. Committee-wide meetings tag every team.
update public.portal_records set meeting_team_ids=case
 when calendar_scope='all' then array['booth','operations','safety','program','partnership','stage','promotion']
 when calendar_scope in ('booth','operations','safety','program','partnership','stage','promotion','design','media','pr') then array[calendar_scope]
 else '{}'::text[] end
 where kind='meeting' and cardinality(meeting_team_ids)=0;
alter table public.portal_records add constraint portal_meeting_team_tags check (
 meeting_team_ids <@ array['booth','operations','safety','program','partnership','stage','promotion','design','media','pr']::text[]
 and (kind='meeting' or cardinality(meeting_team_ids)=0)
);

create or replace function public.portal_can_view_entry(p_kind text,p_scope text,p_team text,p_tags text[])
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_members m where m.id=(select auth.uid()) and (
   m.job_title in ('chair','vice') or
   case
    when p_kind='task' then p_team=m.team_id
    when p_kind='meeting' then
     case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
     else m.team_id=any(p_tags) or exists (
      select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=any(p_tags)) end
    when p_kind in ('schedule','room') then
     case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
     else p_scope='all' or p_scope=m.team_id
      or exists (select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=p_scope)
     end
    else true
   end
  )
 )
$$;

create or replace function public.portal_can_view_record(record uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.portal_records r where r.id=record
  and public.portal_can_view_entry(r.kind,r.calendar_scope,r.team_id,r.meeting_team_ids))
$$;
alter policy portal_record_read on public.portal_records using (
 public.portal_can_view_entry(kind,calendar_scope,team_id,meeting_team_ids)
);
alter policy portal_record_delete on public.portal_records using (
 public.portal_can_view_entry(kind,calendar_scope,team_id,meeting_team_ids) and
 (created_by=(select auth.uid()) or (select public.portal_can_delete_all()))
);
alter policy portal_record_insert on public.portal_records with check (
 (select public.portal_is_member()) and created_by=(select auth.uid())
 and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team()))
 and public.portal_can_view_entry(kind,calendar_scope,team_id,meeting_team_ids)
 and (kind<>'schedule' or (select public.portal_can_manage_calendar()))
);
alter policy portal_record_update on public.portal_records using (
 public.portal_can_view_entry(kind,calendar_scope,team_id,meeting_team_ids) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
) with check (
 public.portal_can_view_entry(kind,calendar_scope,team_id,meeting_team_ids) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
);
commit;

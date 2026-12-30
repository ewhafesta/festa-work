begin;

alter table public.portal_records
 add column if not exists calendar_scope text,
 add column if not exists calendar_color text;

-- Preserve existing schedules in the committee-wide calendar.
update public.portal_records set calendar_scope='all',
 status=case when status='review' then 'doing' else status end
 where kind='schedule' and calendar_scope is null;

alter table public.portal_records
 add constraint portal_calendar_scope_check check (
  (kind='schedule' and calendar_scope is not null and calendar_scope in
   ('all','leaders','booth','operations','safety','program','partnership','stage','promotion','design','media','pr'))
  or (kind<>'schedule' and calendar_scope is null and calendar_color is null)
 ),
 add constraint portal_calendar_color_check check (calendar_color is null or calendar_color ~ '^#[0-9a-fA-F]{6}$'),
 add constraint portal_calendar_status_check check (kind<>'schedule' or status in ('todo','doing','cancelled','done'));

update public.portal_teams set color=case id
 when 'design' then '#b36580' when 'media' then '#7464ae' when 'pr' then '#a46c35' end
 where id in ('design','media','pr');

create or replace function public.portal_can_view_calendar_scope(scope text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and (scope is distinct from 'leaders' or exists (
  select 1 from public.portal_members m where m.id=(select auth.uid())
   and m.job_title in ('chair','vice','team_lead','part_lead')
 ))
$$;

-- Related comments must follow the visibility of their parent record.
create or replace function public.portal_can_view_record(record uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_records r where r.id=record
   and (r.kind<>'schedule' or public.portal_can_view_calendar_scope(r.calendar_scope))
 )
$$;

alter policy portal_record_read on public.portal_records using (
 (select public.portal_is_member()) and
 (kind<>'schedule' or public.portal_can_view_calendar_scope(calendar_scope))
);
alter policy portal_record_delete on public.portal_records using (
 (select public.portal_is_member()) and
 (kind<>'schedule' or public.portal_can_view_calendar_scope(calendar_scope)) and
 (created_by=(select auth.uid()) or (select public.portal_can_delete_all()))
);
alter policy portal_record_insert on public.portal_records with check (
 (select public.portal_is_member()) and created_by=(select auth.uid())
 and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team()))
 and (kind<>'schedule' or ((select public.portal_can_manage_calendar()) and public.portal_can_view_calendar_scope(calendar_scope)))
);
alter policy portal_record_update on public.portal_records using (
 (select public.portal_is_member()) and (
  (kind='schedule' and (select public.portal_can_manage_calendar()) and public.portal_can_view_calendar_scope(calendar_scope)) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
) with check (
 (select public.portal_is_member()) and (
  (kind='schedule' and (select public.portal_can_manage_calendar()) and public.portal_can_view_calendar_scope(calendar_scope)) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
);
alter policy portal_comment_read on public.portal_comments using (public.portal_can_view_record(record_id));
alter policy portal_comment_insert on public.portal_comments with check (
 public.portal_can_view_record(record_id) and author_id=(select auth.uid())
);
alter policy portal_comment_delete on public.portal_comments using (
 public.portal_can_view_record(record_id) and
 ((select public.portal_is_admin()) or author_id=(select auth.uid()))
);
commit;

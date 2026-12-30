begin;

alter table public.portal_records drop constraint portal_calendar_scope_check;

-- Give existing meetings and room bookings their team's calendar.
update public.portal_records set calendar_scope=case
 when team_id in ('booth','operations','safety','program','partnership','stage','promotion','design','media','pr') then team_id
 else 'all' end
 where kind in ('meeting','room') and calendar_scope is null;

alter table public.portal_records add constraint portal_calendar_scope_check check (
 (kind in ('schedule','meeting','room') and calendar_scope is not null and calendar_scope in
  ('all','leaders','booth','operations','safety','program','partnership','stage','promotion','design','media','pr'))
 or (kind in ('task','request') and calendar_scope is null and calendar_color is null)
);

create or replace function public.portal_can_view_record(record uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_records r where r.id=record
   and public.portal_can_view_calendar_scope(r.calendar_scope)
 )
$$;

alter policy portal_record_read on public.portal_records using (
 (select public.portal_is_member()) and public.portal_can_view_calendar_scope(calendar_scope)
);
alter policy portal_record_delete on public.portal_records using (
 (select public.portal_is_member()) and public.portal_can_view_calendar_scope(calendar_scope) and
 (created_by=(select auth.uid()) or (select public.portal_can_delete_all()))
);
alter policy portal_record_insert on public.portal_records with check (
 (select public.portal_is_member()) and created_by=(select auth.uid())
 and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team()))
 and public.portal_can_view_calendar_scope(calendar_scope)
 and (kind<>'schedule' or (select public.portal_can_manage_calendar()))
);
alter policy portal_record_update on public.portal_records using (
 (select public.portal_is_member()) and public.portal_can_view_calendar_scope(calendar_scope) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
) with check (
 (select public.portal_is_member()) and public.portal_can_view_calendar_scope(calendar_scope) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and target_team_id=(select public.portal_my_team()))))
 )
);

-- Attendance and meeting polls inherit the calendar's visibility.
alter policy portal_rsvp_read on public.portal_rsvps using (public.portal_can_view_record(record_id));
alter policy portal_rsvp_delete on public.portal_rsvps using (
 public.portal_can_view_record(record_id) and member_id=(select auth.uid())
);
alter policy portal_rsvp_update on public.portal_rsvps using (
 public.portal_can_view_record(record_id) and member_id=(select auth.uid())
) with check (
 public.portal_can_view_record(record_id) and member_id=(select auth.uid()) and exists (
  select 1 from public.portal_records r where r.id=record_id and r.kind='meeting' and r.status<>'cancelled'
 )
);
alter policy portal_slots_read on public.portal_meeting_slots using (public.portal_can_view_record(record_id));
alter policy portal_votes_read on public.portal_slot_votes using (exists (
 select 1 from public.portal_meeting_slots s where s.id=slot_id and public.portal_can_view_record(s.record_id)
));
alter policy portal_votes_update on public.portal_slot_votes using (
 member_id=(select auth.uid()) and exists (
  select 1 from public.portal_meeting_slots s where s.id=slot_id and public.portal_can_view_record(s.record_id)
 )
);
commit;

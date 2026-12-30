begin;

-- Meetings and room reservations also appear on the calendar.
alter table public.portal_records drop constraint portal_calendar_scope_check,
 drop constraint portal_calendar_status_check;
update public.portal_records set status='doing'
 where kind in ('meeting','room') and status='review';
alter table public.portal_records
 add constraint portal_calendar_scope_check check (
  (kind='schedule' and calendar_scope is not null and calendar_scope in
   ('all','leaders','booth','operations','safety','program','partnership','stage','promotion','design','media','pr'))
  or (kind in ('meeting','room') and calendar_scope is null)
  or (kind in ('task','request') and calendar_scope is null and calendar_color is null)
 ),
 add constraint portal_calendar_status_check check (
  kind not in ('schedule','meeting','room') or status in ('todo','doing','cancelled','done')
 );
commit;

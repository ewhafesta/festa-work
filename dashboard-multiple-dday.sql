begin;
alter table public.portal_dashboard_dday drop constraint if exists portal_dashboard_dday_id_check;
alter table public.portal_dashboard_dday alter column id set default gen_random_uuid()::text;
grant delete on public.portal_dashboard_dday to authenticated;
commit;

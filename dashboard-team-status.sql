begin;
create table if not exists public.portal_dashboard_dday (
 id text primary key check (id='main'),
 title text not null check (char_length(title) between 1 and 80),
 target_date date not null,
 updated_at timestamptz not null default now()
);
create table if not exists public.portal_dashboard_team_status (
 team_id text primary key references public.portal_teams(id),
 message text not null check (char_length(message)<=160),
 updated_at timestamptz not null default now()
);
create or replace function public.portal_dashboard_can_edit_dday()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_members m where m.id=(select auth.uid()) and m.job_title='chair'
 );
$$;
create or replace function public.portal_dashboard_can_edit_status(p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_members m where m.id=(select auth.uid())
  and m.job_title in ('team_lead','deputy_lead','part_lead') and m.team_id=p_team
 );
$$;
revoke all on function public.portal_dashboard_can_edit_dday(),public.portal_dashboard_can_edit_status(text) from public,anon;
grant execute on function public.portal_dashboard_can_edit_dday(),public.portal_dashboard_can_edit_status(text) to authenticated;
alter table public.portal_dashboard_dday enable row level security;
alter table public.portal_dashboard_team_status enable row level security;
drop policy if exists dashboard_dday_read on public.portal_dashboard_dday;
drop policy if exists dashboard_dday_write on public.portal_dashboard_dday;
create policy dashboard_dday_read on public.portal_dashboard_dday for select to authenticated using ((select public.portal_is_member()));
create policy dashboard_dday_write on public.portal_dashboard_dday for all to authenticated
 using ((select public.portal_dashboard_can_edit_dday())) with check ((select public.portal_dashboard_can_edit_dday()));
drop policy if exists dashboard_status_read on public.portal_dashboard_team_status;
drop policy if exists dashboard_status_write on public.portal_dashboard_team_status;
create policy dashboard_status_read on public.portal_dashboard_team_status for select to authenticated using ((select public.portal_is_member()));
create policy dashboard_status_write on public.portal_dashboard_team_status for all to authenticated
 using (public.portal_dashboard_can_edit_status(team_id)) with check (public.portal_dashboard_can_edit_status(team_id));
revoke all on public.portal_dashboard_dday,public.portal_dashboard_team_status from anon;
grant select,insert,update on public.portal_dashboard_dday,public.portal_dashboard_team_status to authenticated;
commit;

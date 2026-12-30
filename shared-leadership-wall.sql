begin;
-- New shared messages have a separate visibility flag. Existing messages remain private.
alter table public.portal_team_wall add column if not exists shared_leadership boolean not null default false;
drop policy if exists team_wall_read on public.portal_team_wall;
create policy team_wall_read on public.portal_team_wall for select to authenticated using (
 (select public.portal_is_member()) and (
  (shared_leadership and exists(select 1 from public.portal_members m where m.id=(select auth.uid()) and m.job_title in ('chair','vice')))
  or (not shared_leadership and public.portal_space_can_read(team_id))
 )
);
drop policy if exists team_wall_insert on public.portal_team_wall;
create policy team_wall_insert on public.portal_team_wall for insert to authenticated
 with check (author_id=(select auth.uid()) and (select public.portal_is_member())
 and exists(select 1 from public.portal_members m where m.id=(select auth.uid())
  and ((not portal_team_wall.shared_leadership and m.team_id=portal_team_wall.team_id)
   or (portal_team_wall.shared_leadership and portal_team_wall.team_id='chair' and m.job_title in ('chair','vice')))));
commit;

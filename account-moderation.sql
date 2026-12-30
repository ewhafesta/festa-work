begin;
alter table public.portal_members
 add column if not exists suspended_until timestamptz,
 add column if not exists removed_at timestamptz;

create or replace function public.portal_is_member()
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.portal_members m
 where m.id=(select auth.uid()) and m.active and m.removed_at is null
 and (m.suspended_until is null or m.suspended_until<=now()))
$$;
create or replace function public.portal_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.portal_members m
 where m.id=(select auth.uid()) and m.active and m.role='admin' and m.removed_at is null
 and (m.suspended_until is null or m.suspended_until<=now()))
$$;
create or replace function public.portal_my_team()
returns text language sql stable security definer set search_path = '' as $$
 select m.team_id from public.portal_members m where m.id=(select auth.uid()) and m.active
 and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())
$$;
commit;

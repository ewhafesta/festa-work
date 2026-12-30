begin;

create or replace function public.portal_attendance_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype;
begin
 select * into s from public.portal_attendance_sessions where id=p_id for update;
 if not found or public.portal_attendance_can_manage(s.scope,s.team_id) is not true then
  raise exception '회의 삭제 권한이 없어요.' using errcode='42501';
 end if;
 delete from public.portal_attendance_sessions where id=p_id;
 return true;
end $$;
revoke all on function public.portal_attendance_delete(uuid) from public,anon;
grant execute on function public.portal_attendance_delete(uuid) to authenticated;

create table if not exists public.portal_profile_photos (
 member_id uuid primary key references public.portal_members(id) on delete cascade,
 avatar_data text check (avatar_data is null or
  (length(avatar_data)<=150000 and avatar_data ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$')),
 updated_at timestamptz not null default now()
);
alter table public.portal_profile_photos enable row level security;
drop policy if exists profile_photos_read on public.portal_profile_photos;
drop policy if exists profile_photos_insert on public.portal_profile_photos;
drop policy if exists profile_photos_update on public.portal_profile_photos;
create policy profile_photos_read on public.portal_profile_photos for select to authenticated
 using ((select public.portal_is_member()));
create policy profile_photos_insert on public.portal_profile_photos for insert to authenticated
 with check ((select public.portal_is_member()) and member_id=(select auth.uid()));
create policy profile_photos_update on public.portal_profile_photos for update to authenticated
 using ((select public.portal_is_member()) and member_id=(select auth.uid()))
 with check ((select public.portal_is_member()) and member_id=(select auth.uid()));
revoke all on public.portal_profile_photos from public,anon,authenticated;
grant select,insert,update on public.portal_profile_photos to authenticated;
commit;

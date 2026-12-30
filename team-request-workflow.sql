begin;
alter table public.portal_records
 add column if not exists resource_links text[] not null default '{}',
 add column if not exists result_links text[] not null default '{}';
alter table public.portal_notifications drop constraint if exists portal_notifications_event_type_check;
alter table public.portal_notifications add constraint portal_notifications_event_type_check
 check(event_type in ('tag','review','approved','team_request','assignment','accepted'));

create or replace function public.portal_request_team_member(member_team text, target text)
returns boolean language sql stable security definer set search_path='' as $$
 select member_team=target or exists(select 1 from public.portal_teams t where t.id=member_team and t.parent_id=target)
$$;
revoke all on function public.portal_request_team_member(text,text) from public;
grant execute on function public.portal_request_team_member(text,text) to authenticated,service_role;

-- Allow the receiving unit to update its response, including promotion subparts.
alter policy portal_record_update on public.portal_records using (
 (select public.portal_is_member()) and public.portal_can_view_calendar_scope(calendar_scope) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and public.portal_request_team_member((select public.portal_my_team()),target_team_id))))
 )
) with check (
 (select public.portal_is_member()) and public.portal_can_view_calendar_scope(calendar_scope) and (
  (kind='schedule' and (select public.portal_can_manage_calendar())) or
  (kind<>'schedule' and ((select public.portal_is_admin()) or team_id=(select public.portal_my_team())
   or (kind='request' and public.portal_request_team_member((select public.portal_my_team()),target_team_id))))
 )
);

-- Assignment changes must go through the locking RPC below.
create or replace function public.portal_request_write_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.kind<>'request' then return new; end if;
 if tg_op='INSERT' then
  if new.target_team_id is null or public.portal_request_team_member(new.team_id,new.target_team_id) then
   raise exception '다른 요청받을 팀을 선택해 주세요'; end if;
  if new.assignee_id is not null and current_user='authenticated' then raise exception '등록 후 담당자를 배정해 주세요'; end if;
 elsif current_user='authenticated' then
  if old.kind<>'request' or new.assignee_id is distinct from old.assignee_id then
   raise exception '담당 수락 또는 배정 기능을 사용해 주세요'; end if;
  if not public.portal_is_admin() and old.team_id is distinct from public.portal_my_team() then
   if not public.portal_request_team_member(public.portal_my_team(),old.target_team_id) or
    (to_jsonb(new)-array['status','result_url','result_links','updated_at']) is distinct from
    (to_jsonb(old)-array['status','result_url','result_links','updated_at']) then
    raise exception '요청받은 팀은 결과와 상태만 수정할 수 있어요'; end if;
  end if;
 end if;
 return new;
end $$;
drop trigger if exists portal_request_write_guard on public.portal_records;
create trigger portal_request_write_guard before insert or update on public.portal_records
 for each row execute function public.portal_request_write_guard();

create or replace function public.portal_notify_team_request()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid();
begin
 if new.kind<>'request' or new.target_team_id is null then return new; end if;
 if tg_op='INSERT' or (tg_op='UPDATE' and old.target_team_id is distinct from new.target_team_id) then
  insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
   select m.id,actor,new.id,'team_request' from public.portal_members m
   where public.portal_request_team_member(m.team_id,new.target_team_id)
    and m.active and m.removed_at is null
    and (m.suspended_until is null or m.suspended_until<=now())
    and m.id is distinct from actor;
 end if;
 return new;
end $$;
revoke all on function public.portal_notify_team_request() from public;
drop trigger if exists portal_notify_team_request on public.portal_records;
create trigger portal_notify_team_request after insert or update of target_team_id on public.portal_records
 for each row execute function public.portal_notify_team_request();

create or replace function public.portal_assign_request(p_id uuid,p_member uuid,p_action text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.portal_records%rowtype; m public.portal_members%rowtype; chosen public.portal_members%rowtype;
 actor uuid := auth.uid(); leader boolean;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요'; end if;
 select * into m from public.portal_members where id=actor;
 select * into r from public.portal_records where id=p_id for update;
 if not found or r.kind<>'request' or r.target_team_id is null then raise exception '협업 요청을 찾을 수 없어요'; end if;
 if not public.portal_request_team_member(m.team_id,r.target_team_id) and m.job_title not in ('chair','vice') then
  raise exception '요청받은 팀만 담당자를 정할 수 있어요';
 end if;
 if r.status in ('done','cancelled') then raise exception '종료된 요청이에요'; end if;
 leader := m.job_title in ('chair','vice','team_lead','deputy_lead','part_lead');
 if p_action='accept' then
  if not public.portal_request_team_member(m.team_id,r.target_team_id) then raise exception '요청받은 팀만 수락할 수 있어요'; end if;
  if r.assignee_id is not null and r.assignee_id<>actor then raise exception '이미 담당자가 있어요'; end if;
  p_member := actor;
 elsif p_action='assign' then
  if not leader then raise exception '팀장 또는 부팀장만 배정할 수 있어요'; end if;
 else raise exception '알 수 없는 담당 작업이에요'; end if;
 if p_member is not null then
  select * into chosen from public.portal_members where id=p_member and active and removed_at is null
   and (suspended_until is null or suspended_until<=now());
  if not found or not public.portal_request_team_member(chosen.team_id,r.target_team_id) then
   raise exception '요청받은 팀의 활성 위원을 선택해 주세요';
  end if;
 end if;
 if r.assignee_id is not distinct from p_member then return true; end if;
 update public.portal_records set assignee_id=p_member,
  status=case when p_member is not null and status='todo' then 'doing' else status end where id=p_id;
 if p_member is not null and p_member<>actor then
  insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type) values(p_member,actor,p_id,'assignment');
 end if;
 if p_action='accept' and r.created_by<>actor then
  insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type) values(r.created_by,actor,p_id,'accepted');
 end if;
 return true;
end $$;
revoke all on function public.portal_assign_request(uuid,uuid,text) from public,anon;
grant execute on function public.portal_assign_request(uuid,uuid,text) to authenticated;
commit;

begin;
alter table public.portal_festival_info add column if not exists festival_type text not null default 'other';
alter table public.portal_festival_info drop constraint if exists festival_info_type_check;
alter table public.portal_festival_info add constraint festival_info_type_check check (festival_type in ('gaehwa','daedong','janhyang','other'));
create or replace function public.portal_festival_validate_event_links()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.manual_id is not null and not exists(select 1 from public.portal_festival_info p where p.id=new.manual_id and p.festival_type=new.festival_type and p.category='manual') then
  raise exception '같은 축제의 매뉴얼을 선택해 주세요.'; end if;
 if new.rain_id is not null and not exists(select 1 from public.portal_festival_info p where p.id=new.rain_id and p.festival_type=new.festival_type and p.category='rain') then
  raise exception '같은 축제의 우천 대응을 선택해 주세요.'; end if;
 if tg_op='UPDATE' and new.festival_type is distinct from old.festival_type and exists(
  select 1 from public.portal_festival_info p where (p.manual_id=old.id or p.rain_id=old.id) and p.festival_type<>new.festival_type
 ) then raise exception '연결된 프로그램에서 먼저 연결을 해제해 주세요.'; end if;
 return new;
end
$$;
drop trigger if exists festival_validate_event_links on public.portal_festival_info;
create trigger festival_validate_event_links before insert or update on public.portal_festival_info
 for each row execute function public.portal_festival_validate_event_links();
create index if not exists festival_info_type_category_idx on public.portal_festival_info(festival_type,category);

create or replace function public.portal_festival_can_manage_team(p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_members m where m.id=(select auth.uid()) and (
   m.job_title in ('chair','vice') or
   (m.job_title in ('team_lead','deputy_lead','part_lead') and
    (m.team_id=p_team or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=p_team)))
  )
 )
$$;
revoke all on function public.portal_festival_can_manage_team(text) from public,anon;
grant execute on function public.portal_festival_can_manage_team(text) to authenticated;
create table if not exists public.portal_festival_staff_slots (
 id uuid primary key default gen_random_uuid(),
 program_id uuid not null references public.portal_festival_info(id) on delete restrict,
 team_id text not null references public.portal_teams(id),
 site_id uuid not null references public.portal_festival_sites(id) on delete restrict,
 role_name text not null default '' check (char_length(role_name)<=100),
 starts_at timestamptz not null,
 ends_at timestamptz not null check (ends_at>starts_at and ends_at<=starts_at+interval '24 hours'),
 needed integer not null default 1 check (needed between 1 and 100),
 created_by uuid references public.portal_members(id) on delete set null,
 created_at timestamptz not null default now()
);
create index if not exists festival_slots_program_time_idx on public.portal_festival_staff_slots(program_id,starts_at);
alter table public.portal_festival_staff_slots enable row level security;
drop policy if exists festival_slots_read on public.portal_festival_staff_slots;
drop policy if exists festival_slots_write on public.portal_festival_staff_slots;
create policy festival_slots_read on public.portal_festival_staff_slots for select to authenticated using ((select public.portal_is_member()));
create policy festival_slots_write on public.portal_festival_staff_slots for all to authenticated
 using (public.portal_festival_can_manage_team(team_id)) with check (public.portal_festival_can_manage_team(team_id));
revoke all on public.portal_festival_staff_slots from anon;
grant select,insert,update,delete on public.portal_festival_staff_slots to authenticated;

alter table public.portal_festival_shifts
 add column if not exists slot_id uuid references public.portal_festival_staff_slots(id) on delete restrict,
 add column if not exists arrival_status text not null default 'pending',
 add column if not exists departure_status text not null default 'pending',
 add column if not exists attendance_reason text not null default '';
alter table public.portal_festival_shifts drop constraint if exists festival_arrival_status_check;
alter table public.portal_festival_shifts add constraint festival_arrival_status_check check (arrival_status in ('pending','on_time','late','excused_absent','unexcused_absent'));
alter table public.portal_festival_shifts drop constraint if exists festival_departure_status_check;
alter table public.portal_festival_shifts add constraint festival_departure_status_check check (departure_status in ('pending','on_time','early_leave','early_finish'));
create unique index if not exists festival_slot_member_unique on public.portal_festival_shifts(slot_id,member_id) where slot_id is not null and member_id is not null;
drop policy if exists festival_shifts_insert on public.portal_festival_shifts;
drop policy if exists festival_shifts_update on public.portal_festival_shifts;
drop policy if exists festival_shifts_delete on public.portal_festival_shifts;
create policy festival_shifts_insert on public.portal_festival_shifts for insert to authenticated with check (public.portal_festival_can_manage_team(team_id));
create policy festival_shifts_update on public.portal_festival_shifts for update to authenticated using (public.portal_festival_can_manage_team(team_id)) with check (public.portal_festival_can_manage_team(team_id));
create policy festival_shifts_delete on public.portal_festival_shifts for delete to authenticated using (public.portal_festival_can_manage_team(team_id));

create or replace function public.portal_festival_validate_slot()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.portal_festival_info p where p.id=new.program_id and p.category='program') then
  raise exception '진행 프로그램을 선택해 주세요.';
 end if;
 if tg_op='UPDATE' and exists(select 1 from public.portal_festival_shifts s where s.slot_id=old.id) and
   (new.program_id,new.team_id,new.site_id,new.starts_at,new.ends_at) is distinct from
   (old.program_id,old.team_id,old.site_id,old.starts_at,old.ends_at) then
  raise exception '배정된 위원을 먼저 해제한 뒤 시간·팀·장소를 수정해 주세요.';
 end if;
 return new;
end
$$;
drop trigger if exists festival_validate_slot on public.portal_festival_staff_slots;
create trigger festival_validate_slot before insert or update on public.portal_festival_staff_slots for each row execute function public.portal_festival_validate_slot();

create or replace function public.portal_festival_validate_shift_slot()
returns trigger language plpgsql security definer set search_path='' as $$
declare slot public.portal_festival_staff_slots%rowtype;
begin
 if new.slot_id is not null then
  select * into slot from public.portal_festival_staff_slots where id=new.slot_id;
  if not found then raise exception '배치 시간을 찾을 수 없어요.'; end if;
  if (new.team_id,new.site_id,new.starts_at,new.ends_at) is distinct from (slot.team_id,slot.site_id,slot.starts_at,slot.ends_at) then
   raise exception '프로그램 배치 시간과 위원 근무가 일치해야 해요.';
  end if;
 end if;
 if new.member_id is not null then
  perform pg_advisory_xact_lock(hashtext(new.member_id::text));
  if exists(select 1 from public.portal_festival_shifts s where s.member_id=new.member_id and s.id<>new.id
    and s.starts_at<new.ends_at and s.ends_at>new.starts_at) then
   raise exception '이 위원은 같은 시간에 이미 배정되어 있어요.';
  end if;
 end if;
 return new;
end
$$;
drop trigger if exists festival_validate_shift_slot on public.portal_festival_shifts;
create trigger festival_validate_shift_slot before insert or update of slot_id,member_id,team_id,site_id,starts_at,ends_at on public.portal_festival_shifts
 for each row execute function public.portal_festival_validate_shift_slot();

create or replace function public.portal_festival_status_from_times()
returns trigger language plpgsql set search_path='' as $$
begin
 if coalesce(current_setting('efwork.manual_attendance',true),'')='on' then return new; end if;
 if new.checked_in_at is distinct from old.checked_in_at then
  if old.arrival_status in ('excused_absent','unexcused_absent') then raise exception '결근 상태를 관리자에게 확인해 주세요.'; end if;
  new.arrival_status:=case when new.checked_in_at is null then 'pending' when new.checked_in_at>new.starts_at then 'late' else 'on_time' end;
 end if;
 if new.checked_out_at is distinct from old.checked_out_at then
  new.departure_status:=case when new.checked_out_at is null then 'pending' when new.checked_out_at<new.ends_at then 'early_leave' else 'on_time' end;
 end if;
 return new;
end
$$;
drop trigger if exists festival_status_from_times on public.portal_festival_shifts;
create trigger festival_status_from_times before update on public.portal_festival_shifts for each row execute function public.portal_festival_status_from_times();
update public.portal_festival_shifts set
 arrival_status=case when checked_in_at is null then 'pending' when checked_in_at>starts_at then 'late' else 'on_time' end,
 departure_status=case when checked_out_at is null then 'pending' when checked_out_at<ends_at then 'early_leave' else 'on_time' end
 where checked_in_at is not null or checked_out_at is not null;

create table if not exists public.portal_festival_attendance_edits (
 id uuid primary key default gen_random_uuid(),
 shift_id uuid not null references public.portal_festival_shifts(id) on delete cascade,
 actor_id uuid references public.portal_members(id) on delete set null,
 before_state jsonb not null, after_state jsonb not null,
 reason text not null, created_at timestamptz not null default now()
);
alter table public.portal_festival_attendance_edits enable row level security;
revoke all on public.portal_festival_attendance_edits from public,anon,authenticated;
create or replace function public.portal_festival_edit_attendance(
 p_shift uuid,p_arrival text,p_departure text,p_in timestamptz,p_out timestamptz,p_reason text
) returns void language plpgsql security definer set search_path='' as $$
declare r public.portal_festival_shifts%rowtype; after_row public.portal_festival_shifts%rowtype;
begin
 select * into r from public.portal_festival_shifts where id=p_shift for update;
 if not found then raise exception '근무를 찾을 수 없어요.'; end if;
 if not public.portal_festival_can_manage_team(r.team_id) then raise exception '출퇴근 수정 권한이 없어요.' using errcode='42501'; end if;
 if p_arrival is null or p_arrival not in ('pending','on_time','late','excused_absent','unexcused_absent')
  or p_departure is null or p_departure not in ('pending','on_time','early_leave','early_finish') then raise exception '상태를 확인해 주세요.'; end if;
 if char_length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception '수정 사유를 입력해 주세요.'; end if;
 if p_arrival in ('excused_absent','unexcused_absent','pending') and (p_in is not null or p_out is not null or p_departure<>'pending') then raise exception '미출근 상태에는 출퇴근 시간을 넣을 수 없어요.'; end if;
 if p_arrival in ('on_time','late') and p_in is null then raise exception '출근 시간을 입력해 주세요.'; end if;
 if (p_out is null and p_departure<>'pending') or (p_out is not null and (p_in is null or p_out<p_in or p_departure='pending')) then
  raise exception '퇴근 시간과 상태를 확인해 주세요.';
 end if;
 perform set_config('efwork.onsite_check','on',true);
 perform set_config('efwork.manual_attendance','on',true);
 update public.portal_festival_shifts set arrival_status=p_arrival,departure_status=p_departure,checked_in_at=p_in,checked_out_at=p_out
 where id=p_shift returning * into after_row;
 insert into public.portal_festival_attendance_edits(shift_id,actor_id,before_state,after_state,reason)
 values(p_shift,auth.uid(),to_jsonb(r),to_jsonb(after_row),btrim(p_reason));
end
$$;
revoke all on function public.portal_festival_edit_attendance(uuid,text,text,timestamptz,timestamptz,text) from public,anon;
grant execute on function public.portal_festival_edit_attendance(uuid,text,text,timestamptz,timestamptz,text) to authenticated;
create or replace function public.portal_festival_attendance_history(p_shift uuid)
returns setof public.portal_festival_attendance_edits language plpgsql stable security definer set search_path='' as $$
declare t text;
begin
 select team_id into t from public.portal_festival_shifts where id=p_shift;
 if t is null or not public.portal_festival_can_manage_team(t) then raise exception '조회 권한이 없어요.' using errcode='42501'; end if;
 return query select * from public.portal_festival_attendance_edits where shift_id=p_shift order by created_at desc;
end
$$;
revoke all on function public.portal_festival_attendance_history(uuid) from public,anon;
grant execute on function public.portal_festival_attendance_history(uuid) to authenticated;

create or replace function public.portal_festival_assign_slot(p_slot uuid,p_members uuid[])
returns void language plpgsql security definer set search_path='' as $$
declare slot public.portal_festival_staff_slots%rowtype; m uuid; person public.portal_members%rowtype; loc text;
begin
 select * into slot from public.portal_festival_staff_slots where id=p_slot for update;
 if not found or not public.portal_festival_can_manage_team(slot.team_id) then raise exception '배정 권한이 없어요.' using errcode='42501'; end if;
 if exists(select 1 from public.portal_festival_shifts s where s.slot_id=p_slot and (s.checked_in_at is not null or s.arrival_status<>'pending') and
   not (s.member_id=any(coalesce(p_members,array[]::uuid[])))) then raise exception '출근한 위원은 배정에서 해제할 수 없어요.'; end if;
 delete from public.portal_festival_shifts s where s.slot_id=p_slot and s.checked_in_at is null and s.arrival_status='pending'
  and (s.member_id is null or not (s.member_id=any(coalesce(p_members,array[]::uuid[]))));
 select name into loc from public.portal_festival_sites where id=slot.site_id;
 foreach m in array coalesce(p_members,array[]::uuid[]) loop
  select * into person from public.portal_members where id=m and active and removed_at is null;
  if not found or not (person.team_id=slot.team_id or exists(select 1 from public.portal_teams t where t.id=person.team_id and t.parent_id=slot.team_id)) then
   raise exception '배치 팀에 속한 활성 위원을 선택해 주세요.';
  end if;
  if not exists(select 1 from public.portal_festival_shifts where slot_id=p_slot and member_id=m) then
   insert into public.portal_festival_shifts(slot_id,member_id,staff_name,team_id,site_id,position,location,starts_at,ends_at,updated_by)
   values(p_slot,m,person.name,slot.team_id,slot.site_id,slot.role_name,coalesce(loc,''),slot.starts_at,slot.ends_at,auth.uid());
  end if;
 end loop;
end
$$;
revoke all on function public.portal_festival_assign_slot(uuid,uuid[]) from public,anon;
grant execute on function public.portal_festival_assign_slot(uuid,uuid[]) to authenticated;

create or replace function public.portal_festival_guard_status_fields()
returns trigger language plpgsql set search_path='' as $$
begin
 if (new.arrival_status,new.departure_status,new.attendance_reason) is distinct from
    (old.arrival_status,old.departure_status,old.attendance_reason)
  and coalesce(current_setting('efwork.manual_attendance',true),'')<>'on'
  and (new.checked_in_at,new.checked_out_at) is not distinct from (old.checked_in_at,old.checked_out_at) then
  raise exception '출퇴근 수정 화면을 이용해 주세요.';
 end if;
 return new;
end
$$;
drop trigger if exists festival_guard_status_fields on public.portal_festival_shifts;
create trigger festival_guard_status_fields before update on public.portal_festival_shifts
 for each row execute function public.portal_festival_guard_status_fields();
create or replace function public.portal_festival_check_shift(p_shift uuid,p_action text,p_code text,p_lat double precision,p_lon double precision,p_accuracy double precision)
returns void language plpgsql security definer set search_path='' as $$
declare r public.portal_festival_shifts%rowtype; actor uuid := auth.uid();
begin
 if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
 select * into r from public.portal_festival_shifts where id=p_shift for update;
 if not found then raise exception '근무 배치를 찾을 수 없어요.'; end if;
 if r.member_id is distinct from actor and not public.portal_festival_can_manage_team(r.team_id) then
  raise exception '본인 근무만 기록할 수 있어요.' using errcode='42501';
 end if;
 if r.site_id is null or not public.portal_festival_near_site(r.site_id,p_lat,p_lon,p_accuracy) then
  raise exception '등록된 근무 장소 근처에서 위치 권한을 확인해 주세요.';
 end if;
 if not exists(select 1 from public.portal_festival_site_codes c where c.site_id=r.site_id and c.expires_at>now() and c.code=upper(btrim(coalesce(p_code,'')))) then
  raise exception '현장 코드가 틀렸거나 만료됐어요. 현장 관리자에게 새 코드를 받아 주세요.';
 end if;
 if p_action='in' then
  if r.checked_in_at is not null then raise exception '이미 출근을 기록했어요.'; end if;
  perform set_config('efwork.onsite_check','on',true);
  update public.portal_festival_shifts set checked_in_at=now(),checkin_recorded_by=actor where id=p_shift;
 elsif p_action='out' then
  if r.checked_in_at is null or r.checked_out_at is not null then raise exception '출근 기록과 퇴근 여부를 확인해 주세요.'; end if;
  perform set_config('efwork.onsite_check','on',true);
  update public.portal_festival_shifts set checked_out_at=now(),checkout_recorded_by=actor where id=p_shift;
 else raise exception '출근 또는 퇴근을 선택해 주세요.';
 end if;
end
$$;
commit;


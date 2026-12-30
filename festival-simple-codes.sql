-- EFWork: program/day codes and on-site editing without location collection.
begin;
alter table public.portal_festival_staff_slots alter column site_id drop not null;

create table if not exists public.portal_festival_day_codes (
 program_id uuid not null references public.portal_festival_info(id) on delete cascade,
 work_date date not null,
 code text not null check (code ~ '^[A-Z0-9]{4}$' and code ~ '[A-Z]' and code ~ '[0-9]'),
 changed_by uuid references public.portal_members(id) on delete set null,
 changed_at timestamptz not null default now(),
 primary key(program_id,work_date), unique(work_date,code)
);
create table if not exists public.portal_festival_code_attempts (
 member_id uuid primary key references public.portal_members(id) on delete cascade,
 window_start timestamptz not null default now(), failures integer not null default 0
);
alter table public.portal_festival_day_codes enable row level security;
alter table public.portal_festival_code_attempts enable row level security;
revoke all on public.portal_festival_day_codes,public.portal_festival_code_attempts from public,anon,authenticated;

create or replace function public.portal_festival_can_manage_code(p_program uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
  select 1 from public.portal_members m where m.id=(select auth.uid()) and
   (m.job_title in ('chair','vice') or
    (m.job_title in ('team_lead','deputy_lead') and exists(
     select 1 from public.portal_festival_staff_slots s where s.program_id=p_program and public.portal_festival_can_manage_team(s.team_id)
    )))
 )
$$;
revoke all on function public.portal_festival_can_manage_code(uuid) from public,anon;
grant execute on function public.portal_festival_can_manage_code(uuid) to authenticated;

create or replace function public.portal_festival_day_code(p_program uuid,p_day date,p_rotate boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c text; a constant text:='ABCDEFGHJKLMNPQRSTUVWXYZ'; n constant text:='23456789'; chars text; i integer;
begin
 if not public.portal_festival_can_manage_code(p_program) or not exists(select 1 from public.portal_festival_info where id=p_program and category='program') then
  raise exception '코드 관리 권한이 없어요.' using errcode='42501';
 end if;
 if p_day is null then raise exception '날짜를 선택해 주세요.'; end if;
 perform pg_advisory_xact_lock(hashtext(p_program::text||p_day::text));
 select code into c from public.portal_festival_day_codes where program_id=p_program and work_date=p_day;
 if c is not null and not coalesce(p_rotate,false) then return jsonb_build_object('code',c); end if;
 for i in 1..100 loop
  chars:=substr(a,1+floor(random()*length(a))::int,1)||substr(n,1+floor(random()*length(n))::int,1)||
   substr(a||n,1+floor(random()*length(a||n))::int,1)||substr(a||n,1+floor(random()*length(a||n))::int,1);
  -- Shuffle the letter and digit positions as well.
  select string_agg(ch,'' order by random()) into chars from regexp_split_to_table(chars,'') as t(ch) where ch<>'';
  if chars is null or chars=c then continue; end if;
  begin
   insert into public.portal_festival_day_codes(program_id,work_date,code,changed_by,changed_at)
    values(p_program,p_day,chars,auth.uid(),now())
    on conflict(program_id,work_date) do update set code=excluded.code,changed_by=excluded.changed_by,changed_at=excluded.changed_at;
   return jsonb_build_object('code',chars);
  exception when unique_violation then null;
  end;
 end loop;
 raise exception '코드 발급에 실패했어요. 다시 시도해 주세요.';
end
$$;
revoke all on function public.portal_festival_day_code(uuid,date,boolean) from public,anon;
grant execute on function public.portal_festival_day_code(uuid,date,boolean) to authenticated;

-- Return failed attempts as data so the rate limit is committed.
create or replace function public.portal_festival_check_code(p_shift uuid,p_action text,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.portal_festival_shifts%rowtype; s public.portal_festival_staff_slots%rowtype;
 a public.portal_festival_code_attempts%rowtype; expected text; d date; actor uuid:=auth.uid();
begin
 if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
 select * into r from public.portal_festival_shifts where id=p_shift for update;
 if not found or r.member_id is distinct from actor or r.slot_id is null then
  raise exception '본인의 프로그램 배치에서만 기록할 수 있어요.' using errcode='42501'; end if;
 select * into s from public.portal_festival_staff_slots where id=r.slot_id;
 if not found then raise exception '프로그램 배치를 찾을 수 없어요.'; end if;
 d:=(r.starts_at at time zone 'Asia/Seoul')::date;
 if (now() at time zone 'Asia/Seoul')::date not between d and (r.ends_at at time zone 'Asia/Seoul')::date then
  raise exception '배정된 근무 날짜에 기록해 주세요.'; end if;
 if p_action not in ('in','out') or p_action is null then raise exception '출근 또는 퇴근을 선택해 주세요.'; end if;
 if p_action='in' and r.checked_in_at is not null then raise exception '이미 출근했어요.'; end if;
 if p_action='out' and (r.checked_in_at is null or r.checked_out_at is not null) then raise exception '출근과 퇴근 기록을 확인해 주세요.'; end if;
 insert into public.portal_festival_code_attempts(member_id) values(actor) on conflict do nothing;
 select * into a from public.portal_festival_code_attempts where member_id=actor for update;
 if a.window_start<now()-interval '5 minutes' then
  update public.portal_festival_code_attempts set window_start=now(),failures=0 where member_id=actor;
  a.failures:=0;
 end if;
 if a.failures>=5 then return jsonb_build_object('ok',false,'error','5분 뒤 다시 시도해 주세요.'); end if;
 select code into expected from public.portal_festival_day_codes where program_id=s.program_id and work_date=(now() at time zone 'Asia/Seoul')::date;
 if expected is null or expected<>upper(btrim(coalesce(p_code,''))) then
  update public.portal_festival_code_attempts set failures=failures+1 where member_id=actor;
  return jsonb_build_object('ok',false,'error','당일 프로그램 코드를 확인해 주세요.');
 end if;
 if r.arrival_status in ('excused_absent','unexcused_absent') then raise exception '결근 상태는 관리자에게 확인해 주세요.'; end if;
 perform set_config('efwork.onsite_check','on',true);
 if p_action='in' then
  update public.portal_festival_shifts set checked_in_at=now(),checkin_recorded_by=actor where id=p_shift;
 else
  update public.portal_festival_shifts set checked_out_at=now(),checkout_recorded_by=actor where id=p_shift;
 end if;
 delete from public.portal_festival_code_attempts where member_id=actor;
 return jsonb_build_object('ok',true);
end
$$;
revoke all on function public.portal_festival_check_code(uuid,text,text) from public,anon;
grant execute on function public.portal_festival_check_code(uuid,text,text) to authenticated;
-- Disable the previous location-based entry points.
revoke all on function public.portal_festival_check_shift(uuid,text,text,double precision,double precision,double precision) from public,anon,authenticated;
revoke all on function public.portal_festival_issue_code(uuid,double precision,double precision,double precision) from public,anon,authenticated;

create or replace function public.portal_festival_validate_slot()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.portal_festival_info p where p.id=new.program_id and p.category='program') then
  raise exception '진행 프로그램을 선택해 주세요.'; end if;
 if tg_op='UPDATE' and exists(select 1 from public.portal_festival_shifts s where s.slot_id=old.id) and
   (new.program_id,new.team_id,new.site_id,new.starts_at,new.ends_at) is distinct from
   (old.program_id,old.team_id,old.site_id,old.starts_at,old.ends_at) and
   coalesce(current_setting('efwork.edit_slot',true),'')<>'on' then
  raise exception '배치 수정 화면을 이용해 주세요.'; end if;
 return new;
end
$$;
create or replace function public.portal_festival_edit_slot(
 p_slot uuid,p_program uuid,p_team text,p_start timestamptz,p_end timestamptz,p_needed integer,p_role text
) returns void language plpgsql security definer set search_path='' as $$
declare s public.portal_festival_staff_slots%rowtype;
begin
 select * into s from public.portal_festival_staff_slots where id=p_slot for update;
 if not found or not public.portal_festival_can_manage_team(s.team_id) or not public.portal_festival_can_manage_team(p_team) then
  raise exception '배치 수정 권한이 없어요.' using errcode='42501'; end if;
 if exists(select 1 from public.portal_festival_shifts x where x.slot_id=p_slot and
  (x.checked_in_at is not null or x.arrival_status<>'pending') ) and
  (s.program_id,s.team_id,s.starts_at,s.ends_at) is distinct from (p_program,p_team,p_start,p_end) then
  raise exception '출퇴근 기록이 있는 배치의 시간·팀·프로그램은 변경할 수 없어요.'; end if;
 if exists(select 1 from public.portal_festival_shifts x where x.slot_id=p_slot and x.member_id is not null
  and not exists(select 1 from public.portal_members m where m.id=x.member_id and
   (m.team_id=p_team or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=p_team)))) then
  raise exception '새 팀에 속하지 않는 위원은 먼저 배정 해제해 주세요.'; end if;
 perform set_config('efwork.edit_slot','on',true);
 update public.portal_festival_staff_slots set program_id=p_program,team_id=p_team,starts_at=p_start,ends_at=p_end,needed=p_needed,role_name=coalesce(p_role,'') where id=p_slot;
 update public.portal_festival_shifts set team_id=p_team,starts_at=p_start,ends_at=p_end,position=coalesce(p_role,'') where slot_id=p_slot;
end
$$;
revoke all on function public.portal_festival_edit_slot(uuid,uuid,text,timestamptz,timestamptz,integer,text) from public,anon;
grant execute on function public.portal_festival_edit_slot(uuid,uuid,text,timestamptz,timestamptz,integer,text) to authenticated;
create or replace function public.portal_festival_save_slot(
 p_slot uuid,p_program uuid,p_team text,p_start timestamptz,p_end timestamptz,p_needed integer,p_role text,p_members uuid[]
) returns uuid language plpgsql security definer set search_path='' as $$
declare k uuid;
begin
 if not public.portal_festival_can_manage_team(p_team) then raise exception '배치 수정 권한이 없어요.' using errcode='42501'; end if;
 if p_slot is null then
  insert into public.portal_festival_staff_slots(program_id,team_id,starts_at,ends_at,needed,role_name,created_by)
  values(p_program,p_team,p_start,p_end,p_needed,coalesce(p_role,''),auth.uid()) returning id into k;
 else
  perform public.portal_festival_edit_slot(p_slot,p_program,p_team,p_start,p_end,p_needed,p_role);
  k:=p_slot;
 end if;
 perform public.portal_festival_assign_slot(k,coalesce(p_members,array[]::uuid[]));
 return k;
end
$$;
revoke all on function public.portal_festival_save_slot(uuid,uuid,text,timestamptz,timestamptz,integer,text,uuid[]) from public,anon;
grant execute on function public.portal_festival_save_slot(uuid,uuid,text,timestamptz,timestamptz,integer,text,uuid[]) to authenticated;
-- Allow the chair, vice chair and the responsible team's leads to edit
-- simple timetable/program entries from the field.
drop policy if exists festival_quick_insert on public.portal_festival_info;
drop policy if exists festival_quick_update on public.portal_festival_info;
create policy festival_quick_insert on public.portal_festival_info for insert to authenticated
 with check (category in ('timetable','program') and public.portal_festival_can_manage_team(responsible_team_id));
create policy festival_quick_update on public.portal_festival_info for update to authenticated
 using (category in ('timetable','program') and public.portal_festival_can_manage_team(responsible_team_id))
 with check (category in ('timetable','program') and public.portal_festival_can_manage_team(responsible_team_id));
commit;

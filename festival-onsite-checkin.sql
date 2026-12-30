-- On-site attendance and links to rain plans. Preserve existing shifts and plans.
begin;
alter table public.portal_festival_info add column if not exists rain_id uuid references public.portal_festival_info(id) on delete set null;

create or replace function public.portal_festival_validate_links()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.manual_id is not null and (new.category<>'program' or not exists(
  select 1 from public.portal_festival_info where id=new.manual_id and category='manual'
 )) then raise exception '매뉴얼 항목을 선택해 주세요.'; end if;
 if new.rain_id is not null and (new.category<>'program' or not exists(
  select 1 from public.portal_festival_info where id=new.rain_id and category='rain'
 )) then raise exception '우천 대응 항목을 선택해 주세요.'; end if;
 return new;
end
$$;
drop trigger if exists festival_validate_links on public.portal_festival_info;
create trigger festival_validate_links before insert or update on public.portal_festival_info for each row execute function public.portal_festival_validate_links();

create table if not exists public.portal_festival_sites (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(btrim(name)) between 1 and 100),
 latitude double precision not null check (latitude between -90 and 90),
 longitude double precision not null check (longitude between -180 and 180),
 radius_m integer not null default 80 check (radius_m between 30 and 300),
 active boolean not null default true,
 created_at timestamptz not null default now()
);
alter table public.portal_festival_sites enable row level security;
drop policy if exists festival_sites_read on public.portal_festival_sites;
drop policy if exists festival_sites_manage on public.portal_festival_sites;
create policy festival_sites_read on public.portal_festival_sites for select to authenticated using ((select public.portal_is_member()));
create policy festival_sites_manage on public.portal_festival_sites for all to authenticated using ((select public.portal_can_manage_reference_info())) with check ((select public.portal_can_manage_reference_info()));
revoke all on public.portal_festival_sites from anon;
grant select,insert,update,delete on public.portal_festival_sites to authenticated;
alter table public.portal_festival_shifts
 add column if not exists member_id uuid references public.portal_members(id) on delete set null,
 add column if not exists site_id uuid references public.portal_festival_sites(id) on delete restrict,
 add column if not exists checkin_recorded_by uuid references public.portal_members(id) on delete set null,
 add column if not exists checkout_recorded_by uuid references public.portal_members(id) on delete set null;
create table if not exists public.portal_festival_site_codes (
 site_id uuid primary key references public.portal_festival_sites(id) on delete cascade,
 code text not null,
 expires_at timestamptz not null
);
alter table public.portal_festival_site_codes enable row level security;
revoke all on public.portal_festival_site_codes from public,anon,authenticated;

create or replace function public.portal_festival_near_site(p_site uuid,p_lat double precision,p_lon double precision,p_accuracy double precision)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
  select s.active and p_lat between -90 and 90 and p_lon between -180 and 180 and p_accuracy between 0 and 100
   and 6371000 * 2 * asin(sqrt(least(1.0,greatest(0.0,
    power(sin(radians(p_lat-s.latitude)/2),2)+cos(radians(s.latitude))*cos(radians(p_lat))*power(sin(radians(p_lon-s.longitude)/2),2)
   )))) <= s.radius_m
  from public.portal_festival_sites s where s.id=p_site
 ),false)
$$;
create or replace function public.portal_festival_issue_code(p_site uuid,p_lat double precision,p_lon double precision,p_accuracy double precision)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c text := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)); expiry timestamptz := now()+interval '10 minutes';
begin
 if not public.portal_can_manage_reference_info() then raise exception '관리 권한이 없어요.' using errcode='42501'; end if;
 if not public.portal_festival_near_site(p_site,p_lat,p_lon,p_accuracy) then raise exception '등록된 장소 근처에서 정확한 위치로 다시 시도해 주세요.'; end if;
 insert into public.portal_festival_site_codes(site_id,code,expires_at) values(p_site,c,expiry)
 on conflict(site_id) do update set code=excluded.code,expires_at=excluded.expires_at;
 return jsonb_build_object('code',c,'expires_at',expiry);
end
$$;
create or replace function public.portal_festival_check_shift(p_shift uuid,p_action text,p_code text,p_lat double precision,p_lon double precision,p_accuracy double precision)
returns void language plpgsql security definer set search_path='' as $$
declare r public.portal_festival_shifts%rowtype; actor uuid := auth.uid();
begin
 if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
 select * into r from public.portal_festival_shifts where id=p_shift for update;
 if not found then raise exception '근무 배치를 찾을 수 없어요.'; end if;
 if r.member_id is distinct from actor and not public.portal_can_manage_reference_info() then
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
create or replace function public.portal_festival_guard_check_times()
returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.checked_in_at is not null or new.checked_out_at is not null then raise exception '현장 출퇴근 절차를 이용해 주세요.'; end if;
 elsif old.checked_in_at is not null and
  (new.member_id is distinct from old.member_id or new.site_id is distinct from old.site_id or new.staff_name is distinct from old.staff_name) then
  raise exception '출근 후에는 근무자와 장소를 변경할 수 없어요.';
 elsif (new.checked_in_at is distinct from old.checked_in_at or new.checked_out_at is distinct from old.checked_out_at
  or new.checkin_recorded_by is distinct from old.checkin_recorded_by or new.checkout_recorded_by is distinct from old.checkout_recorded_by)
  and coalesce(current_setting('efwork.onsite_check',true),'')<>'on' then
  raise exception '현장 출퇴근 절차를 이용해 주세요.';
 end if;
 return new;
end
$$;
drop trigger if exists festival_guard_check_times on public.portal_festival_shifts;
create trigger festival_guard_check_times before insert or update on public.portal_festival_shifts for each row execute function public.portal_festival_guard_check_times();
revoke all on function public.portal_festival_near_site(uuid,double precision,double precision,double precision) from public,anon,authenticated;
revoke all on function public.portal_festival_issue_code(uuid,double precision,double precision,double precision) from public,anon;
revoke all on function public.portal_festival_check_shift(uuid,text,text,double precision,double precision,double precision) from public,anon;
grant execute on function public.portal_festival_issue_code(uuid,double precision,double precision,double precision) to authenticated;
grant execute on function public.portal_festival_check_shift(uuid,text,text,double precision,double precision,double precision) to authenticated;
commit;

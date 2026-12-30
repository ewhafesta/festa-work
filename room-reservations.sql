-- EFWork: approval-based committee room reservations. Existing room rows stay intact.
begin;

create table if not exists public.portal_room_meta (
  record_id uuid primary key references public.portal_records(id) on delete cascade,
  purpose text not null check (purpose in ('team_meeting','meeting','team_work','personal','other')),
  decision text not null check (decision in ('pending','approved','rejected','withdrawn','revoked')),
  reason text not null default '' check (char_length(reason)<=1000),
  reviewed_by uuid references public.portal_members(id) on delete set null,
  reviewed_at timestamptz
);
alter table public.portal_room_meta enable row level security;
revoke all on public.portal_room_meta from public, anon, authenticated;

-- A pending application is not a reservation. Confirmed intervals cannot overlap;
-- the exclusion constraint also handles concurrent approvals and direct registrations.
alter table public.portal_records drop constraint if exists portal_room_no_overlap;
alter table public.portal_records add constraint portal_room_no_overlap
  exclude using gist (tstzrange(start_at,end_at,'[)') with &&)
  where (kind='room' and status in ('doing','done'));

alter table public.portal_notifications drop constraint if exists portal_notifications_event_type_check;
alter table public.portal_notifications add constraint portal_notifications_event_type_check
  check (event_type in ('tag','review','approved','team_request','assignment','accepted',
                        'room_approved','room_rejected','room_cancelled'));

create or replace function public.portal_room_can_manage()
returns boolean language sql stable security definer set search_path='' as $$
  select public.portal_is_member() and exists (
    select 1 from public.portal_members m
    where m.id=auth.uid() and m.job_title in ('chair','vice')
  )
$$;

-- Block every direct client write to room records, including from the older app,
-- regardless of other team/admin privileges. Only the checked RPCs write them.
create or replace function public.portal_room_write_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op='DELETE' then
      if old.kind='room' then
        raise exception '위원회실 예약은 전용 신청·승인 기능을 사용해 주세요.' using errcode='42501';
      end if;
    elsif new.kind='room' then
      raise exception '위원회실 예약은 전용 신청·승인 기능을 사용해 주세요.' using errcode='42501';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;
drop trigger if exists portal_room_write_guard on public.portal_records;
create trigger portal_room_write_guard before insert or update or delete on public.portal_records
  for each row execute function public.portal_room_write_guard();

-- Only active committee members can access summary RPCs. The new application title,
-- purpose, applicant and times are shared on the internal booking board; detailed notes
-- and decision reasons are returned only to the applicant and chair/vice.
-- Existing private-scope records are not made public to other teams.
create or replace function public.portal_room_summary(p_room public.portal_records,p_meta public.portal_room_meta)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  owns_or_manages boolean := p_room.created_by=auth.uid() or public.portal_room_can_manage();
  may_show boolean := p_meta.record_id is not null or public.portal_can_view_entry(p_room.kind,p_room.calendar_scope,p_room.team_id,p_room.meeting_team_ids);
begin
  return jsonb_build_object(
    'id',p_room.id,'title',case when may_show then p_room.title else '위원회실 사용' end,
    'purpose',coalesce(p_meta.purpose,'other'),
    'decision',coalesce(p_meta.decision,case p_room.status when 'todo' then 'pending' when 'cancelled' then 'withdrawn' else 'approved' end),
    'start_at',p_room.start_at,'end_at',p_room.end_at,'created_at',p_room.created_at,
    'team_id',case when may_show then p_room.team_id else null end,
    'applicant',case when may_show then (select m.name from public.portal_members m where m.id=p_room.created_by) else null end,
    'is_mine',p_room.created_by=auth.uid(),
    'note',case when owns_or_manages then p_room.description else null end,
    'reason',case when owns_or_manages then p_meta.reason else null end,
    'reviewed_at',p_meta.reviewed_at
  );
end
$$;

create or replace function public.portal_room_overview(p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  first_day date;
  from_time timestamptz;
  until_time timestamptz;
begin
  if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
  if p_day is null then raise exception '조회 날짜를 선택해 주세요.'; end if;
  first_day := p_day-extract(dow from p_day)::int;
  from_time := first_day::timestamp at time zone 'Asia/Seoul';
  until_time := (first_day+7)::timestamp at time zone 'Asia/Seoul';
  return jsonb_build_object(
    'schedule',coalesce((
      select jsonb_agg(public.portal_room_summary(r,m) order by r.start_at,r.id)
      from public.portal_records r left join public.portal_room_meta m on m.record_id=r.id
      where r.kind='room' and r.status in ('doing','done') and r.start_at<until_time and r.end_at>from_time
    ),'[]'::jsonb),
    'pending',coalesce((
      select jsonb_agg(public.portal_room_summary(r,m) order by r.created_at desc,r.id)
      from public.portal_records r left join public.portal_room_meta m on m.record_id=r.id
      where r.kind='room' and r.status='todo'
    ),'[]'::jsonb),
    'recent',coalesce((
      select jsonb_agg(q.summary order by q.updated_at desc,q.id) from (
        select public.portal_room_summary(r,m) as summary,r.updated_at,r.id
        from public.portal_records r left join public.portal_room_meta m on m.record_id=r.id
        where r.kind='room' and r.status in ('doing','done','cancelled')
        order by r.updated_at desc,r.id limit 100
      ) q
    ),'[]'::jsonb),
    'mine',coalesce((
      select jsonb_agg(q.summary order by q.created_at desc,q.id) from (
        select public.portal_room_summary(r,m) as summary,r.created_at,r.id
        from public.portal_records r left join public.portal_room_meta m on m.record_id=r.id
        where r.kind='room' and r.created_by=auth.uid()
        order by r.created_at desc,r.id limit 100
      ) q
    ),'[]'::jsonb)
  );
end
$$;

create or replace function public.portal_room_entry(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
  select public.portal_room_summary(r,m) into result
  from public.portal_records r left join public.portal_room_meta m on m.record_id=r.id
  where r.kind='room' and r.id=p_id;
  return result;
end
$$;

create or replace function public.portal_room_create(p_title text,p_purpose text,p_note text,p_start timestamptz,p_end timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  manager boolean := public.portal_room_can_manage();
  new_id uuid;
  my_team text := public.portal_my_team();
begin
  if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 180 then raise exception '사용 제목을 입력해 주세요.'; end if;
  if p_purpose is null or p_purpose not in ('team_meeting','meeting','team_work','personal','other') then raise exception '사용 목적을 선택해 주세요.'; end if;
  if char_length(coalesce(p_note,''))>1000 then raise exception '신청 내용은 1,000자 이내로 입력해 주세요.'; end if;
  if p_start is null or p_end is null or p_end<=p_start or p_end-p_start>interval '24 hours' then
    raise exception '종료 시간은 시작보다 늦어야 하며, 최대 24시간까지 예약할 수 있어요.';
  end if;
  if p_end<=now() or (not manager and p_start<now()-interval '5 minutes') then raise exception '아직 시작하지 않은 시간을 선택해 주세요.'; end if;
  if exists(select 1 from public.portal_records r where r.kind='room' and r.status in ('doing','done') and r.start_at<p_end and r.end_at>p_start) then
    raise exception '해당 시간에는 확정된 예약이 있어요.' using errcode='23P01';
  end if;
  insert into public.portal_records(kind,title,description,team_id,created_by,status,start_at,end_at,location,calendar_scope)
  values('room',btrim(p_title),btrim(coalesce(p_note,'')),my_team,actor,case when manager then 'doing' else 'todo' end,
         p_start,p_end,'위원회실',case when manager then 'all' else my_team end)
  returning id into new_id;
  insert into public.portal_room_meta(record_id,purpose,decision,reviewed_by,reviewed_at)
  values(new_id,p_purpose,case when manager then 'approved' else 'pending' end,
         case when manager then actor end,case when manager then now() end);
  return new_id;
end
$$;

create or replace function public.portal_room_decide(p_id uuid,p_action text,p_reason text default '')
returns uuid language plpgsql security definer set search_path='' as $$
declare
  rec public.portal_records%rowtype;
  actor uuid := auth.uid();
  reason text := btrim(coalesce(p_reason,''));
  final_decision text;
  event_name text;
begin
  if not public.portal_room_can_manage() then raise exception '위원장과 부위원장만 승인·거절할 수 있어요.' using errcode='42501'; end if;
  if p_action is null or p_action not in ('approve','reject') then raise exception '승인 또는 거절을 선택해 주세요.'; end if;
  if p_action='reject' and char_length(reason) not between 1 and 1000 then raise exception '거절 사유를 1~1,000자로 작성해 주세요.'; end if;
  select * into rec from public.portal_records where id=p_id and kind='room' for update;
  if not found or rec.status<>'todo' then raise exception '이미 처리되었거나 없는 신청이에요. 새로고침해 주세요.'; end if;
  if p_action='approve' and rec.end_at<=now() then raise exception '이미 지난 예약 시간은 승인할 수 없어요.'; end if;
  final_decision := case when p_action='approve' then 'approved' else 'rejected' end;
  event_name := case when p_action='approve' then 'room_approved' else 'room_rejected' end;
  update public.portal_records set status=case when p_action='approve' then 'doing' else 'cancelled' end where id=p_id;
  insert into public.portal_room_meta(record_id,purpose,decision,reason,reviewed_by,reviewed_at)
  values(p_id,'other',final_decision,case when p_action='reject' then reason else '' end,actor,now())
  on conflict(record_id) do update set decision=excluded.decision,reason=excluded.reason,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at;
  insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
  values(rec.created_by,actor,p_id,event_name);
  return p_id;
end
$$;

create or replace function public.portal_room_cancel(p_id uuid,p_reason text default '')
returns uuid language plpgsql security definer set search_path='' as $$
declare
  rec public.portal_records%rowtype;
  actor uuid := auth.uid();
  manager boolean := public.portal_room_can_manage();
  reason text := btrim(coalesce(p_reason,''));
  final_decision text;
begin
  if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
  select * into rec from public.portal_records where id=p_id and kind='room' for update;
  if not found or rec.status not in ('todo','doing') then raise exception '이미 처리되었거나 없는 예약이에요.'; end if;
  if rec.created_by<>actor and (not manager or rec.status='todo') then raise exception '신청자 또는 위원장단만 취소할 수 있어요.' using errcode='42501'; end if;
  if rec.status='doing' and rec.end_at<=now() then raise exception '이미 종료된 예약이에요.'; end if;
  if rec.created_by<>actor and char_length(reason) not between 1 and 1000 then raise exception '취소 사유를 작성해 주세요.'; end if;
  final_decision := case when rec.created_by=actor then 'withdrawn' else 'revoked' end;
  update public.portal_records set status='cancelled' where id=p_id;
  insert into public.portal_room_meta(record_id,purpose,decision,reason,reviewed_by,reviewed_at)
  values(p_id,'other',final_decision,case when rec.created_by<>actor then reason else '' end,actor,now())
  on conflict(record_id) do update set decision=excluded.decision,reason=excluded.reason,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at;
  if rec.created_by<>actor then
    insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
    values(rec.created_by,actor,p_id,'room_cancelled');
  end if;
  return p_id;
end
$$;

revoke execute on function public.portal_room_can_manage() from public,anon;
revoke execute on function public.portal_room_summary(public.portal_records,public.portal_room_meta) from public,anon,authenticated;
revoke execute on function public.portal_room_overview(date) from public,anon;
revoke execute on function public.portal_room_entry(uuid) from public,anon;
revoke execute on function public.portal_room_create(text,text,text,timestamptz,timestamptz) from public,anon;
revoke execute on function public.portal_room_decide(uuid,text,text) from public,anon;
revoke execute on function public.portal_room_cancel(uuid,text) from public,anon;
grant execute on function public.portal_room_can_manage(),public.portal_room_overview(date),public.portal_room_entry(uuid),
 public.portal_room_create(text,text,text,timestamptz,timestamptz),public.portal_room_decide(uuid,text,text),public.portal_room_cancel(uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;

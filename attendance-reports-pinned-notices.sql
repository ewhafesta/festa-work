-- Pin internal notices, select a person for leadership work, and manage/report attendance.
begin;
alter table public.portal_internal_notices add column pin_style text not null default 'none' check(pin_style in ('none','yellow','red'));
create or replace function public.portal_notice_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 이용할 수 있어요.' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'scope',n.scope,'team_id',n.team_id,'author_id',n.author_id,'author_name',m.name,'title',n.title,'body',n.body,'links',n.links,'created_at',n.created_at,'updated_at',n.updated_at,'pin_style',n.pin_style,'can_edit',n.author_id=auth.uid() and public.portal_notice_can_write(n.scope,n.team_id)) order by (n.pin_style<>'none') desc,n.created_at desc,n.id),'[]')
 from public.portal_internal_notices n join public.portal_members m on m.id=n.author_id where public.portal_notice_can_read(n.scope,n.team_id));
end $$;
create or replace function public.portal_notice_save_pinned(p_id uuid,p_scope text,p_title text,p_body text,p_links text[],p_pin_style text)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
 if p_pin_style is null or p_pin_style not in ('none','yellow','red') then raise exception '상단 고정 설정을 확인해 주세요.'; end if;
 rid:=public.portal_notice_save(p_id,p_scope,p_title,p_body,p_links);
 update public.portal_internal_notices set pin_style=p_pin_style where id=rid;
 return rid;
end $$;
revoke execute on function public.portal_notice_save_pinned(uuid,text,text,text,text[],text) from public,anon;
grant execute on function public.portal_notice_save_pinned(uuid,text,text,text,text[],text) to authenticated;
-- Assigned individual can act on leadership-only tasks; other leadership viewers are read-only.
create or replace function public.portal_can_edit_leadership_task(p_created uuid,p_assignee uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_leadership_task_member() and (auth.uid()=p_created or auth.uid()=p_assignee or public.portal_is_officer());
$$;
revoke execute on function public.portal_can_edit_leadership_task(uuid,uuid) from public,anon;
grant execute on function public.portal_can_edit_leadership_task(uuid,uuid) to authenticated;
alter policy portal_record_update on public.portal_records using (
 public.portal_is_member() and public.portal_can_view_calendar_scope(calendar_scope)
 and ((kind='schedule' and public.portal_can_manage_calendar()) or
 (kind<>'schedule' and (public.portal_is_admin() or team_id=public.portal_my_team() or
 (kind='task' and public.portal_request_team_member(public.portal_my_team(),team_id)) or
 (kind='task' and calendar_scope='leaders' and public.portal_can_edit_leadership_task(created_by,assignee_id)) or
 (kind='request' and public.portal_request_team_member(public.portal_my_team(),target_team_id)))))
) with check (
 public.portal_is_member() and public.portal_can_view_calendar_scope(calendar_scope)
 and ((kind='schedule' and public.portal_can_manage_calendar()) or
 (kind<>'schedule' and (public.portal_is_admin() or team_id=public.portal_my_team() or
 (kind='task' and public.portal_request_team_member(public.portal_my_team(),team_id)) or
 (kind='task' and calendar_scope='leaders' and public.portal_can_edit_leadership_task(created_by,assignee_id)) or
 (kind='request' and public.portal_request_team_member(public.portal_my_team(),target_team_id)))))
);
create policy portal_leadership_task_edit_restrict on public.portal_records as restrictive for update to authenticated
 using(not (kind='task' and calendar_scope is not distinct from 'leaders') or public.portal_can_edit_leadership_task(created_by,assignee_id))
 with check(not (kind='task' and calendar_scope is not distinct from 'leaders') or public.portal_can_edit_leadership_task(created_by,assignee_id));
create or replace function public.portal_leadership_task_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.kind='task' and old.calendar_scope is distinct from new.calendar_scope then raise exception '업무 등록 후 공개 범위를 변경할 수 없어요.' using errcode='42501'; end if;
 if new.kind='task' and new.calendar_scope='leaders' then
  if not public.portal_is_leadership_task_member() then raise exception '팀장단 전용 업무입니다.' using errcode='42501'; end if;
  if tg_op='UPDATE' and not public.portal_can_edit_leadership_task(old.created_by,old.assignee_id) then raise exception '등록자, 담당 위원 또는 위원장단만 변경할 수 있어요.' using errcode='42501'; end if;
  if tg_op='UPDATE' and old.assignee_id is distinct from new.assignee_id and old.created_by<>auth.uid() and not public.portal_is_officer() then raise exception '등록자 또는 위원장단만 담당 위원을 변경할 수 있어요.' using errcode='42501'; end if;
  if exists(select 1 from unnest(coalesce(new.tagged_member_ids,'{}'::uuid[])||case when new.assignee_id is null then '{}'::uuid[] else array[new.assignee_id] end) x
    where not exists(select 1 from public.portal_members m where m.id=x and m.job_title in ('chair','vice','team_lead') and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now()))) then raise exception '팀장단 업무에는 위원장·부위원장·팀장만 지정할 수 있어요.' using errcode='42501'; end if;
 end if;
 return new;
end $$;
create or replace function public.portal_review_task(p_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.portal_records%rowtype; m public.portal_members%rowtype;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요' using errcode='42501'; end if;
 select * into m from public.portal_members where id=auth.uid();
 select * into r from public.portal_records where id=p_id for update;
 if not found or r.kind<>'task' or not public.portal_can_view_record(p_id) then raise exception '업무를 찾을 수 없어요' using errcode='42501'; end if;
 if r.calendar_scope='leaders' then
  if p_status='review' and r.status in ('todo','doing') and public.portal_can_edit_leadership_task(r.created_by,r.assignee_id) then null;
  elsif p_status in ('done','doing') and r.status='review' and (r.created_by=auth.uid() or public.portal_is_officer()) then null;
  else raise exception '팀장단 업무 검토 권한을 확인해 주세요.' using errcode='42501'; end if;
 elsif p_status='review' and r.status in ('todo','doing') and (public.portal_request_team_member(m.team_id,r.team_id) or m.job_title in ('chair','vice')) then null;
 elsif p_status in ('done','doing') and r.status='review' and (m.job_title in ('chair','vice') or (m.team_id=r.team_id and m.job_title in ('team_lead','part_lead'))) then null;
 else raise exception '검토 권한 또는 업무 상태를 확인해 주세요'; end if;
 update public.portal_records set status=p_status where id=p_id;return true;
end $$;
-- Attendance audit: raw check-in timestamp is retained separately from corrected status.
alter table public.portal_attendance_roster add column status_override text check(status_override in ('present','late','excused','absent'));
alter table public.portal_attendance_roster add column adjustment_reason text not null default '' check(length(adjustment_reason)<=1000);
alter table public.portal_attendance_roster add column adjusted_by uuid references public.portal_members(id);
alter table public.portal_attendance_roster add column adjusted_at timestamptz;
alter table public.portal_attendance_roster add constraint portal_excused_reason_required check(status_override is distinct from 'excused' or btrim(adjustment_reason)<>'');
create table public.portal_attendance_adjustments(
 id bigint generated always as identity primary key,
 session_id uuid not null,member_id uuid not null,actor_id uuid not null references public.portal_members(id),
 old_status text not null,new_status text not null,old_reason text not null default '',new_reason text not null default '',
 created_at timestamptz not null default now(),
 foreign key(session_id,member_id) references public.portal_attendance_roster(session_id,member_id) on delete cascade
);
alter table public.portal_attendance_adjustments enable row level security;
revoke all on public.portal_attendance_adjustments from public,anon,authenticated;
create or replace function public.portal_attendance_status(p_override text,p_checked timestamptz,p_open boolean)
returns text language sql immutable set search_path='' as $$
 select coalesce(p_override,case when p_checked is not null then 'present' when p_open then 'waiting' else 'absent' end);
$$;
create or replace function public.portal_attendance_can_manage(p_scope text,p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and (public.portal_is_officer() or (
 p_scope='team' and exists(select 1 from public.portal_members m where m.id=auth.uid() and m.job_title in ('team_lead','deputy_lead') and
 (m.team_id=p_team or exists(select 1 from public.portal_teams t where t.id=p_team and t.parent_id=m.team_id)))));
$$;
create or replace function public.portal_attendance_adjust(p_id uuid,p_member uuid,p_status text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype; r public.portal_attendance_roster%rowtype; reason text:=btrim(coalesce(p_reason,'')); oldstatus text;
begin
 select * into s from public.portal_attendance_sessions where id=p_id for share;
 if not found or not public.portal_attendance_can_manage(s.scope,s.team_id) then raise exception '출석 정정 권한이 없어요.' using errcode='42501'; end if;
 if s.closed_at is null and s.expires_at>clock_timestamp() then raise exception '출석 종료 후 상태를 정정할 수 있어요.'; end if;
 if p_status is null or p_status not in ('present','late','excused','absent') or length(reason)>1000 then raise exception '출석 상태 또는 사유를 확인해 주세요.'; end if;
 if p_status='excused' and reason='' then raise exception '사유 결석은 사유를 반드시 작성해 주세요.'; end if;
 select * into r from public.portal_attendance_roster where session_id=p_id and member_id=p_member for update;
 if not found then raise exception '해당 회의 출석 대상이 아니에요.'; end if;
 oldstatus:=public.portal_attendance_status(r.status_override,r.checked_at,false);
 update public.portal_attendance_roster set status_override=p_status,adjustment_reason=reason,adjusted_by=auth.uid(),adjusted_at=clock_timestamp() where session_id=p_id and member_id=p_member;
 insert into public.portal_attendance_adjustments(session_id,member_id,actor_id,old_status,new_status,old_reason,new_reason)
 values(p_id,p_member,auth.uid(),oldstatus,p_status,r.adjustment_reason,reason);
 return true;
end $$;
create or replace function public.portal_attendance_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'scope',s.scope,'team_id',s.team_id,'title',s.title,'created_by',s.created_by,'started_at',s.started_at,'expires_at',s.expires_at,'closed_at',s.closed_at,'open',s.closed_at is null and s.expires_at>now(),'eligible',r.member_id is not null,'checked_at',r.checked_at,'status',case when r.member_id is not null then public.portal_attendance_status(r.status_override,r.checked_at,s.closed_at is null and s.expires_at>now()) end,'reason',r.adjustment_reason,'manage',public.portal_attendance_can_manage(s.scope,s.team_id)) order by s.started_at desc),'[]')
 from (select a.* from public.portal_attendance_sessions a where public.portal_attendance_can_manage(a.scope,a.team_id) or exists(select 1 from public.portal_attendance_roster rr where rr.session_id=a.id and rr.member_id=auth.uid())) s
 left join public.portal_attendance_roster r on r.session_id=s.id and r.member_id=auth.uid());
end $$;
create or replace function public.portal_attendance_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype; roster jsonb; is_open boolean;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select * into s from public.portal_attendance_sessions where id=p_id;
 if not found or not public.portal_attendance_can_manage(s.scope,s.team_id) then raise exception '출석 관리 권한이 없어요.' using errcode='42501'; end if;
 is_open:=s.closed_at is null and s.expires_at>now();
 select coalesce(jsonb_agg(jsonb_build_object('member_id',member_id,'name',member_name,'team_id',team_id,'checked_at',checked_at,'status',public.portal_attendance_status(status_override,checked_at,is_open),'reason',adjustment_reason,'adjusted_at',adjusted_at,'adjusted_by',adjusted_by) order by team_id,member_name),'[]') into roster from public.portal_attendance_roster where session_id=p_id;
 return jsonb_build_object('id',s.id,'title',s.title,'scope',s.scope,'team_id',s.team_id,'started_at',s.started_at,'expires_at',s.expires_at,'closed_at',s.closed_at,'open',is_open,'code',case when is_open then s.code else null end,'roster',roster);
end $$;
create or replace function public.portal_attendance_summary()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); officer boolean:=public.portal_is_officer(); teamlead boolean;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select job_title in ('team_lead','deputy_lead') into teamlead from public.portal_members where id=actor;
 return (with visible as (
 select m.id,m.name,m.team_id,m.job_title from public.portal_members m where m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now()) and
 (m.id=actor or officer or (teamlead and public.portal_request_team_member(m.team_id,public.portal_my_team())))
 ), ended as (
 select r.member_id,s.scope,s.team_id,public.portal_attendance_status(r.status_override,r.checked_at,false) status
 from public.portal_attendance_roster r join public.portal_attendance_sessions s on s.id=r.session_id
 where (s.closed_at is not null or s.expires_at<=now()) and (r.member_id=actor or officer or (teamlead and s.scope='team' and public.portal_attendance_can_manage(s.scope,s.team_id)))
 ), grouped as (
 select member_id,scope,count(*)::int total,count(*) filter(where status='present')::int present,count(*) filter(where status='late')::int late,count(*) filter(where status='excused')::int excused,count(*) filter(where status='absent')::int absent
 from ended group by member_id,scope
 ), counts as (
 select member_id,scope,jsonb_build_object('total',total,'present',present,'late',late,'excused',excused,'absent',absent,'eligible',total-excused,'rate',case when total>excused then round(100.0*(present+late)/(total-excused),1) else null end) stats from grouped
 ), empty_stats as (select jsonb_build_object('total',0,'present',0,'late',0,'excused',0,'absent',0,'eligible',0,'rate',null) stats)
 select coalesce(jsonb_agg(jsonb_build_object('member_id',v.id,'name',v.name,'team_id',v.team_id,'job_title',v.job_title,'own',v.id=actor,'team',coalesce(t.stats,z.stats),'full',case when officer or v.id=actor then coalesce(f.stats,z.stats) else null end) order by (v.id=actor) desc,v.team_id,v.name),'[]')
 from visible v cross join empty_stats z left join counts t on t.member_id=v.id and t.scope='team' left join counts f on f.member_id=v.id and f.scope='all');
end $$;
revoke execute on function public.portal_attendance_status(text,timestamptz,boolean),public.portal_attendance_adjust(uuid,uuid,text,text),public.portal_attendance_summary() from public,anon;
grant execute on function public.portal_attendance_adjust(uuid,uuid,text,text),public.portal_attendance_summary() to authenticated;
notify pgrst,'reload schema';
commit;

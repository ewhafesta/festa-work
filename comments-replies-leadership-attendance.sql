begin;

-- Replies stay within their original post.
alter table public.portal_comments add column if not exists parent_id uuid;
create unique index if not exists portal_comments_record_id_id on public.portal_comments(record_id,id);
alter table public.portal_comments drop constraint if exists portal_comments_parent_fk;
alter table public.portal_comments add constraint portal_comments_parent_fk
 foreign key(record_id,parent_id) references public.portal_comments(record_id,id) on delete cascade;
alter table public.portal_comments drop constraint if exists portal_comments_not_self;
alter table public.portal_comments add constraint portal_comments_not_self check(parent_id is null or parent_id<>id);
create index if not exists portal_comments_thread on public.portal_comments(record_id,created_at);
create or replace function public.portal_comment_thread_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.record_id is distinct from old.record_id or new.author_id is distinct from old.author_id or new.parent_id is distinct from old.parent_id then
  raise exception '댓글의 글과 답글 위치는 변경할 수 없어요.';
 end if;
 return new;
end $$;
drop trigger if exists portal_comment_thread_guard on public.portal_comments;
create trigger portal_comment_thread_guard before update on public.portal_comments for each row execute function public.portal_comment_thread_guard();

-- Check the recipient's current access before sending a notification.
create or replace function public.portal_member_can_view_post(p_member uuid,p_record uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare m public.portal_members%rowtype; r public.portal_records%rowtype; parent text;
begin
 select * into m from public.portal_members where id=p_member and active and removed_at is null and (suspended_until is null or suspended_until<=now());
 if not found then return false; end if;
 select * into r from public.portal_records where id=p_record;
 if not found then return false; end if;
 if r.is_cardnews then
  return m.job_title in ('chair','vice') or m.id=r.created_by or m.team_id=r.team_id
   or public.portal_request_team_member(m.team_id,r.target_team_id)
   or (m.job_title in ('team_lead','deputy_lead','part_lead') and exists(select 1 from public.portal_teams t where t.id in (r.team_id,r.target_team_id) and t.parent_id=m.team_id));
 end if;
 if m.job_title in ('chair','vice') then return true; end if;
 select parent_id into parent from public.portal_teams where id=m.team_id;
 if r.kind='task' then
  if r.calendar_scope='leaders' then return m.job_title='team_lead'; end if;
  return public.portal_request_team_member(m.team_id,r.team_id);
 elsif r.kind='meeting' then
  if r.calendar_scope='leaders' then return m.job_title in ('team_lead','part_lead'); end if;
  return coalesce(m.team_id=any(r.meeting_team_ids) or parent=any(r.meeting_team_ids),false);
 elsif r.kind in ('schedule','room') then
  if r.calendar_scope='leaders' then return m.job_title in ('team_lead','part_lead'); end if;
  return coalesce(r.calendar_scope='all' or r.calendar_scope=m.team_id or r.calendar_scope=parent,false);
 end if;
 return true;
end $$;
revoke all on function public.portal_member_can_view_post(uuid,uuid) from public,anon,authenticated;

-- Card-news drafts are visible only to participants.
create or replace function public.portal_comment_can_view(p_record uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_member_can_view_post(auth.uid(),p_record);
$$;
revoke all on function public.portal_comment_can_view(uuid) from public,anon;
grant execute on function public.portal_comment_can_view(uuid) to authenticated;
drop policy if exists portal_comment_access_restrict on public.portal_comments;
create policy portal_comment_access_restrict on public.portal_comments as restrictive for all to authenticated
 using(public.portal_comment_can_view(record_id)) with check(public.portal_comment_can_view(record_id));

alter table public.portal_notifications drop constraint if exists portal_notifications_event_type_check;
alter table public.portal_notifications add constraint portal_notifications_event_type_check check(event_type in (
 'tag','review','approved','team_request','assignment','accepted','room_approved','room_rejected','room_cancelled',
 'cardnews_requested','cardnews_assigned','cardnews_production','cardnews_feedback','cardnews_revision','cardnews_complete',
 'cardnews_upload','cardnews_updated','cardnews_cancelled','cardnews_comment','comment','reply'
));
create or replace function public.portal_comment_notify()
returns trigger language plpgsql security definer set search_path='' as $$
declare owner_id uuid; parent_author uuid; recipient uuid;
begin
 select created_by into owner_id from public.portal_records where id=new.record_id;
 if new.parent_id is not null then
  select author_id into parent_author from public.portal_comments where id=new.parent_id and record_id=new.record_id;
 end if;
 for recipient in select distinct x from unnest(array[owner_id,parent_author]) x where x is not null and x<>new.author_id loop
  if public.portal_member_can_view_post(recipient,new.record_id) then
   insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
   values(recipient,new.author_id,new.record_id,case when recipient=parent_author then 'reply' else 'comment' end);
  end if;
 end loop;
 return new;
end $$;
revoke all on function public.portal_comment_notify() from public,anon,authenticated;
drop trigger if exists portal_comment_notify on public.portal_comments;
create trigger portal_comment_notify after insert on public.portal_comments for each row execute function public.portal_comment_notify();

-- Leadership attendance has its own scope, separate from all-team attendance.
do $$
declare c record;
begin
 for c in select conname from pg_constraint where conrelid='public.portal_attendance_sessions'::regclass
  and contype='c' and pg_get_constraintdef(oid) like '%scope%' and pg_get_constraintdef(oid) like '%team_id%'
 loop execute format('alter table public.portal_attendance_sessions drop constraint %I',c.conname); end loop;
end $$;
alter table public.portal_attendance_sessions add constraint portal_attendance_scope_check
 check((scope in ('all','leaders') and team_id is null) or (scope='team' and team_id is not null));

create or replace function public.portal_attendance_start(p_scope text,p_team text,p_title text,p_minutes int)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; pin text; at_time timestamptz:=clock_timestamp();
begin
 if p_scope not in ('all','team','leaders') or p_scope is null or (p_scope in ('all','leaders') and p_team is not null) or (p_scope='team' and (p_team is null or not exists(select 1 from public.portal_teams where id=p_team and id not in ('chair','vice')))) then raise exception '회의 구분을 확인해 주세요.'; end if;
 if not public.portal_attendance_can_manage(p_scope,p_team) then raise exception '회의 출석 시작 권한이 없어요.' using errcode='42501'; end if;
 if p_title is null or char_length(btrim(p_title)) not between 1 and 180 or p_minutes not in (5,10,15) or p_minutes is null then raise exception '회의 이름과 인증 시간을 확인해 주세요.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('efwork-attendance:'||p_scope||':'||coalesce(p_team,''),0));
 if exists(select 1 from public.portal_attendance_sessions where scope=p_scope and team_id is not distinct from p_team and closed_at is null and expires_at>clock_timestamp()) then raise exception '이미 진행 중인 출석이 있어요. 먼저 종료하거나 만료를 기다려 주세요.'; end if;
 pin:=(1000+((('x'||substr(replace(gen_random_uuid()::text,'-',''),1,7))::bit(28)::int)%9000))::text;
 insert into public.portal_attendance_sessions(scope,team_id,title,created_by,code,started_at,expires_at)
 values(p_scope,p_team,btrim(p_title),auth.uid(),pin,at_time,at_time+make_interval(mins=>p_minutes)) returning id into rid;
 insert into public.portal_attendance_roster(session_id,member_id,member_name,team_id)
 select rid,m.id,m.name,m.team_id from public.portal_members m where m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())
 and (p_scope='all' or (p_scope='leaders' and m.job_title in ('chair','vice','team_lead')) or (p_scope='team' and public.portal_request_team_member(m.team_id,p_team)));
 return rid;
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
 select coalesce(jsonb_agg(jsonb_build_object('member_id',v.id,'name',v.name,'team_id',v.team_id,'job_title',v.job_title,'own',v.id=actor,'team',coalesce(t.stats,z.stats),'full',case when officer or v.id=actor then coalesce(f.stats,z.stats) else null end,'leaders',case when officer or v.id=actor then coalesce(l.stats,z.stats) else null end) order by (v.id=actor) desc,v.team_id,v.name),'[]')
 from visible v cross join empty_stats z left join counts t on t.member_id=v.id and t.scope='team' left join counts f on f.member_id=v.id and f.scope='all' left join counts l on l.member_id=v.id and l.scope='leaders');
end $$;

commit;

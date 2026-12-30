-- EFWork: restricted leadership work, live meeting attendance, team notices.
begin;
create or replace function public.portal_is_officer()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(select 1 from public.portal_members where id=auth.uid() and job_title in ('chair','vice'));
$$;
create or replace function public.portal_is_leadership_task_member()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(select 1 from public.portal_members where id=auth.uid() and job_title in ('chair','vice','team_lead'));
$$;
alter table public.portal_records drop constraint portal_calendar_scope_check;
alter table public.portal_records add constraint portal_calendar_scope_check check (
 (kind in ('schedule','meeting','room') and calendar_scope in ('all','leaders','booth','operations','safety','program','partnership','stage','promotion','design','media','pr') and calendar_scope is not null)
 or (kind='task' and (calendar_scope is null or calendar_scope='leaders') and calendar_color is null)
 or (kind='request' and calendar_scope is null and calendar_color is null)
);
create or replace function public.portal_can_view_entry(p_kind text,p_scope text,p_team text,p_tags text[])
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
 select 1 from public.portal_members m where m.id=auth.uid() and (
 m.job_title in ('chair','vice') or case
 when p_kind='task' and p_scope='leaders' then m.job_title='team_lead'
 when p_kind='task' then p_team=m.team_id
 when p_kind='meeting' then case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
 else m.team_id=any(p_tags) or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=any(p_tags)) end
 when p_kind in ('schedule','room') then case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
 else p_scope='all' or p_scope=m.team_id or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=p_scope) end
 else true end
 ));
$$;
-- A restrictive policy supplements all current permissive policies.
create policy portal_leadership_task_restrict on public.portal_records as restrictive for all to authenticated
 using (not (kind='task' and calendar_scope is not distinct from 'leaders') or public.portal_is_leadership_task_member())
 with check (not (kind='task' and calendar_scope is not distinct from 'leaders') or public.portal_is_leadership_task_member());
create or replace function public.portal_leadership_task_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.kind='task' and old.calendar_scope is distinct from new.calendar_scope then
  raise exception '업무 등록 후 공개 범위를 변경할 수 없어요.' using errcode='42501';
 end if;
 if new.kind='task' and new.calendar_scope='leaders' then
  if not public.portal_is_leadership_task_member() then raise exception '팀장단 전용 업무입니다.' using errcode='42501'; end if;
  if exists(select 1 from unnest(coalesce(new.tagged_member_ids,'{}'::uuid[])||case when new.assignee_id is null then '{}'::uuid[] else array[new.assignee_id] end) x
    where not exists(select 1 from public.portal_members m where m.id=x and m.job_title in ('chair','vice','team_lead') and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now()))) then
   raise exception '팀장단 업무에는 위원장·부위원장·팀장만 태그할 수 있어요.' using errcode='42501';
  end if;
 end if;
 return new;
end $$;
create trigger portal_leadership_task_guard_trg before insert or update on public.portal_records for each row execute function public.portal_leadership_task_guard();
-- Protect secret task titles even from the existing push notification pipeline.
create or replace function public.portal_leadership_notification_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.portal_records r where r.id=new.record_id and r.kind='task' and r.calendar_scope='leaders')
 and not exists(select 1 from public.portal_members where id=new.recipient_id and job_title in ('chair','vice','team_lead') and active and removed_at is null and (suspended_until is null or suspended_until<=now())) then return null; end if;
 return new;
end $$;
create trigger portal_leadership_notification_guard_trg before insert on public.portal_notifications for each row execute function public.portal_leadership_notification_guard();
create or replace function public.portal_notification_record_allowed(p_record uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.portal_records where id=p_record and kind='task' and calendar_scope='leaders') or public.portal_is_leadership_task_member();
$$;
create policy portal_notification_leadership_restrict on public.portal_notifications as restrictive for all to authenticated
 using(public.portal_notification_record_allowed(record_id)) with check(public.portal_notification_record_allowed(record_id));
create or replace function public.portal_review_task(p_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.portal_records%rowtype; m public.portal_members%rowtype;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요' using errcode='42501'; end if;
 select * into m from public.portal_members where id=auth.uid();
 select * into r from public.portal_records where id=p_id for update;
 if not found or r.kind<>'task' or not public.portal_can_view_record(p_id) then raise exception '업무를 찾을 수 없어요' using errcode='42501'; end if;
 if p_status='review' and r.status in ('todo','doing') and (m.team_id=r.team_id or m.job_title in ('chair','vice')) then null;
 elsif p_status in ('done','doing') and r.status='review' and (m.job_title in ('chair','vice') or (m.team_id=r.team_id and m.job_title in ('team_lead','part_lead'))) then null;
 else raise exception '검토 권한 또는 업무 상태를 확인해 주세요'; end if;
 update public.portal_records set status=p_status where id=p_id;return true;
end $$;
-- Notice board: exact team scope; parent-team notices also include its parts.
create table public.portal_internal_notices (
 id uuid primary key default gen_random_uuid(), scope text not null,
 team_id text references public.portal_teams(id), author_id uuid not null references public.portal_members(id),
 title text not null check(char_length(btrim(title)) between 1 and 180),
 body text not null check(char_length(btrim(body)) between 1 and 15000),
 links text[] not null default '{}' check(cardinality(links)<=8),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check((scope='all' and team_id is null) or (scope='team' and team_id is not null))
);
create index portal_notice_sort on public.portal_internal_notices(created_at desc,id);
alter table public.portal_internal_notices enable row level security;
revoke all on public.portal_internal_notices from public,anon,authenticated;
create or replace function public.portal_notice_can_read(p_scope text,p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and (p_scope='all' or public.portal_is_officer() or public.portal_request_team_member(public.portal_my_team(),p_team));
$$;
create or replace function public.portal_notice_can_write(p_scope text,p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(select 1 from public.portal_members m where id=auth.uid() and
 (p_scope='all' and p_team is null and m.job_title in ('chair','vice') or p_scope='team' and m.team_id=p_team and m.job_title in ('team_lead','deputy_lead','part_lead')));
$$;
create or replace function public.portal_notice_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 이용할 수 있어요.' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'scope',n.scope,'team_id',n.team_id,'author_id',n.author_id,'author_name',m.name,'title',n.title,'body',n.body,'links',n.links,'created_at',n.created_at,'updated_at',n.updated_at,'can_edit',n.author_id=auth.uid() and public.portal_notice_can_write(n.scope,n.team_id)) order by n.created_at desc,n.id),'[]')
 from public.portal_internal_notices n join public.portal_members m on m.id=n.author_id where public.portal_notice_can_read(n.scope,n.team_id));
end $$;
create or replace function public.portal_notice_save(p_id uuid,p_scope text,p_title text,p_body text,p_links text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare n public.portal_internal_notices%rowtype; tid text; rid uuid;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 이용할 수 있어요.' using errcode='42501'; end if;
 tid:=case when p_scope='team' then public.portal_my_team() else null end;
 if not public.portal_notice_can_write(p_scope,tid) then raise exception '해당 공지 작성 권한이 없어요.' using errcode='42501'; end if;
 if p_title is null or char_length(btrim(p_title)) not between 1 and 180 or p_body is null or char_length(btrim(p_body)) not between 1 and 15000 then raise exception '제목과 내용을 확인해 주세요.'; end if;
 if cardinality(coalesce(p_links,'{}'))>8 or exists(select 1 from unnest(coalesce(p_links,'{}')) x where x is null or length(x)>2000 or x!~*'^https?://[^[:space:]]+$') then raise exception '자료 링크를 확인해 주세요.'; end if;
 if p_id is null then insert into public.portal_internal_notices(scope,team_id,author_id,title,body,links) values(p_scope,tid,auth.uid(),btrim(p_title),btrim(p_body),coalesce(p_links,'{}')) returning id into rid;
 else select * into n from public.portal_internal_notices where id=p_id for update;
 if not found or n.author_id<>auth.uid() or n.scope<>p_scope or n.team_id is distinct from tid then raise exception '본인이 작성한 공지만 수정할 수 있어요.' using errcode='42501'; end if;
 update public.portal_internal_notices set title=btrim(p_title),body=btrim(p_body),links=coalesce(p_links,'{}'),updated_at=now() where id=p_id;rid:=p_id;end if;
 return rid;
end $$;
create or replace function public.portal_notice_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 delete from public.portal_internal_notices where id=p_id and author_id=auth.uid() and public.portal_notice_can_write(scope,team_id);
 if not found then raise exception '공지 삭제 권한이 없어요.' using errcode='42501'; end if;return true;
end $$;
-- Attendance session roster is frozen at the time the meeting opens.
create table public.portal_attendance_sessions(
 id uuid primary key default gen_random_uuid(), scope text not null,
 team_id text references public.portal_teams(id),title text not null check(char_length(btrim(title)) between 1 and 180),
 created_by uuid not null references public.portal_members(id), code char(4) not null check(code~'^[0-9]{4}$'),
 started_at timestamptz not null default now(),expires_at timestamptz not null,closed_at timestamptz,
 check(expires_at>started_at),check((scope='all' and team_id is null) or (scope='team' and team_id is not null))
);
create index portal_attendance_scope_started on public.portal_attendance_sessions(scope,team_id,started_at desc);
create table public.portal_attendance_roster(
 session_id uuid not null references public.portal_attendance_sessions(id) on delete cascade,
 member_id uuid not null references public.portal_members(id),member_name text not null,team_id text not null,
 checked_at timestamptz,failed_attempts int not null default 0 check(failed_attempts>=0),
 primary key(session_id,member_id)
);
alter table public.portal_attendance_sessions enable row level security;
alter table public.portal_attendance_roster enable row level security;
revoke all on public.portal_attendance_sessions,public.portal_attendance_roster from public,anon,authenticated;
create or replace function public.portal_attendance_can_manage(p_scope text,p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and (public.portal_is_officer() or (
 p_scope='team' and p_team=public.portal_my_team() and exists(select 1 from public.portal_members where id=auth.uid() and job_title in ('team_lead','deputy_lead'))));
$$;
create or replace function public.portal_attendance_start(p_scope text,p_team text,p_title text,p_minutes int)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; pin text; at_time timestamptz:=clock_timestamp();
begin
 if p_scope not in ('all','team') or p_scope is null or (p_scope='all' and p_team is not null) or (p_scope='team' and (p_team is null or not exists(select 1 from public.portal_teams where id=p_team and id not in ('chair','vice')))) then raise exception '회의 구분을 확인해 주세요.'; end if;
 if not public.portal_attendance_can_manage(p_scope,p_team) then raise exception '회의 출석 시작 권한이 없어요.' using errcode='42501'; end if;
 if p_title is null or char_length(btrim(p_title)) not between 1 and 180 or p_minutes not in (5,10,15) or p_minutes is null then raise exception '회의 이름과 인증 시간을 확인해 주세요.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('efwork-attendance:'||p_scope||':'||coalesce(p_team,''),0));
 if exists(select 1 from public.portal_attendance_sessions where scope=p_scope and team_id is not distinct from p_team and closed_at is null and expires_at>clock_timestamp()) then raise exception '이미 진행 중인 출석이 있어요. 먼저 종료하거나 만료를 기다려 주세요.'; end if;
 pin:=(1000+((('x'||substr(replace(gen_random_uuid()::text,'-',''),1,7))::bit(28)::int)%9000))::text;
 insert into public.portal_attendance_sessions(scope,team_id,title,created_by,code,started_at,expires_at)
 values(p_scope,p_team,btrim(p_title),auth.uid(),pin,at_time,at_time+make_interval(mins=>p_minutes)) returning id into rid;
 insert into public.portal_attendance_roster(session_id,member_id,member_name,team_id)
 select rid,m.id,m.name,m.team_id from public.portal_members m where m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())
 and (p_scope='all' or public.portal_request_team_member(m.team_id,p_team));
 return rid;
end $$;
create or replace function public.portal_attendance_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'scope',s.scope,'team_id',s.team_id,'title',s.title,'created_by',s.created_by,'started_at',s.started_at,'expires_at',s.expires_at,'closed_at',s.closed_at,'open',s.closed_at is null and s.expires_at>now(),'eligible',r.member_id is not null,'checked_at',r.checked_at,'manage',public.portal_attendance_can_manage(s.scope,s.team_id)) order by s.started_at desc),'[]')
 from (select a.* from public.portal_attendance_sessions a where public.portal_attendance_can_manage(a.scope,a.team_id) or exists(select 1 from public.portal_attendance_roster rr where rr.session_id=a.id and rr.member_id=auth.uid()) order by a.started_at desc limit 180) s
 left join public.portal_attendance_roster r on r.session_id=s.id and r.member_id=auth.uid());
end $$;
create or replace function public.portal_attendance_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype; roster jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select * into s from public.portal_attendance_sessions where id=p_id;
 if not found or not public.portal_attendance_can_manage(s.scope,s.team_id) then raise exception '출석 관리 권한이 없어요.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('member_id',member_id,'name',member_name,'team_id',team_id,'checked_at',checked_at) order by team_id,member_name),'[]') into roster from public.portal_attendance_roster where session_id=p_id;
 return jsonb_build_object('id',s.id,'title',s.title,'scope',s.scope,'team_id',s.team_id,'started_at',s.started_at,'expires_at',s.expires_at,'closed_at',s.closed_at,'open',s.closed_at is null and s.expires_at>now(),'code',case when s.closed_at is null and s.expires_at>now() then s.code else null end,'roster',roster);
end $$;
create or replace function public.portal_attendance_check(p_id uuid,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype; r public.portal_attendance_roster%rowtype; checked timestamptz;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select * into s from public.portal_attendance_sessions where id=p_id for share;
 if not found then raise exception '출석을 찾을 수 없어요.' using errcode='42501'; end if;
 select * into r from public.portal_attendance_roster where session_id=p_id and member_id=auth.uid() for update;
 if not found then raise exception '해당 회의의 출석 대상이 아니에요.' using errcode='42501'; end if;
 if r.checked_at is not null then return jsonb_build_object('status','already','checked_at',r.checked_at); end if;
 if s.closed_at is not null or s.expires_at<=clock_timestamp() then return jsonb_build_object('status','closed'); end if;
 if r.failed_attempts>=5 then return jsonb_build_object('status','locked','remaining',0); end if;
 if p_code is null or p_code !~ '^[0-9]{4}$' then return jsonb_build_object('status','format'); end if;
 if s.code::text<>p_code then update public.portal_attendance_roster set failed_attempts=failed_attempts+1 where session_id=p_id and member_id=auth.uid(); return jsonb_build_object('status','wrong','remaining',4-r.failed_attempts); end if;
 checked:=clock_timestamp();update public.portal_attendance_roster set checked_at=checked where session_id=p_id and member_id=auth.uid();
 return jsonb_build_object('status','ok','checked_at',checked);
end $$;
create or replace function public.portal_attendance_close(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype;
begin
 select * into s from public.portal_attendance_sessions where id=p_id for update;
 if not found or not public.portal_attendance_can_manage(s.scope,s.team_id) then raise exception '출석 종료 권한이 없어요.' using errcode='42501'; end if;
 update public.portal_attendance_sessions set closed_at=coalesce(closed_at,clock_timestamp()) where id=p_id; return true;
end $$;
-- Restrict helper execution and expose only authenticated application RPCs.
revoke execute on function public.portal_is_officer(),public.portal_is_leadership_task_member(),public.portal_notification_record_allowed(uuid),public.portal_notice_can_read(text,text),public.portal_notice_can_write(text,text),public.portal_attendance_can_manage(text,text) from public,anon;
grant execute on function public.portal_is_officer(),public.portal_is_leadership_task_member(),public.portal_notification_record_allowed(uuid) to authenticated;
revoke execute on function public.portal_leadership_task_guard(),public.portal_leadership_notification_guard() from public,anon,authenticated;
revoke execute on function public.portal_notice_list(),public.portal_notice_save(uuid,text,text,text,text[]),public.portal_notice_delete(uuid),public.portal_attendance_start(text,text,text,int),public.portal_attendance_list(),public.portal_attendance_detail(uuid),public.portal_attendance_check(uuid,text),public.portal_attendance_close(uuid) from public,anon;
grant execute on function public.portal_notice_list(),public.portal_notice_save(uuid,text,text,text,text[]),public.portal_notice_delete(uuid),public.portal_attendance_start(text,text,text,int),public.portal_attendance_list(),public.portal_attendance_detail(uuid),public.portal_attendance_check(uuid,text),public.portal_attendance_close(uuid) to authenticated;
notify pgrst,'reload schema';
commit;

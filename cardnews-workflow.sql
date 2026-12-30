-- EFWork card-news production workflow. General requests remain unchanged.
begin;
alter table public.portal_records add column if not exists is_cardnews boolean not null default false;
alter table public.portal_records drop constraint if exists portal_records_check;
alter table public.portal_records add constraint portal_records_check check (
 (kind='request' and target_team_id is not null and (target_team_id<>team_id or is_cardnews))
 or (kind<>'request' and target_team_id is null and not is_cardnews)
);
create table if not exists public.portal_cardnews_projects (
 record_id uuid primary key references public.portal_records(id) on delete cascade,
 stage text not null default 'brief' check(stage in ('brief','production','feedback','revision','complete','uploaded','cancelled')),
 brief jsonb not null default '{}'::jsonb,
 brief_links text[] not null default '{}',
 draft_links text[] not null default '{}',
 final_links text[] not null default '{}',
 version integer not null default 0 check(version>=0),
 upload_status text not null default 'undecided' check(upload_status in ('undecided','pending','scheduled','not_required','uploaded')),
 upload_plan_at timestamptz,
 upload_channel text not null default '',
 upload_links text[] not null default '{}',
 uploaded_at timestamptz,
 updated_at timestamptz not null default now()
);
create table if not exists public.portal_cardnews_history (
 id bigint generated always as identity primary key,
 record_id uuid not null references public.portal_cardnews_projects(record_id) on delete cascade,
 actor_id uuid references public.portal_members(id) on delete set null,
 action text not null,
 from_stage text,
 to_stage text not null,
 note text not null default '',
 links text[] not null default '{}',
 version integer not null default 0,
 created_at timestamptz not null default now()
);
create index if not exists portal_cardnews_history_record_idx on public.portal_cardnews_history(record_id,id);
alter table public.portal_cardnews_projects enable row level security;
alter table public.portal_cardnews_history enable row level security;
revoke all on public.portal_cardnews_projects,public.portal_cardnews_history from public,anon,authenticated;
alter table public.portal_notifications drop constraint if exists portal_notifications_event_type_check;
alter table public.portal_notifications add constraint portal_notifications_event_type_check check(event_type in (
 'tag','review','approved','team_request','assignment','accepted','room_approved','room_rejected','room_cancelled',
 'cardnews_requested','cardnews_assigned','cardnews_production','cardnews_feedback','cardnews_revision','cardnews_complete',
 'cardnews_upload','cardnews_updated','cardnews_cancelled','cardnews_comment'
));

-- Preserve the ordinary request policy, but delegate card-news writes to its own guard.
create or replace function public.portal_request_write_guard()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.kind<>'request' or new.is_cardnews then return new; end if;
 if tg_op='INSERT' then
  if new.target_team_id is null or public.portal_request_team_member(new.team_id,new.target_team_id) then
   raise exception '다른 요청받을 팀을 선택해 주세요';
  end if;
  if new.assignee_id is not null and current_user='authenticated' then raise exception '등록 후 담당자를 배정해 주세요'; end if;
 elsif current_user='authenticated' then
  if old.kind<>'request' or new.assignee_id is distinct from old.assignee_id then raise exception '담당 수락 또는 배정 기능을 사용해 주세요'; end if;
  if not public.portal_is_admin() and old.team_id is distinct from public.portal_my_team() then
   if not public.portal_request_team_member(public.portal_my_team(),old.target_team_id) or
      (to_jsonb(new)-array['status','result_url','result_links','updated_at']) is distinct from
      (to_jsonb(old)-array['status','result_url','result_links','updated_at']) then
    raise exception '요청받은 팀은 결과와 상태만 수정할 수 있어요';
   end if;
  end if;
 end if;
 return new;
end $$;
create or replace function public.portal_cardnews_record_guard()
returns trigger language plpgsql set search_path='' as $$
declare is_project boolean;
begin
 if tg_op='DELETE' then is_project:=old.is_cardnews;
 elsif tg_op='INSERT' then is_project:=new.is_cardnews;
 else is_project:=old.is_cardnews or new.is_cardnews;
 end if;
 if is_project and (current_user in ('authenticated','anon') or current_setting('efwork.cardnews_write',true) is distinct from 'on') then
  raise exception '카드뉴스는 전용 제작 작업공간에서 변경해 주세요.' using errcode='42501';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
drop trigger if exists portal_cardnews_record_guard on public.portal_records;
create trigger portal_cardnews_record_guard before insert or update or delete on public.portal_records
 for each row execute function public.portal_cardnews_record_guard();

-- Existing request notices retain their behavior; card-news requests get a distinct label.
create or replace function public.portal_notify_team_request()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if new.kind<>'request' or new.target_team_id is null then return new; end if;
 if tg_op='INSERT' or (tg_op='UPDATE' and old.target_team_id is distinct from new.target_team_id) then
  insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
  select m.id,actor,new.id,case when new.is_cardnews then 'cardnews_requested' else 'team_request' end
  from public.portal_members m where public.portal_request_team_member(m.team_id,new.target_team_id)
   and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())
   and m.id is distinct from actor;
 end if;
 return new;
end $$;

create or replace function public.portal_cardnews_permissions(r public.portal_records)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 m public.portal_members%rowtype;
 officer boolean;
 lead boolean;
 request_side boolean;
 produce_side boolean;
 produce_lead boolean;
 request_owner boolean;
begin
 select * into m from public.portal_members where id=auth.uid();
 if not found or not public.portal_is_member() then
  return jsonb_build_object('participant',false,'requester',false,'received',false,'assign',false,'produce',false,'review',false,'upload',false);
 end if;
 officer:=m.job_title in ('chair','vice');
 lead:=m.job_title in ('team_lead','deputy_lead','part_lead');
 request_side:=r.created_by=m.id or m.team_id=r.team_id or (lead and exists(select 1 from public.portal_teams t where t.id=r.team_id and t.parent_id=m.team_id));
 produce_side:=public.portal_request_team_member(m.team_id,r.target_team_id) or (lead and exists(select 1 from public.portal_teams t where t.id=r.target_team_id and t.parent_id=m.team_id));
 produce_lead:=officer or (produce_side and lead);
 request_owner:=officer or r.created_by=m.id or (request_side and lead);
 return jsonb_build_object(
  'participant',officer or request_side or produce_side,
  'requester',request_side,'received',produce_side,
  'assign',produce_lead,
  'accept',public.portal_request_team_member(m.team_id,r.target_team_id) and (r.assignee_id is null or r.assignee_id=m.id),
  'produce',officer or (produce_side and (produce_lead or r.assignee_id=m.id)),
  'review',request_owner,'feedback',officer or request_side,
  'upload',request_owner or (produce_side and (produce_lead or r.assignee_id=m.id))
 );
end $$;
create or replace function public.portal_cardnews_validate_links(links text[])
returns boolean language sql immutable set search_path='' as $$
 select cardinality(coalesce(links,'{}'::text[]))<=12 and not exists(
  select 1 from unnest(coalesce(links,'{}'::text[])) v where v is null or char_length(v)>2000 or v!~*'^https?://[^[:space:]]+$'
 )
$$;
create or replace function public.portal_cardnews_notice(p_id uuid,p_event text,p_recipients uuid[])
returns void language sql set search_path='' as $$
 insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
 select distinct m.id,auth.uid(),p_id,p_event from public.portal_members m
 where m.id=any(coalesce(p_recipients,'{}'::uuid[])) and m.id is distinct from auth.uid()
 and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())
$$;
create or replace function public.portal_cardnews_summary(r public.portal_records,p public.portal_cardnews_projects)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',r.id,'title',r.title,'team_id',r.team_id,'target_team_id',r.target_team_id,
 'created_by',r.created_by,'assignee_id',r.assignee_id,'priority',r.priority,'due_on',r.due_on,
 'created_at',r.created_at,'updated_at',p.updated_at,'stage',p.stage,'version',p.version,
 'upload_status',p.upload_status,'upload_plan_at',p.upload_plan_at,'uploaded_at',p.uploaded_at,
 'permissions',public.portal_cardnews_permissions(r))
$$;
create or replace function public.portal_cardnews_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(public.portal_cardnews_summary(r,p) order by p.updated_at desc,r.id),'[]'::jsonb) into result
 from public.portal_cardnews_projects p join public.portal_records r on r.id=p.record_id and r.is_cardnews;
 return result;
end $$;
create or replace function public.portal_cardnews_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.portal_records%rowtype; p public.portal_cardnews_projects%rowtype; perms jsonb; result jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select * into r from public.portal_records where id=p_id and is_cardnews;
 if not found then return null; end if;
 select * into p from public.portal_cardnews_projects where record_id=p_id;
 if not found then return null; end if;
 perms:=public.portal_cardnews_permissions(r);result:=public.portal_cardnews_summary(r,p);
 if (perms->>'participant')::boolean then
  result:=result||jsonb_build_object('brief',p.brief,'brief_links',p.brief_links,'draft_links',p.draft_links,'final_links',p.final_links,
    'upload_channel',p.upload_channel,'upload_links',p.upload_links,'history',coalesce((
    select jsonb_agg(jsonb_build_object('id',h.id,'actor_id',h.actor_id,'actor_name',(select m.name from public.portal_members m where m.id=h.actor_id),
    'action',h.action,'from_stage',h.from_stage,'to_stage',h.to_stage,'note',h.note,'links',h.links,'version',h.version,'created_at',h.created_at) order by h.id)
    from public.portal_cardnews_history h where h.record_id=p_id
   ),'[]'::jsonb));
 end if;
 return result;
end $$;

create or replace function public.portal_cardnews_save(p_id uuid,p_title text,p_target text,p_priority text,p_due date,p_brief jsonb,
 p_links text[],p_upload_status text,p_upload_at timestamptz,p_channel text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); rid uuid; r public.portal_records%rowtype; p public.portal_cardnews_projects%rowtype; creating boolean:=p_id is null; recipients uuid[];
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 if p_title is null or char_length(btrim(p_title)) not between 1 and 180 then raise exception '카드뉴스 제목을 입력해 주세요.'; end if;
 if p_target is null or p_target not in ('pr','design','media','promotion') then raise exception '홍보·디자인팀의 제작 대상을 선택해 주세요.'; end if;
 if p_priority is null or p_priority not in ('low','normal','high') then raise exception '우선순위를 확인해 주세요.'; end if;
 if p_brief is null or jsonb_typeof(p_brief)<>'object' or char_length(p_brief::text)>25000 or
  btrim(coalesce(p_brief->>'objective',''))='' or btrim(coalesce(p_brief->>'copy',''))='' then
  raise exception '제작 목적과 카드별 구성·본문을 작성해 주세요.'; end if;
 if not public.portal_cardnews_validate_links(p_links) then raise exception '자료 링크는 http 또는 https 주소를 최대 12개까지 입력해 주세요.'; end if;
 if p_upload_status is null or p_upload_status not in ('undecided','pending','scheduled','not_required') then raise exception '업로드 계획을 선택해 주세요.'; end if;
 if p_upload_status='scheduled' and p_upload_at is null then raise exception '예정된 업로드 시간을 입력해 주세요.'; end if;
 if char_length(coalesce(p_channel,''))>200 then raise exception '게시 채널은 200자 이내로 작성해 주세요.'; end if;
 perform set_config('efwork.cardnews_write','on',true);
 if creating then
  insert into public.portal_records(kind,is_cardnews,title,team_id,target_team_id,created_by,status,priority,due_on)
  values('request',true,btrim(p_title),public.portal_my_team(),p_target,actor,'todo',p_priority,p_due) returning id into rid;
  insert into public.portal_cardnews_projects(record_id,brief,brief_links,upload_status,upload_plan_at,upload_channel)
  values(rid,p_brief,coalesce(p_links,'{}'),p_upload_status,case when p_upload_status='not_required' then null else p_upload_at end,btrim(coalesce(p_channel,'')));
  insert into public.portal_cardnews_history(record_id,actor_id,action,to_stage,note,links)
  values(rid,actor,'created','brief','기획안을 전달했습니다.',coalesce(p_links,'{}'));
 else
  select * into r from public.portal_records where id=p_id and is_cardnews for update;
  if not found then raise exception '카드뉴스를 찾을 수 없어요.'; end if;
  select * into p from public.portal_cardnews_projects where record_id=p_id for update;
  if p.stage<>'brief' or not coalesce((public.portal_cardnews_permissions(r)->>'review')::boolean,false) then raise exception '제작 시작 전 신청자나 요청 팀 책임자만 기획안을 수정할 수 있어요.' using errcode='42501'; end if;
  if p_target is distinct from r.target_team_id then raise exception '기획안 수정 시 제작 대상 팀은 변경할 수 없어요.'; end if;
  rid:=p_id;
  update public.portal_records set title=btrim(p_title),priority=p_priority,due_on=p_due where id=rid;
  update public.portal_cardnews_projects set brief=p_brief,brief_links=coalesce(p_links,'{}'),upload_status=p_upload_status,
   upload_plan_at=case when p_upload_status='not_required' then null else p_upload_at end,upload_channel=btrim(coalesce(p_channel,'')),updated_at=now() where record_id=rid;
  insert into public.portal_cardnews_history(record_id,actor_id,action,from_stage,to_stage,note,links)
  values(rid,actor,'edited','brief','brief','기획안을 수정했습니다.',coalesce(p_links,'{}'));
  select array_agg(m.id) into recipients from public.portal_members m where public.portal_request_team_member(m.team_id,r.target_team_id);
  perform public.portal_cardnews_notice(rid,'cardnews_updated',recipients);
 end if;
 perform set_config('efwork.cardnews_write','off',true);
 return rid;
end $$;

create or replace function public.portal_cardnews_action(p_id uuid,p_action text,p_expected_stage text,p_expected_version integer,
 p_note text default '',p_links text[] default '{}',p_member uuid default null,p_upload_status text default null,
 p_upload_at timestamptz default null,p_channel text default '')
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.portal_records%rowtype; p public.portal_cardnews_projects%rowtype; perms jsonb; actor uuid:=auth.uid();
 next_stage text; next_version integer; next_assignee uuid; next_status text; next_progress integer; ev text; notice_to uuid[];
 note text:=btrim(coalesce(p_note,'')); links text[]:=coalesce(p_links,'{}'); reviewer_ids uuid[];
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요.' using errcode='42501'; end if;
 select * into r from public.portal_records where id=p_id and is_cardnews for update;
 if not found then raise exception '카드뉴스를 찾을 수 없어요.'; end if;
 select * into p from public.portal_cardnews_projects where record_id=p_id for update;
 if not found then raise exception '제작 프로젝트를 찾을 수 없어요.'; end if;
 perms:=public.portal_cardnews_permissions(r);
 if not coalesce((perms->>'participant')::boolean,false) then raise exception '관련 팀 위원만 변경할 수 있어요.' using errcode='42501'; end if;
 if p.stage is distinct from p_expected_stage or p.version is distinct from p_expected_version then raise exception '다른 위원이 상태를 변경했어요. 상세 화면을 다시 열어 주세요.'; end if;
 if p.stage='cancelled' then raise exception '취소된 제작 요청이에요.'; end if;
 if char_length(note)>8000 or not public.portal_cardnews_validate_links(links) then raise exception '내용 또는 자료 링크를 확인해 주세요.'; end if;
 next_stage:=p.stage;next_version:=p.version;next_assignee:=r.assignee_id;
 select coalesce(array_agg(m.id),'{}'::uuid[]) into reviewer_ids from public.portal_members m
 where m.team_id=r.team_id and m.job_title in ('team_lead','deputy_lead','part_lead');
 perform set_config('efwork.cardnews_write','on',true);
 case p_action
 when 'assign' then
  if p.stage not in ('brief','production','feedback','revision') or not coalesce((perms->>'assign')::boolean,false) then raise exception '제작 팀 책임자만 담당자를 배정할 수 있어요.' using errcode='42501'; end if;
  if p_member is null or not exists(select 1 from public.portal_members m where m.id=p_member and public.portal_request_team_member(m.team_id,r.target_team_id) and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())) then
   raise exception '제작 대상 팀의 활성 위원을 선택해 주세요.'; end if;
  next_assignee:=p_member;ev:='cardnews_assigned';notice_to:=array[p_member,r.created_by];if note='' then note:='제작 담당자를 배정했습니다.';end if;
 when 'start' then
  if p.stage<>'brief' then raise exception '기획안 전달 단계에서만 제작을 시작할 수 있어요.'; end if;
  if r.assignee_id is null and coalesce((perms->>'accept')::boolean,false) then next_assignee:=actor;
  elsif r.assignee_id is null then raise exception '먼저 제작 담당자를 배정해 주세요.';
  elsif not coalesce((perms->>'produce')::boolean,false) then raise exception '제작 담당자 또는 책임자만 시작할 수 있어요.' using errcode='42501'; end if;
  next_stage:='production';ev:='cardnews_production';notice_to:=array[r.created_by,next_assignee];if note='' then note:='카드뉴스 제작을 시작했습니다.';end if;
 when 'draft' then
  if p.stage not in ('production','revision') or not coalesce((perms->>'produce')::boolean,false) then raise exception '현재 제작 담당자 또는 책임자만 시안을 전달할 수 있어요.' using errcode='42501'; end if;
  if cardinality(links)=0 then raise exception '검토할 시안 링크를 하나 이상 첨부해 주세요.'; end if;
  next_stage:='feedback';next_version:=p.version+1;p.draft_links:=links;ev:='cardnews_feedback';notice_to:=array[r.created_by]||reviewer_ids;if note='' then note:='새 시안을 전달하고 피드백을 요청했습니다.';end if;
 when 'revision' then
  if p.stage<>'feedback' or not coalesce((perms->>'feedback')::boolean,false) then raise exception '요청 팀이 시안을 검토한 후 수정 요청할 수 있어요.' using errcode='42501'; end if;
  if note='' then raise exception '수정이 필요한 내용을 구체적으로 적어 주세요.'; end if;
  next_stage:='revision';ev:='cardnews_revision';notice_to:=array[r.assignee_id,r.created_by];
 when 'approve' then
  if p.stage<>'feedback' or not coalesce((perms->>'review')::boolean,false) then raise exception '기획안 신청자 또는 요청 팀 책임자만 최종 승인할 수 있어요.' using errcode='42501'; end if;
  next_stage:='complete';p.final_links:=case when cardinality(links)>0 then links else p.draft_links end;
  ev:='cardnews_complete';notice_to:=array[r.assignee_id,r.created_by];if note='' then note:='시안을 최종 승인하고 제작을 완료했습니다.';end if;
 when 'upload' then
  if p.stage not in ('complete','uploaded') or not coalesce((perms->>'upload')::boolean,false) then raise exception '제작 완료 후 신청자 또는 제작 담당자가 업로드 상태를 관리할 수 있어요.' using errcode='42501'; end if;
  if p_upload_status is null or p_upload_status not in ('undecided','pending','scheduled','not_required','uploaded') then raise exception '업로드 상태를 선택해 주세요.'; end if;
  if p_upload_status in ('scheduled','uploaded') and p_upload_at is null then raise exception '업로드 일시를 입력해 주세요.'; end if;
  if p_upload_status='uploaded' and p_upload_at>now()+interval '5 minutes' then raise exception '실제 업로드 일시는 현재보다 미래일 수 없어요.'; end if;
  if p_upload_status='uploaded' and btrim(coalesce(p_channel,''))='' then raise exception '업로드한 채널을 입력해 주세요.'; end if;
  if char_length(coalesce(p_channel,''))>200 then raise exception '게시 채널을 확인해 주세요.'; end if;
  if p.stage='uploaded' and p_upload_status<>'uploaded' and note='' then raise exception '업로드 완료 상태를 변경하는 사유를 작성해 주세요.'; end if;
  p.upload_status:=p_upload_status;p.upload_channel:=btrim(coalesce(p_channel,''));
  p.upload_plan_at:=case when p_upload_status='scheduled' then p_upload_at when p_upload_status in ('undecided','not_required') then null else p.upload_plan_at end;
  p.uploaded_at:=case when p_upload_status='uploaded' then p_upload_at else null end;
  p.upload_links:=case when p_upload_status='uploaded' then links else '{}'::text[] end;
  next_stage:=case when p_upload_status='uploaded' then 'uploaded' else 'complete' end;
  ev:='cardnews_upload';notice_to:=array[r.assignee_id,r.created_by];if note='' then note:='업로드 진행 상태를 업데이트했습니다.';end if;
 when 'cancel' then
  if p.stage not in ('brief','production','feedback','revision','complete') or not coalesce((perms->>'review')::boolean,false) or note='' then raise exception '요청 팀 책임자가 취소 사유를 작성해 취소할 수 있어요.' using errcode='42501'; end if;
  next_stage:='cancelled';ev:='cardnews_cancelled';notice_to:=array[r.assignee_id,r.created_by];
  if r.assignee_id is null then select coalesce(array_agg(m.id),'{}'::uuid[])||notice_to into notice_to from public.portal_members m where public.portal_request_team_member(m.team_id,r.target_team_id);end if;
 when 'comment' then
  if note='' and cardinality(links)=0 then raise exception '댓글 또는 자료 링크를 입력해 주세요.'; end if;
  ev:='cardnews_comment';notice_to:=array[r.assignee_id,r.created_by];
 else raise exception '지원하지 않는 제작 작업이에요.';
 end case;
 next_status:=case when next_stage='brief' then 'todo' when next_stage='feedback' then 'review' when next_stage='cancelled' then 'cancelled' when next_stage='uploaded' or (next_stage='complete' and p.upload_status='not_required') then 'done' else 'doing' end;
 next_progress:=case next_stage when 'brief' then 0 when 'production' then 25 when 'feedback' then 50 when 'revision' then 65 when 'complete' then 100 when 'uploaded' then 100 else r.progress end;
 update public.portal_records set assignee_id=next_assignee,status=next_status,progress=next_progress where id=p_id;
 update public.portal_cardnews_projects set stage=next_stage,version=next_version,draft_links=p.draft_links,final_links=p.final_links,
 upload_status=p.upload_status,upload_plan_at=p.upload_plan_at,upload_channel=p.upload_channel,upload_links=p.upload_links,uploaded_at=p.uploaded_at,updated_at=now() where record_id=p_id;
 insert into public.portal_cardnews_history(record_id,actor_id,action,from_stage,to_stage,note,links,version)
 values(p_id,actor,p_action,p.stage,next_stage,note,case when p_action='approve' then p.final_links else links end,next_version);
 perform public.portal_cardnews_notice(p_id,ev,notice_to);
 perform set_config('efwork.cardnews_write','off',true);
 return p_id;
end $$;
revoke execute on function public.portal_cardnews_permissions(public.portal_records),public.portal_cardnews_validate_links(text[]),public.portal_cardnews_notice(uuid,text,uuid[]),public.portal_cardnews_summary(public.portal_records,public.portal_cardnews_projects) from public,anon,authenticated;
revoke execute on function public.portal_cardnews_overview(),public.portal_cardnews_get(uuid),public.portal_cardnews_save(uuid,text,text,text,date,jsonb,text[],text,timestamptz,text),public.portal_cardnews_action(uuid,text,text,integer,text,text[],uuid,text,timestamptz,text) from public,anon;
grant execute on function public.portal_cardnews_overview(),public.portal_cardnews_get(uuid),public.portal_cardnews_save(uuid,text,text,text,date,jsonb,text[],text,timestamptz,text),public.portal_cardnews_action(uuid,text,text,integer,text,text[],uuid,text,timestamptz,text) to authenticated;
notify pgrst,'reload schema';
commit;

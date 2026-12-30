-- Parent promotion membership: directly assigned team leaders + all three parts.

begin;

CREATE OR REPLACE FUNCTION public.portal_validate_member_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare unit text;
begin
 select unit_type into unit from public.portal_teams where id=new.team_id;
 if unit='part' and new.job_title in ('part_lead','part_member') then return new; end if;
 if unit in ('team','parent') and new.job_title in ('team_lead','deputy_lead','team_member') then return new; end if;
 if unit='leadership' and ((new.team_id='chair' and new.job_title='chair') or (new.team_id='vice' and new.job_title='vice')) then return new; end if;
 raise exception '소속에 맞는 직책을 선택해 주세요.';
end $function$;

CREATE OR REPLACE FUNCTION public.portal_can_view_entry(p_kind text, p_scope text, p_team text, p_tags text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select public.portal_is_member() and exists (
 select 1 from public.portal_members m where m.id=auth.uid() and (
 m.job_title in ('chair','vice') or case
 when p_kind='task' and p_scope='leaders' then m.job_title='team_lead'
 when p_kind='task' then public.portal_request_team_member(m.team_id,p_team)
 when p_kind='meeting' then case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
 else m.team_id=any(p_tags) or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=any(p_tags)) end
 when p_kind in ('schedule','room') then case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
 else p_scope='all' or p_scope=m.team_id or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=p_scope) end
 else true end
 ));
$function$;

-- Shared team tasks can be created and edited by inherited members;
-- part-private and unrelated team tasks stay under the existing policy.
alter policy portal_record_insert on public.portal_records with check (
 public.portal_is_member() and created_by=auth.uid()
 and (public.portal_is_admin() or team_id=public.portal_my_team() or (kind='task' and public.portal_request_team_member(public.portal_my_team(),team_id)))
 and public.portal_can_view_entry(kind,calendar_scope,team_id,meeting_team_ids)
 and (kind<>'schedule' or public.portal_can_manage_calendar())
);
alter policy portal_record_update on public.portal_records using (
 public.portal_is_member() and public.portal_can_view_calendar_scope(calendar_scope)
 and ((kind='schedule' and public.portal_can_manage_calendar()) or
 (kind<>'schedule' and (public.portal_is_admin() or team_id=public.portal_my_team() or
 (kind='task' and public.portal_request_team_member(public.portal_my_team(),team_id)) or
 (kind='request' and public.portal_request_team_member(public.portal_my_team(),target_team_id)))))
) with check (
 public.portal_is_member() and public.portal_can_view_calendar_scope(calendar_scope)
 and ((kind='schedule' and public.portal_can_manage_calendar()) or
 (kind<>'schedule' and (public.portal_is_admin() or team_id=public.portal_my_team() or
 (kind='task' and public.portal_request_team_member(public.portal_my_team(),team_id)) or
 (kind='request' and public.portal_request_team_member(public.portal_my_team(),target_team_id)))))
);

CREATE OR REPLACE FUNCTION public.portal_review_task(p_id uuid, p_status text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.portal_records%rowtype; m public.portal_members%rowtype;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요' using errcode='42501'; end if;
 select * into m from public.portal_members where id=auth.uid();
 select * into r from public.portal_records where id=p_id for update;
 if not found or r.kind<>'task' or not public.portal_can_view_record(p_id) then raise exception '업무를 찾을 수 없어요' using errcode='42501'; end if;
 if p_status='review' and r.status in ('todo','doing') and (public.portal_request_team_member(m.team_id,r.team_id) or m.job_title in ('chair','vice')) then null;
 elsif p_status in ('done','doing') and r.status='review' and (m.job_title in ('chair','vice') or (m.team_id=r.team_id and m.job_title in ('team_lead','part_lead'))) then null;
 else raise exception '검토 권한 또는 업무 상태를 확인해 주세요'; end if;
 update public.portal_records set status=p_status where id=p_id;return true;
end $function$;

CREATE OR REPLACE FUNCTION public.portal_validate_task_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare actor uuid := auth.uid(); permitted boolean; begin if new.kind <> 'task' then if cardinality(new.tagged_member_ids)>0 then raise exception '업무에만 위원을 태그할 수 있어요'; end if; return new; end if; if exists ( select 1 from unnest(new.tagged_member_ids) x where not exists (select 1 from public.portal_members m where m.id=x and (public.portal_request_team_member(m.team_id,new.team_id) or (new.calendar_scope='leaders' and m.job_title in ('chair','vice','team_lead'))) and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())) ) then raise exception '같은 팀의 활성 위원만 태그할 수 있어요'; end if; if tg_op='INSERT' then if actor is not null and new.status in ('review','done') then raise exception '업무 등록 후 검토를 요청해 주세요'; end if; elsif old.status is distinct from new.status and actor is not null then if new.status='done' then select exists(select 1 from public.portal_members m where m.id=actor and (m.job_title in ('chair','vice') or (m.team_id=new.team_id and m.job_title in ('team_lead','part_lead')))) into permitted; if old.status<>'review' or not permitted then raise exception '팀장 검토 요청 후 팀장만 검토를 완료할 수 있어요'; end if; elsif new.status='review' and old.status in ('done','cancelled') then raise exception '업무를 다시 진행 중으로 변경한 후 검토를 요청해 주세요'; end if; end if; return new; end $function$;

CREATE OR REPLACE FUNCTION public.portal_task_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare actor uuid := auth.uid(); recipient uuid; previous uuid[] := '{}'; current_tags uuid[]; begin if new.kind<>'task' then return new; end if; current_tags := new.tagged_member_ids || case when new.assignee_id is null then '{}'::uuid[] else array[new.assignee_id] end; if tg_op='UPDATE' then previous := old.tagged_member_ids || case when old.assignee_id is null then '{}'::uuid[] else array[old.assignee_id] end; end if; for recipient in select distinct x from unnest(current_tags) x where x is not null and x<>actor and not(x=any(previous)) loop insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type) select recipient,actor,new.id,'tag' where exists(select 1 from public.portal_members m where m.id=recipient and (public.portal_request_team_member(m.team_id,new.team_id) or (new.calendar_scope='leaders' and m.job_title in ('chair','vice','team_lead'))) and m.active); end loop; if tg_op='UPDATE' and old.status is distinct from new.status then if new.status='review' then insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type) select m.id,actor,new.id,'review' from public.portal_members m where m.team_id=new.team_id and m.job_title in ('team_lead','part_lead') and m.active and m.id<>actor; elsif new.status='done' and old.status='review' then insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type) select distinct m.id,actor,new.id,'approved' from public.portal_members m where m.id=any(current_tags || array[new.created_by]) and (public.portal_request_team_member(m.team_id,new.team_id) or (new.calendar_scope='leaders' and m.job_title in ('chair','vice','team_lead'))) and m.active and m.id<>actor; end if; end if; return new; end $function$;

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
 request_side:=r.created_by=m.id or public.portal_request_team_member(m.team_id,r.team_id) or (lead and exists(select 1 from public.portal_teams t where t.id=r.team_id and t.parent_id=m.team_id));
 produce_side:=public.portal_request_team_member(m.team_id,r.target_team_id) or (lead and exists(select 1 from public.portal_teams t where t.id=r.target_team_id and t.parent_id=m.team_id));
 produce_lead:=officer or (produce_side and lead);
 request_owner:=officer or r.created_by=m.id or (lead and (m.team_id=r.team_id or exists(select 1 from public.portal_teams t where t.id=r.team_id and t.parent_id=m.team_id)));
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

notify pgrst,'reload schema';
commit;

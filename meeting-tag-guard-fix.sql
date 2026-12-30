begin;
CREATE OR REPLACE FUNCTION public.portal_validate_task_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare actor uuid := auth.uid(); permitted boolean; begin if new.kind = 'meeting' then return new; end if; if new.kind <> 'task' then if cardinality(new.tagged_member_ids)>0 then raise exception '업무에만 위원을 태그할 수 있어요'; end if; return new; end if; if exists ( select 1 from unnest(new.tagged_member_ids) x where not exists (select 1 from public.portal_members m where m.id=x and (public.portal_request_team_member(m.team_id,new.team_id) or (new.calendar_scope='leaders' and m.job_title in ('chair','vice','team_lead'))) and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())) ) then raise exception '같은 팀의 활성 위원만 태그할 수 있어요'; end if; if tg_op='INSERT' then if actor is not null and new.status in ('review','done') then raise exception '업무 등록 후 검토를 요청해 주세요'; end if; elsif old.status is distinct from new.status and actor is not null then if new.status='done' then select exists(select 1 from public.portal_members m where m.id=actor and (m.job_title in ('chair','vice') or (m.team_id=new.team_id and m.job_title in ('team_lead','part_lead')))) into permitted; if old.status<>'review' or not permitted then raise exception '팀장 검토 요청 후 팀장만 검토를 완료할 수 있어요'; end if; elsif new.status='review' and old.status in ('done','cancelled') then raise exception '업무를 다시 진행 중으로 변경한 후 검토를 요청해 주세요'; end if; end if; return new; end $function$;
commit;

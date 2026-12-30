begin;

-- Optional links in old and new clients can be omitted safely.
alter table public.portal_records
 alter column resource_url drop not null,
 alter column result_url drop not null,
 alter column resource_url set default '',
 alter column result_url set default '';

-- A leadership meeting is private to leadership. Other meetings may include
-- several teams using the existing meeting_team_ids field.
alter table public.portal_records add column if not exists meeting_type text;
update public.portal_records set meeting_type=case when calendar_scope='leaders' then 'leadership' when calendar_scope='all' then 'committee' else 'team' end
 where kind='meeting' and meeting_type is null;
alter table public.portal_records drop constraint if exists portal_meeting_type_check;
alter table public.portal_records add constraint portal_meeting_type_check check (
 (kind='meeting' and meeting_type is not null and meeting_type in ('team','leadership','collaboration','committee'))
 or (kind<>'meeting' and meeting_type is null)
);
create or replace function public.portal_can_view_entry(p_kind text,p_scope text,p_team text,p_tags text[])
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists (
 select 1 from public.portal_members m where m.id=auth.uid() and (
 m.job_title in ('chair','vice') or case
 when p_kind='task' and p_scope='leaders' then m.job_title='team_lead'
 when p_kind='task' then public.portal_request_team_member(m.team_id,p_team)
 when p_kind='meeting' then case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
 else m.team_id=any(coalesce(p_tags,'{}'::text[])) or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=any(coalesce(p_tags,'{}'::text[]))) end
 when p_kind in ('schedule','room') then case when p_scope='leaders' then m.job_title in ('team_lead','part_lead')
 else p_scope='all' or p_scope=m.team_id or exists(select 1 from public.portal_teams t where t.id=m.team_id and t.parent_id=p_scope) end
 else true end
 ));
$$;
CREATE OR REPLACE FUNCTION public.portal_validate_task_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare actor uuid := auth.uid(); permitted boolean; begin if new.kind = 'meeting' then return new; end if; if new.kind <> 'task' then if cardinality(new.tagged_member_ids)>0 then raise exception '업무에만 위원을 태그할 수 있어요'; end if; return new; end if; if exists ( select 1 from unnest(new.tagged_member_ids) x where not exists (select 1 from public.portal_members m where m.id=x and (public.portal_request_team_member(m.team_id,new.team_id) or (new.calendar_scope='leaders' and m.job_title in ('chair','vice','team_lead'))) and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())) ) then raise exception '같은 팀의 활성 위원만 태그할 수 있어요'; end if; if tg_op='INSERT' then if actor is not null and new.status in ('review','done') then raise exception '업무 등록 후 검토를 요청해 주세요'; end if; elsif old.status is distinct from new.status and actor is not null then if new.status='done' then select exists(select 1 from public.portal_members m where m.id=actor and (m.job_title in ('chair','vice') or (m.team_id=new.team_id and m.job_title in ('team_lead','part_lead')))) into permitted; if old.status<>'review' or not permitted then raise exception '팀장 검토 요청 후 팀장만 검토를 완료할 수 있어요'; end if; elsif new.status='review' and old.status in ('done','cancelled') then raise exception '업무를 다시 진행 중으로 변경한 후 검토를 요청해 주세요'; end if; end if; return new; end $function$;

create or replace function public.portal_meeting_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind<>'meeting' then return new; end if;
 if new.meeting_type is null then new.meeting_type:=case when new.calendar_scope='leaders' then 'leadership' when new.calendar_scope='all' then 'committee' else 'team' end; end if;
 if (new.meeting_type='leadership') is distinct from (new.calendar_scope='leaders') then
  raise exception '팀장단 회의의 공개 범위를 확인해 주세요.';
 end if;
 if tg_op='INSERT' and new.meeting_type='leadership' and not public.portal_is_officer() then
  raise exception '위원장과 부위원장만 팀장단 회의를 등록할 수 있어요.' using errcode='42501';
 end if;
 if tg_op='UPDATE' and old.meeting_type is distinct from new.meeting_type and not public.portal_is_officer() then
  raise exception '회의 종류 변경 권한이 없어요.' using errcode='42501';
 end if;
 if exists (select 1 from unnest(coalesce(new.tagged_member_ids,'{}'::uuid[])) x where not exists (
  select 1 from public.portal_members m where m.id=x and m.active and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now())
  and (new.meeting_type='committee' or (new.meeting_type='leadership' and m.job_title in ('chair','vice','team_lead','part_lead'))
   or (new.meeting_type in ('team','collaboration') and exists(select 1 from unnest(coalesce(new.meeting_team_ids,'{}'::text[])) t where public.portal_request_team_member(m.team_id,t))))
 )) then raise exception '회의 대상에 포함된 활성 위원만 태그할 수 있어요.'; end if;
 if new.meeting_type='leadership' and exists (
  select 1 from unnest(coalesce(new.tagged_member_ids,'{}'::uuid[])) x
  where not exists(select 1 from public.portal_members m where m.id=x and m.job_title in ('chair','vice','team_lead','part_lead'))
 ) then raise exception '팀장단 위원만 태그할 수 있어요.'; end if;
 return new;
end $$;
drop trigger if exists portal_meeting_guard on public.portal_records;
create trigger portal_meeting_guard before insert or update on public.portal_records for each row execute function public.portal_meeting_guard();
drop policy if exists portal_leadership_meeting_update on public.portal_records;
create policy portal_leadership_meeting_update on public.portal_records for update to authenticated
 using(kind='meeting' and calendar_scope='leaders' and public.portal_is_officer())
 with check(kind='meeting' and calendar_scope='leaders' and public.portal_is_officer());

-- Reuse the existing notification channel and push delivery for meeting tags.
create or replace function public.portal_meeting_notify()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous uuid[]:='{}'; actor uuid:=auth.uid();
begin
 if new.kind<>'meeting' then return new; end if;
 if tg_op='UPDATE' then previous:=coalesce(old.tagged_member_ids,'{}'); end if;
 insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
 select distinct m.id,actor,new.id,'tag' from public.portal_members m
 where m.id=any(coalesce(new.tagged_member_ids,'{}')) and not(m.id=any(previous))
 and m.id is distinct from actor and m.active and m.removed_at is null
 and (m.suspended_until is null or m.suspended_until<=now())
 and (new.meeting_type<>'leadership' or m.job_title in ('chair','vice','team_lead','part_lead'));
 return new;
end $$;
drop trigger if exists portal_meeting_notify on public.portal_records;
create trigger portal_meeting_notify after insert or update on public.portal_records for each row execute function public.portal_meeting_notify();

-- Private files and named links follow the visibility of the parent post.
create table if not exists public.portal_post_assets (
 id uuid primary key default gen_random_uuid(),
 parent_kind text not null check(parent_kind in ('record','notice','festival')),
 parent_id uuid not null,
 asset_type text not null check(asset_type in ('file','link')),
 title text not null check(length(btrim(title)) between 1 and 240),
 address text not null,
 mime text,
 size_bytes bigint,
 created_by uuid not null default auth.uid() references public.portal_members(id),
 created_at timestamptz not null default now(),
 check((asset_type='link' and address ~* '^https?://[^[:space:]]+$' and length(address)<=2000)
    or (asset_type='file' and address ~ '^(record|notice|festival)/[0-9a-f-]{36}/[0-9a-f-]{36}$' and size_bytes between 1 and 52428800))
);
create index if not exists portal_post_assets_parent on public.portal_post_assets(parent_kind,parent_id,created_at);
create unique index if not exists portal_post_asset_file_path on public.portal_post_assets(address) where asset_type='file';
create or replace function public.portal_asset_access(k text,p uuid,writing boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare r public.portal_records%rowtype; n public.portal_internal_notices%rowtype;
begin
 if not public.portal_is_member() then return false; end if;
 if k='record' then
  select * into r from public.portal_records where id=p;
  if not found or not public.portal_can_view_entry(r.kind,r.calendar_scope,r.team_id,r.meeting_team_ids) then return false; end if;
  if r.is_cardnews then
   return coalesce((public.portal_cardnews_permissions(r)->>'participant')::boolean,false);
  end if;
  if not writing then return true; end if;
  if r.kind='room' then return r.created_by=auth.uid() or public.portal_room_can_manage(); end if;
  if r.kind='task' and r.calendar_scope='leaders' then return public.portal_can_edit_leadership_task(r.created_by,r.assignee_id); end if;
  return r.created_by=auth.uid() or public.portal_is_officer() or
    (r.kind='schedule' and public.portal_can_manage_calendar()) or
    (r.kind<>'schedule' and public.portal_request_team_member(public.portal_my_team(),r.team_id)) or
    (r.kind='request' and public.portal_request_team_member(public.portal_my_team(),r.target_team_id));
 elsif k='notice' then
  select * into n from public.portal_internal_notices where id=p;
  if not found or not public.portal_notice_can_read(n.scope,n.team_id) then return false; end if;
  return not writing or (n.author_id=auth.uid() and public.portal_notice_can_write(n.scope,n.team_id));
 elsif k='festival' then
  return exists(select 1 from public.portal_festival_info where id=p) and (not writing or public.portal_can_manage_reference_info());
 end if;
 return false;
end $$;
create or replace function public.portal_asset_path_access(path text,writing boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 if path !~ '^(record|notice|festival)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
 return public.portal_asset_access(split_part(path,'/',1),split_part(path,'/',2)::uuid,writing);
end $$;
alter table public.portal_post_assets enable row level security;
drop policy if exists portal_asset_read on public.portal_post_assets;
drop policy if exists portal_asset_write on public.portal_post_assets;
drop policy if exists portal_asset_delete on public.portal_post_assets;
create policy portal_asset_read on public.portal_post_assets for select to authenticated using(public.portal_asset_access(parent_kind,parent_id,false));
create policy portal_asset_write on public.portal_post_assets for insert to authenticated with check (
 created_by=auth.uid() and public.portal_asset_access(parent_kind,parent_id,true)
 and (asset_type='link' or (public.portal_asset_path_access(address,true) and split_part(address,'/',1)=parent_kind and split_part(address,'/',2)=parent_id::text))
);
create policy portal_asset_delete on public.portal_post_assets for delete to authenticated using(public.portal_asset_access(parent_kind,parent_id,true));
grant select,insert,delete on public.portal_post_assets to authenticated;
insert into storage.buckets(id,name,public,file_size_limit) values('efwork-post-files','efwork-post-files',false,52428800)
 on conflict(id) do update set public=false,file_size_limit=52428800;
drop policy if exists efwork_files_read on storage.objects;
drop policy if exists efwork_files_insert on storage.objects;
drop policy if exists efwork_files_delete on storage.objects;
create policy efwork_files_read on storage.objects for select to authenticated
 using(bucket_id='efwork-post-files' and public.portal_asset_path_access(name,false));
create policy efwork_files_insert on storage.objects for insert to authenticated
 with check(bucket_id='efwork-post-files' and public.portal_asset_path_access(name,true));
create policy efwork_files_delete on storage.objects for delete to authenticated
 using(bucket_id='efwork-post-files' and public.portal_asset_path_access(name,true));
-- Keep other buckets unaffected while preventing broader policies from
-- exposing files in this bucket.
drop policy if exists efwork_files_restrict_read on storage.objects;
drop policy if exists efwork_files_restrict_write on storage.objects;
drop policy if exists efwork_files_restrict_delete on storage.objects;
create policy efwork_files_restrict_read on storage.objects as restrictive for select to authenticated
 using(bucket_id<>'efwork-post-files' or public.portal_asset_path_access(name,false));
create policy efwork_files_restrict_write on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'efwork-post-files' or public.portal_asset_path_access(name,true));
create policy efwork_files_restrict_delete on storage.objects as restrictive for delete to authenticated
 using(bucket_id<>'efwork-post-files' or public.portal_asset_path_access(name,true));
revoke all on function public.portal_asset_access(text,uuid,boolean),public.portal_asset_path_access(text,boolean) from public,anon;
grant execute on function public.portal_asset_access(text,uuid,boolean),public.portal_asset_path_access(text,boolean) to authenticated;
commit;

begin;
create extension if not exists pg_net with schema extensions;

alter table public.portal_records add column if not exists tagged_member_ids uuid[] not null default '{}';

create table if not exists public.portal_notifications (
 id uuid primary key default gen_random_uuid(),
 recipient_id uuid not null references public.portal_members(id) on delete cascade,
 actor_id uuid references public.portal_members(id) on delete set null,
 record_id uuid not null references public.portal_records(id) on delete cascade,
 event_type text not null check(event_type in ('tag','review','approved')),
 created_at timestamptz not null default now(),
 read_at timestamptz,
 delivered_at timestamptz
);
create index if not exists portal_notifications_recipient on public.portal_notifications(recipient_id,created_at desc);
alter table public.portal_notifications enable row level security;
drop policy if exists portal_notifications_read on public.portal_notifications;
create policy portal_notifications_read on public.portal_notifications for select to authenticated
 using (recipient_id=(select auth.uid()) and (select public.portal_is_member()));
drop policy if exists portal_notifications_read_update on public.portal_notifications;
create policy portal_notifications_read_update on public.portal_notifications for update to authenticated
 using (recipient_id=(select auth.uid()) and (select public.portal_is_member()))
 with check (recipient_id=(select auth.uid()) and (select public.portal_is_member()));
revoke all on public.portal_notifications from anon,authenticated;
grant select on public.portal_notifications to authenticated;
grant update(read_at) on public.portal_notifications to authenticated;
grant all on public.portal_notifications to service_role;

create table if not exists public.portal_push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 member_id uuid not null references public.portal_members(id) on delete cascade,
 endpoint text not null unique,
 subscription jsonb not null,
 updated_at timestamptz not null default now()
);
alter table public.portal_push_subscriptions enable row level security;
drop policy if exists portal_push_own on public.portal_push_subscriptions;
create policy portal_push_own on public.portal_push_subscriptions for all to authenticated
 using (member_id=(select auth.uid()) and (select public.portal_is_member()))
 with check (member_id=(select auth.uid()) and (select public.portal_is_member()));
revoke all on public.portal_push_subscriptions from anon,authenticated;
grant select,insert,update,delete on public.portal_push_subscriptions to authenticated;
grant all on public.portal_push_subscriptions to service_role;

-- Only the server can read push signing keys and the webhook credential.
create table if not exists public.portal_push_config (
 singleton boolean primary key default true check(singleton),
 hook_secret text not null default (gen_random_uuid()::text || gen_random_uuid()::text),
 vapid_private jsonb
);
alter table public.portal_push_config enable row level security;
revoke all on public.portal_push_config from public,anon,authenticated;
grant all on public.portal_push_config to service_role;
insert into public.portal_push_config(singleton) values(true) on conflict do nothing;

create or replace function public.portal_validate_task_review()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); permitted boolean;
begin
 if new.kind <> 'task' then
  if cardinality(new.tagged_member_ids)>0 then raise exception '업무에만 위원을 태그할 수 있어요'; end if;
  return new;
 end if;
 if exists (
  select 1 from unnest(new.tagged_member_ids) x
  where not exists (select 1 from public.portal_members m where m.id=x and m.team_id=new.team_id and m.active
   and m.removed_at is null and (m.suspended_until is null or m.suspended_until<=now()))
 ) then raise exception '같은 팀의 활성 위원만 태그할 수 있어요'; end if;
 if tg_op='INSERT' then
  if actor is not null and new.status in ('review','done') then raise exception '업무 등록 후 검토를 요청해 주세요'; end if;
 elsif old.status is distinct from new.status and actor is not null then
  if new.status='done' then
   select exists(select 1 from public.portal_members m where m.id=actor and
    (m.job_title in ('chair','vice') or (m.team_id=new.team_id and m.job_title in ('team_lead','part_lead')))) into permitted;
   if old.status<>'review' or not permitted then raise exception '팀장 검토 요청 후 팀장만 검토를 완료할 수 있어요'; end if;
  elsif new.status='review' and old.status in ('done','cancelled') then
   raise exception '업무를 다시 진행 중으로 변경한 후 검토를 요청해 주세요';
  end if;
 end if;
 return new;
end $$;
revoke all on function public.portal_validate_task_review() from public;
drop trigger if exists portal_validate_task_review on public.portal_records;
create trigger portal_validate_task_review before insert or update on public.portal_records
 for each row execute function public.portal_validate_task_review();

-- Review actions change only the status, including for committee leadership.
create or replace function public.portal_review_task(p_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.portal_records%rowtype; m public.portal_members%rowtype;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요'; end if;
 select * into m from public.portal_members where id=(select auth.uid());
 select * into r from public.portal_records where id=p_id for update;
 if not found or r.kind<>'task' then raise exception '업무를 찾을 수 없어요'; end if;
 if p_status='review' and r.status in ('todo','doing') and
  (m.team_id=r.team_id or m.job_title in ('chair','vice')) then
  null;
 elsif p_status in ('done','doing') and r.status='review' and
  (m.job_title in ('chair','vice') or (m.team_id=r.team_id and m.job_title in ('team_lead','part_lead'))) then
  null;
 else raise exception '검토 권한 또는 업무 상태를 확인해 주세요'; end if;
 update public.portal_records set status=p_status where id=p_id;
 return true;
end $$;
revoke all on function public.portal_review_task(uuid,text) from public,anon;
grant execute on function public.portal_review_task(uuid,text) to authenticated;

create or replace function public.portal_task_notify()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); recipient uuid; previous uuid[] := '{}'; current_tags uuid[];
begin
 if new.kind<>'task' then return new; end if;
 current_tags := new.tagged_member_ids || case when new.assignee_id is null then '{}'::uuid[] else array[new.assignee_id] end;
 if tg_op='UPDATE' then
  previous := old.tagged_member_ids || case when old.assignee_id is null then '{}'::uuid[] else array[old.assignee_id] end;
 end if;
 for recipient in select distinct x from unnest(current_tags) x where x is not null and x<>actor and not(x=any(previous))
 loop
  insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
   select recipient,actor,new.id,'tag' where exists(select 1 from public.portal_members m
    where m.id=recipient and m.team_id=new.team_id and m.active);
 end loop;
 if tg_op='UPDATE' and old.status is distinct from new.status then
  if new.status='review' then
   insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
    select m.id,actor,new.id,'review' from public.portal_members m
    where m.team_id=new.team_id and m.job_title in ('team_lead','part_lead') and m.active and m.id<>actor;
  elsif new.status='done' and old.status='review' then
   insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
    select distinct m.id,actor,new.id,'approved' from public.portal_members m
    where m.id=any(current_tags || array[new.created_by]) and m.team_id=new.team_id and m.active and m.id<>actor;
  end if;
 end if;
 return new;
end $$;
revoke all on function public.portal_task_notify() from public;
drop trigger if exists portal_task_notify on public.portal_records;
create trigger portal_task_notify after insert or update on public.portal_records
 for each row execute function public.portal_task_notify();

create or replace function public.portal_dispatch_push()
returns trigger language plpgsql security definer set search_path='' as $$
declare secret text;
begin
 select hook_secret into secret from public.portal_push_config where singleton;
 perform net.http_post(
  url := 'https://vcamweoyzvbggwldwfjl.supabase.co/functions/v1/portal-push',
  headers := jsonb_build_object('Content-Type','application/json','x-efwork-hook',secret),
  body := jsonb_build_object('notification_id',new.id), timeout_milliseconds := 10000
 );
 return new;
exception when others then
 -- Keep the in-app notification even if push delivery is temporarily unavailable.
 return new;
end $$;
revoke all on function public.portal_dispatch_push() from public;
drop trigger if exists portal_dispatch_push on public.portal_notifications;
create trigger portal_dispatch_push after insert on public.portal_notifications
 for each row execute function public.portal_dispatch_push();

do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(
  select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='portal_notifications'
 ) then alter publication supabase_realtime add table public.portal_notifications; end if;
end $$;
commit;

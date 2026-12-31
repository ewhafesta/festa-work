-- Personal meeting templates and calendar invitations. Existing records are preserved.
begin;
create table if not exists public.portal_meeting_templates (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references public.portal_members(id) on delete cascade,
 name text not null check (char_length(btrim(name)) between 1 and 80),
 payload jsonb not null check (jsonb_typeof(payload)='object' and octet_length(payload::text)<=50000),
 created_at timestamptz not null default now()
);
alter table public.portal_meeting_templates enable row level security;
revoke all on public.portal_meeting_templates from public,anon,authenticated;
grant select,insert,update,delete on public.portal_meeting_templates to authenticated;
drop policy if exists meeting_template_owner on public.portal_meeting_templates;
create policy meeting_template_owner on public.portal_meeting_templates for all to authenticated
 using (owner_id=(select auth.uid()) and (select public.portal_is_member()))
 with check (owner_id=(select auth.uid()) and (select public.portal_is_member()));

alter table public.portal_records add column if not exists calendar_participant_ids uuid[] not null default '{}';
create or replace function public.portal_calendar_participant_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind<>'schedule' then
  if cardinality(new.calendar_participant_ids)>0 then raise exception '일반 캘린더 일정에만 참여자를 지정할 수 있어요.'; end if;
  return new;
 end if;
 if tg_op='UPDATE' and new.calendar_scope is not distinct from old.calendar_scope
  and new.calendar_participant_ids is not distinct from old.calendar_participant_ids then return new; end if;
 if exists (
  select 1 from unnest(new.calendar_participant_ids) x where not exists (
   select 1 from public.portal_members m where m.id=x and m.active and m.removed_at is null
    and (m.suspended_until is null or m.suspended_until<=now())
    and (new.calendar_scope='all'
     or (new.calendar_scope='leaders' and m.job_title in ('chair','vice','team_lead','part_lead'))
     or (new.calendar_scope not in ('all','leaders') and public.portal_request_team_member(m.team_id,new.calendar_scope)))
  )
 ) then raise exception '선택한 캘린더 범위에 속한 활성 위원만 참여자로 지정할 수 있어요.'; end if;
 return new;
end $$;
drop trigger if exists portal_calendar_participant_guard on public.portal_records;
create trigger portal_calendar_participant_guard before insert or update on public.portal_records
 for each row execute function public.portal_calendar_participant_guard();

create or replace function public.portal_calendar_participant_notify()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous uuid[]:='{}'; actor uuid:=auth.uid(); changed boolean:=false;
begin
 if new.kind<>'schedule' then return new; end if;
 if tg_op='UPDATE' then
  previous:=coalesce(old.calendar_participant_ids,'{}');
  changed:=(new.start_at,new.end_at,new.title,new.location,new.calendar_scope)
   is distinct from (old.start_at,old.end_at,old.title,old.location,old.calendar_scope);
 end if;
 insert into public.portal_notifications(recipient_id,actor_id,record_id,event_type)
 select distinct m.id,actor,new.id,'tag' from public.portal_members m
 where m.id=any(new.calendar_participant_ids) and m.id is distinct from actor
  and (changed or not(m.id=any(previous))) and m.active and m.removed_at is null
  and (m.suspended_until is null or m.suspended_until<=now());
 return new;
end $$;
drop trigger if exists portal_calendar_participant_notify on public.portal_records;
create trigger portal_calendar_participant_notify after insert or update on public.portal_records
 for each row execute function public.portal_calendar_participant_notify();
commit;

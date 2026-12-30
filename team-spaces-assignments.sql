begin;
create table if not exists public.portal_team_checklist (
 id uuid primary key default gen_random_uuid(),
 member_id uuid not null references public.portal_members(id) on delete cascade,
 body text not null check (char_length(body) between 1 and 200),
 checked boolean not null default false,
 created_at timestamptz not null default now()
);
create table if not exists public.portal_team_wall (
 id uuid primary key default gen_random_uuid(),
 team_id text not null references public.portal_teams(id),
 author_id uuid not null references public.portal_members(id) on delete cascade,
 body text not null check (char_length(body) between 1 and 1000),
 created_at timestamptz not null default now()
);
create table if not exists public.portal_task_assignments (
 record_id uuid not null references public.portal_records(id) on delete cascade,
 member_id uuid not null references public.portal_members(id) on delete cascade,
 accepted_at timestamptz,
 primary key(record_id,member_id)
);
create index if not exists portal_team_wall_team_time on public.portal_team_wall(team_id,created_at desc);
create index if not exists portal_team_checklist_member on public.portal_team_checklist(member_id,created_at);
create or replace function public.portal_space_can_read(p_team text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(
  select 1 from public.portal_members m where m.id=(select auth.uid())
  and (m.team_id=p_team or m.job_title='chair')
 );
$$;
revoke all on function public.portal_space_can_read(text) from public,anon;
grant execute on function public.portal_space_can_read(text) to authenticated;
alter table public.portal_team_checklist enable row level security;
alter table public.portal_team_wall enable row level security;
alter table public.portal_task_assignments enable row level security;
drop policy if exists team_checklist_own on public.portal_team_checklist;
create policy team_checklist_own on public.portal_team_checklist for all to authenticated
 using ((select public.portal_is_member()) and member_id=(select auth.uid()))
 with check ((select public.portal_is_member()) and member_id=(select auth.uid()));
drop policy if exists team_wall_read on public.portal_team_wall;
drop policy if exists team_wall_insert on public.portal_team_wall;
drop policy if exists team_wall_delete on public.portal_team_wall;
create policy team_wall_read on public.portal_team_wall for select to authenticated using (public.portal_space_can_read(team_id));
create policy team_wall_insert on public.portal_team_wall for insert to authenticated
 with check (author_id=(select auth.uid()) and (select public.portal_is_member())
 and exists(select 1 from public.portal_members m where m.id=(select auth.uid()) and m.team_id=portal_team_wall.team_id));
create policy team_wall_delete on public.portal_team_wall for delete to authenticated
 using ((select public.portal_is_member()) and author_id=(select auth.uid()));
drop policy if exists task_assignments_read on public.portal_task_assignments;
create policy task_assignments_read on public.portal_task_assignments for select to authenticated
 using (public.portal_can_view_record(record_id));
create or replace function public.portal_sync_task_assignments()
returns trigger language plpgsql security definer set search_path='' as $$
declare ids uuid[];
begin
 if new.kind<>'task' then return new; end if;
 ids:=coalesce(new.tagged_member_ids,'{}'::uuid[]) || case when new.assignee_id is null then '{}'::uuid[] else array[new.assignee_id] end;
 delete from public.portal_task_assignments a where a.record_id=new.id and not(a.member_id=any(ids));
 insert into public.portal_task_assignments(record_id,member_id)
 select new.id,x from (select distinct unnest(ids) x) q where x is not null
 on conflict(record_id,member_id) do nothing;
 return new;
end $$;
revoke all on function public.portal_sync_task_assignments() from public,anon,authenticated;
drop trigger if exists portal_sync_task_assignments on public.portal_records;
create trigger portal_sync_task_assignments after insert or update of tagged_member_ids,assignee_id on public.portal_records
 for each row execute function public.portal_sync_task_assignments();
insert into public.portal_task_assignments(record_id,member_id,accepted_at)
 select r.id,x,case when r.status in ('doing','review','done') then r.created_at else null end
 from public.portal_records r cross join lateral
 (select distinct unnest(coalesce(r.tagged_member_ids,'{}'::uuid[]) || case when r.assignee_id is null then '{}'::uuid[] else array[r.assignee_id] end) x) q
 where r.kind='task' and x is not null
 on conflict(record_id,member_id) do nothing;
create or replace function public.portal_accept_task(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_is_member() or not public.portal_can_view_record(p_id) then raise exception '업무 열람 권한이 없어요'; end if;
 update public.portal_task_assignments a set accepted_at=coalesce(a.accepted_at,now())
 where a.record_id=p_id and a.member_id=(select auth.uid())
 and exists(select 1 from public.portal_records r where r.id=p_id and r.kind='task' and r.status not in ('done','cancelled'));
 if not found then raise exception '수락할 업무가 없어요'; end if;
 return true;
end $$;
revoke all on function public.portal_accept_task(uuid) from public,anon;
grant execute on function public.portal_accept_task(uuid) to authenticated;
revoke all on public.portal_team_checklist,public.portal_team_wall,public.portal_task_assignments from anon;
grant select,insert,update,delete on public.portal_team_checklist to authenticated;
grant select,insert,delete on public.portal_team_wall to authenticated;
grant select on public.portal_task_assignments to authenticated;
commit;

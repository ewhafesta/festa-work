begin;
alter table public.portal_teams
 add column if not exists parent_id text references public.portal_teams(id),
 add column if not exists unit_type text not null default 'team'
 check (unit_type in ('team','part','parent','leadership'));
update public.portal_teams set name='안전접근성팀' where id='safety';
update public.portal_teams set name='홍보디자인팀',unit_type='parent' where id='promotion';
update public.portal_teams set name='디자인MD파트',parent_id='promotion',unit_type='part' where id='design';
update public.portal_teams set parent_id='promotion',unit_type='part' where id in ('pr','media');
update public.portal_teams set unit_type='leadership' where id in ('chair','vice');

alter table public.portal_members
 add column if not exists job_title text not null default 'team_member'
 check (job_title in ('chair','vice','team_lead','deputy_lead','team_member','part_lead','part_member'));
update public.portal_members set job_title=case
 when team_id='chair' then 'chair' when team_id='vice' then 'vice'
 when team_id in ('design','pr','media') then 'part_member' else 'team_member' end;

create or replace function public.portal_validate_member_job()
returns trigger language plpgsql security definer set search_path='' as $$
declare unit text;
begin
 select unit_type into unit from public.portal_teams where id=new.team_id;
 if unit='part' and new.job_title in ('part_lead','part_member') then return new; end if;
 if unit='team' and new.job_title in ('team_lead','deputy_lead','team_member') then return new; end if;
 if unit='leadership' and ((new.team_id='chair' and new.job_title='chair') or (new.team_id='vice' and new.job_title='vice')) then return new; end if;
 raise exception '소속에 맞는 직책을 선택해 주세요.';
end $$;
create trigger portal_member_job_guard before insert or update of team_id,job_title on public.portal_members
 for each row execute function public.portal_validate_member_job();

alter policy portal_record_delete on public.portal_records
 using ((select public.portal_is_member()) and
   (created_by=(select auth.uid()) or (select public.portal_is_admin())));
commit;

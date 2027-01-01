-- EFWork: per-account pseudonymous screen watermark (chair-only lookup).
-- Apply to the internal project, not the public festival site.
begin;
create table if not exists public.portal_member_watermarks (
 member_id uuid primary key references public.portal_members(id) on delete cascade,
 code text not null unique check (code ~ '^EF-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$'),
 created_at timestamptz not null default now()
);
alter table public.portal_member_watermarks enable row level security;
revoke all on public.portal_member_watermarks from public, anon, authenticated;

create or replace function public.portal_watermark_self()
returns text language plpgsql security definer set search_path='' as $$
declare v_id uuid := auth.uid(); v_code text; v_hex text;
begin
 if not public.portal_is_member() then
  raise exception '활성 위원 계정만 사용할 수 있어요.' using errcode='42501';
 end if;
 for i in 1..5 loop
  select w.code into v_code from public.portal_member_watermarks w where w.member_id=v_id;
  if found then return v_code; end if;
  v_hex := upper(replace(pg_catalog.gen_random_uuid()::text,'-',''));
  insert into public.portal_member_watermarks(member_id,code)
  values(v_id,'EF-'||substr(v_hex,1,4)||'-'||substr(v_hex,5,4)||'-'||substr(v_hex,9,4))
  on conflict do nothing;
 end loop;
 select w.code into v_code from public.portal_member_watermarks w where w.member_id=v_id;
 if found then return v_code; end if;
 raise exception '식별코드를 발급하지 못했어요. 다시 시도해 주세요.';
end $$;

create or replace function public.portal_watermark_lookup(p_code text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_code text; v_result jsonb;
begin
 if not public.portal_is_member() or not exists(select 1 from public.portal_members m where m.id=auth.uid() and m.job_title='chair') then
  raise exception '위원장만 식별코드를 조회할 수 있어요.' using errcode='42501';
 end if;
 if length(coalesce(p_code,''))>64 then return null; end if;
 v_code:=regexp_replace(upper(coalesce(p_code,'')),'[^A-Z0-9]','','g');
 if v_code ~ '^[A-F0-9]{12}$' then v_code:='EF'||v_code; end if;
 if v_code !~ '^EF[A-F0-9]{12}$' then return null; end if;
 select jsonb_build_object('username',m.username,'name',m.name,'team_id',m.team_id,'code',w.code)
 into v_result from public.portal_member_watermarks w join public.portal_members m on m.id=w.member_id
 where replace(w.code,'-','')=v_code;
 return v_result;
end $$;
revoke all on function public.portal_watermark_self() from public,anon,authenticated;
revoke all on function public.portal_watermark_lookup(text) from public,anon,authenticated;
grant execute on function public.portal_watermark_self() to authenticated;
grant execute on function public.portal_watermark_lookup(text) to authenticated;

-- Only the chair, vice-chair, and in-scope team lead may delete attendance sessions.
-- Preserve the existing verification / attendance adjustment permissions unchanged.
create or replace function public.portal_attendance_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.portal_attendance_sessions%rowtype;
begin
 select * into s from public.portal_attendance_sessions where id=p_id for update;
 if not found or public.portal_attendance_can_manage(s.scope,s.team_id) is not true
 or not exists(select 1 from public.portal_members m where m.id=auth.uid()
  and (m.job_title in ('chair','vice') or (m.job_title='team_lead' and s.scope='team'))) then
  raise exception '회의 삭제 권한이 없어요.' using errcode='42501';
 end if;
 delete from public.portal_attendance_sessions where id=p_id;
 return true;
end $$;
revoke all on function public.portal_attendance_delete(uuid) from public,anon,authenticated;
grant execute on function public.portal_attendance_delete(uuid) to authenticated;
commit;

-- EFWork internal committee polls. Independent of meeting time polls.
-- Members can vote once per poll and revise their own ballot until the deadline.
-- The web app never exposes other members' individual ballots.
begin;
create table if not exists public.portal_committee_polls (
 id uuid primary key default gen_random_uuid(),
 title text not null check (char_length(btrim(title)) between 1 and 180),
 description text not null default '' check (char_length(description)<=5000),
 created_by uuid references public.portal_members(id) on delete set null,
 created_at timestamptz not null default now(),
 closes_at timestamptz not null,
 closed_at timestamptz,
 check (closes_at>created_at)
);
create table if not exists public.portal_committee_poll_options (
 poll_id uuid not null references public.portal_committee_polls(id) on delete cascade,
 option_no integer not null check(option_no between 1 and 10),
 label text not null check (char_length(btrim(label)) between 1 and 200),
 primary key(poll_id,option_no)
);
create table if not exists public.portal_committee_poll_ballots (
 poll_id uuid not null references public.portal_committee_polls(id) on delete cascade,
 member_id uuid not null references public.portal_members(id) on delete cascade,
 option_no integer not null,
 updated_at timestamptz not null default now(),
 primary key(poll_id,member_id),
 foreign key(poll_id,option_no) references public.portal_committee_poll_options(poll_id,option_no) on delete cascade
);
alter table public.portal_committee_polls enable row level security;
alter table public.portal_committee_poll_options enable row level security;
alter table public.portal_committee_poll_ballots enable row level security;
revoke all on public.portal_committee_polls,public.portal_committee_poll_options,public.portal_committee_poll_ballots from public,anon,authenticated;

create or replace function public.portal_committee_poll_manager()
returns boolean language sql stable security definer set search_path='' as $$
 select public.portal_is_member() and exists(
  select 1 from public.portal_members m where m.id=auth.uid() and m.job_title in ('chair','vice')
 );
$$;

create or replace function public.portal_committee_poll_list(p_open_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'title',p.title,'created_at',p.created_at,'closes_at',p.closes_at,'closed_at',p.closed_at,
  'open',p.closed_at is null and p.closes_at>now(),
  'my_option',(select b.option_no from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.member_id=auth.uid()),
  'participants',(select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id)
 ) order by p.created_at desc,p.id),'[]'::jsonb) into v_result
 from public.portal_committee_polls p
 where not coalesce(p_open_only,false) or (p.closed_at is null and p.closes_at>now());
 return v_result;
end $$;

create or replace function public.portal_committee_poll_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype; v_open boolean; v_options jsonb; v_my integer; v_total bigint;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 v_open:=p.closed_at is null and p.closes_at>now();
 select b.option_no into v_my from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.member_id=auth.uid();
 select count(*) into v_total from public.portal_committee_poll_ballots b where b.poll_id=p.id;
 select coalesce(jsonb_agg(jsonb_build_object('option_no',o.option_no,'label',o.label,
  'votes',case when not v_open then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.option_no=o.option_no) else null end
 ) order by o.option_no),'[]'::jsonb) into v_options from public.portal_committee_poll_options o where o.poll_id=p.id;
 return jsonb_build_object('id',p.id,'title',p.title,'description',p.description,'created_at',p.created_at,
  'closes_at',p.closes_at,'closed_at',p.closed_at,'open',v_open,'my_option',v_my,
  'participants',v_total,'options',v_options,'can_manage',public.portal_committee_poll_manager());
end $$;

create or replace function public.portal_committee_poll_create(p_title text,p_description text,p_options text[],p_closes_at timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_count integer; v_now timestamptz:=clock_timestamp();
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 투표를 등록할 수 있어요.' using errcode='42501'; end if;
 if char_length(btrim(coalesce(p_title,''))) not between 1 and 180 then raise exception '투표 제목을 1~180자로 입력해 주세요.'; end if;
 if char_length(coalesce(p_description,''))>5000 then raise exception '설명은 5000자까지 입력할 수 있어요.'; end if;
 if p_closes_at is null or p_closes_at<=v_now or not isfinite(p_closes_at) then raise exception '마감일시는 현재보다 이후로 설정해 주세요.'; end if;
 v_count:=coalesce(cardinality(p_options),0);
 if v_count not between 2 and 10 or coalesce(array_ndims(p_options),0)<>1 then raise exception '선택지는 2~10개 등록해 주세요.'; end if;
 if exists(select 1 from unnest(p_options) as u(label) where label is null or char_length(btrim(label)) not between 1 and 200) then raise exception '모든 선택지를 1~200자로 입력해 주세요.'; end if;
 if (select count(distinct lower(btrim(label))) from unnest(p_options) as u(label))<>v_count then raise exception '중복된 선택지를 확인해 주세요.'; end if;
 insert into public.portal_committee_polls(title,description,created_by,created_at,closes_at)
 values(btrim(p_title),btrim(coalesce(p_description,'')),auth.uid(),v_now,p_closes_at) returning id into v_id;
 insert into public.portal_committee_poll_options(poll_id,option_no,label)
 select v_id,ordinality::integer,btrim(label) from unnest(p_options) with ordinality as u(label,ordinality);
 return v_id;
end $$;

create or replace function public.portal_committee_poll_vote(p_id uuid,p_option integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id for update;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 if p.closed_at is not null or p.closes_at<=clock_timestamp() then raise exception '이미 마감된 투표예요.'; end if;
 if not exists(select 1 from public.portal_committee_poll_options o where o.poll_id=p_id and o.option_no=p_option) then raise exception '선택지를 확인해 주세요.'; end if;
 insert into public.portal_committee_poll_ballots(poll_id,member_id,option_no,updated_at)
 values(p_id,auth.uid(),p_option,clock_timestamp())
 on conflict(poll_id,member_id) do update set option_no=excluded.option_no,updated_at=excluded.updated_at;
 return true;
end $$;

create or replace function public.portal_committee_poll_close(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype;
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 투표를 마감할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id for update;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 if p.closed_at is null and p.closes_at>clock_timestamp() then update public.portal_committee_polls set closed_at=clock_timestamp() where id=p_id; end if;
 return true;
end $$;

revoke all on function public.portal_committee_poll_manager() from public,anon,authenticated;
revoke all on function public.portal_committee_poll_list(boolean),public.portal_committee_poll_detail(uuid),public.portal_committee_poll_create(text,text,text[],timestamptz),public.portal_committee_poll_vote(uuid,integer),public.portal_committee_poll_close(uuid) from public,anon,authenticated;
grant execute on function public.portal_committee_poll_list(boolean),public.portal_committee_poll_detail(uuid),public.portal_committee_poll_create(text,text,text[],timestamptz),public.portal_committee_poll_vote(uuid,integer),public.portal_committee_poll_close(uuid) to authenticated;
commit;

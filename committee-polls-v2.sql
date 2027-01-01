-- Additive EFWork poll upgrade; existing ballots remain anonymous single selections.
begin;
alter table public.portal_committee_polls add column if not exists vote_mode text not null default 'single' check(vote_mode in ('single','multiple','ranked'));
alter table public.portal_committee_polls add column if not exists anonymous boolean not null default true;
alter table public.portal_committee_poll_options add column if not exists image_data text check(image_data is null or (char_length(image_data)<=280000 and image_data ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'));
alter table public.portal_committee_poll_ballots add column if not exists choices integer[];
update public.portal_committee_poll_ballots set choices=array[option_no] where choices is null;
alter table public.portal_committee_poll_ballots alter column choices set not null;
create table if not exists public.portal_committee_poll_comments(
 id uuid primary key default gen_random_uuid(),
 poll_id uuid not null references public.portal_committee_polls(id) on delete cascade,
 member_id uuid not null references public.portal_members(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 1500),
 created_at timestamptz not null default now()
);
alter table public.portal_committee_poll_comments enable row level security;
revoke all on public.portal_committee_poll_comments from public,anon,authenticated;
-- Old creation API stays compatible; new settings never change after creation.
create or replace function public.portal_committee_poll_create_v2(p_title text,p_description text,p_options text[],p_closes_at timestamptz,p_mode text,p_anonymous boolean,p_images text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_count int;
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 투표를 등록할 수 있어요.' using errcode='42501'; end if;
 if p_mode is null or p_mode not in ('single','multiple','ranked') or p_anonymous is null then raise exception '투표 방식을 확인해 주세요.'; end if;
 v_count:=coalesce(cardinality(p_options),0);
 if p_images is null or cardinality(p_images)<>v_count or coalesce(array_ndims(p_images),0)<>1 then raise exception '선택지 사진을 확인해 주세요.'; end if;
 if exists(select 1 from unnest(p_images) as i(image) where image is not null and (char_length(image)>280000 or image !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$')) then raise exception '사진 크기 또는 형식을 확인해 주세요.'; end if;
 v_id:=public.portal_committee_poll_create(p_title,p_description,p_options,p_closes_at);
 update public.portal_committee_polls set vote_mode=p_mode,anonymous=p_anonymous where id=v_id;
 update public.portal_committee_poll_options o set image_data=i.image from unnest(p_images) with ordinality as i(image,n) where o.poll_id=v_id and o.option_no=i.n;
 return v_id;
end $$;

create or replace function public.portal_committee_poll_vote_v2(p_id uuid,p_choices integer[])
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype; n int; v_choices integer[];
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id for update;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 if p.closed_at is not null or p.closes_at<=clock_timestamp() then raise exception '이미 마감된 투표예요.'; end if;
 n:=coalesce(cardinality(p_choices),0);
 if n<1 or n>10 or coalesce(array_ndims(p_choices),0)<>1 or (p.vote_mode='single' and n<>1) or (p.vote_mode='ranked' and n<>2) then raise exception '투표 방식에 맞게 선택해 주세요.'; end if;
 if (select count(distinct x) from unnest(p_choices) as u(x))<>n then raise exception '같은 선택지를 중복 선택할 수 없어요.'; end if;
 if exists(select 1 from unnest(p_choices) as u(x) where not exists(select 1 from public.portal_committee_poll_options o where o.poll_id=p_id and o.option_no=u.x)) then raise exception '선택지를 확인해 주세요.'; end if;
 select array_agg(x order by ordinality) into v_choices from unnest(p_choices) with ordinality as u(x,ordinality);
 insert into public.portal_committee_poll_ballots(poll_id,member_id,option_no,choices,updated_at)
 values(p_id,auth.uid(),v_choices[1],v_choices,clock_timestamp())
 on conflict(poll_id,member_id) do update set option_no=excluded.option_no,choices=excluded.choices,updated_at=excluded.updated_at;
 return true;
end $$;
-- Cached clients cannot accidentally replace a multiple or ranked ballot with a single choice.
create or replace function public.portal_committee_poll_vote(p_id uuid,p_option integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 if exists(select 1 from public.portal_committee_polls where id=p_id and vote_mode<>'single') then raise exception '앱을 새로고침한 후 투표해 주세요.'; end if;
 return public.portal_committee_poll_vote_v2(p_id,array[p_option]);
end $$;

create or replace function public.portal_committee_poll_list(p_open_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'created_at',p.created_at,'closes_at',p.closes_at,'closed_at',p.closed_at,
  'open',p.closed_at is null and p.closes_at>now(),'vote_mode',p.vote_mode,'anonymous',p.anonymous,
  'my_option',(select b.option_no from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.member_id=auth.uid()),
  'participants',(select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id),
  'comment_count',(select count(*) from public.portal_committee_poll_comments c where c.poll_id=p.id)
 ) order by p.created_at desc,p.id),'[]'::jsonb) into v_result from public.portal_committee_polls p
 where not coalesce(p_open_only,false) or (p.closed_at is null and p.closes_at>now());
 return v_result;
end $$;

create or replace function public.portal_committee_poll_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype; v_open boolean; v_options jsonb; v_my integer[]; v_total bigint; v_comments jsonb; v_named jsonb:='[]'::jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 v_open:=p.closed_at is null and p.closes_at>now();
 select b.choices into v_my from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.member_id=auth.uid();
 select count(*) into v_total from public.portal_committee_poll_ballots b where b.poll_id=p.id;
 select coalesce(jsonb_agg(jsonb_build_object('option_no',o.option_no,'label',o.label,'image_data',o.image_data,
  'votes',case when not v_open then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and o.option_no=any(b.choices)) else null end,
  'first_votes',case when not v_open and p.vote_mode='ranked' then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.choices[1]=o.option_no) else null end,
  'second_votes',case when not v_open and p.vote_mode='ranked' then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.choices[2]=o.option_no) else null end
 ) order by o.option_no),'[]'::jsonb) into v_options from public.portal_committee_poll_options o where o.poll_id=p.id;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',case when p.anonymous then '익명' else coalesce(m.name,'탈퇴 위원') end,'mine',c.member_id=auth.uid(),'body',c.body,'created_at',c.created_at) order by c.created_at,c.id),'[]'::jsonb)
 into v_comments from public.portal_committee_poll_comments c left join public.portal_members m on m.id=c.member_id where c.poll_id=p.id;
 if not p.anonymous and not v_open then
  select coalesce(jsonb_agg(jsonb_build_object('name',m.name,'choices',b.choices) order by m.name,b.member_id),'[]'::jsonb) into v_named
  from public.portal_committee_poll_ballots b join public.portal_members m on m.id=b.member_id where b.poll_id=p.id;
 end if;
 return jsonb_build_object('id',p.id,'title',p.title,'description',p.description,'created_at',p.created_at,'closes_at',p.closes_at,'closed_at',p.closed_at,'open',v_open,
  'vote_mode',p.vote_mode,'anonymous',p.anonymous,'my_choices',coalesce(v_my,'{}'::integer[]),'my_option',v_my[1],'participants',v_total,'options',v_options,
  'comments',v_comments,'named_ballots',v_named,'can_manage',public.portal_committee_poll_manager());
end $$;

create or replace function public.portal_committee_poll_comment(p_id uuid,p_body text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 댓글을 남길 수 있어요.' using errcode='42501'; end if;
 if not exists(select 1 from public.portal_committee_poll_ballots where poll_id=p_id and member_id=auth.uid()) then raise exception '투표에 참여한 후 댓글을 남겨 주세요.'; end if;
 if char_length(btrim(coalesce(p_body,''))) not between 1 and 1500 then raise exception '의견은 1~1500자로 입력해 주세요.'; end if;
 insert into public.portal_committee_poll_comments(poll_id,member_id,body) values(p_id,auth.uid(),btrim(p_body)) returning id into v_id;
 return v_id;
end $$;
create or replace function public.portal_committee_poll_delete_comment(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 댓글을 삭제할 수 있어요.' using errcode='42501'; end if;
 delete from public.portal_committee_poll_comments where id=p_id and member_id=auth.uid();
 return found;
end $$;
revoke all on function public.portal_committee_poll_create_v2(text,text,text[],timestamptz,text,boolean,text[]),public.portal_committee_poll_vote_v2(uuid,integer[]),public.portal_committee_poll_comment(uuid,text),public.portal_committee_poll_delete_comment(uuid) from public,anon,authenticated;
grant execute on function public.portal_committee_poll_create_v2(text,text,text[],timestamptz,text,boolean,text[]),public.portal_committee_poll_vote_v2(uuid,integer[]),public.portal_committee_poll_comment(uuid,text),public.portal_committee_poll_delete_comment(uuid) to authenticated;
commit;
select 'PASS: poll mode, anonymity, images and comments migration applied' as result;

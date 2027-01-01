-- Committee poll reversible deletion. No existing data is removed.
begin;
alter table public.portal_committee_polls add column if not exists deleted_at timestamptz;
alter table public.portal_committee_polls add column if not exists deleted_by uuid references public.portal_members(id) on delete set null;
create or replace function public.portal_committee_poll_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 투표를 삭제할 수 있어요.' using errcode='42501'; end if;
 update public.portal_committee_polls set deleted_at=clock_timestamp(),deleted_by=auth.uid() where id=p_id and deleted_at is null;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 return true;
end $$;
create or replace function public.portal_committee_poll_trash()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 휴지통을 열 수 있어요.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'deleted_at',p.deleted_at,'vote_mode',p.vote_mode,'rank_count',p.rank_count,'multiple_max',p.multiple_max,'anonymous',p.anonymous,
 'participants',(select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id)) order by p.deleted_at desc,p.id),'[]'::jsonb) into v_result
 from public.portal_committee_polls p where p.deleted_at is not null;
 return v_result;
end $$;
create or replace function public.portal_committee_poll_restore(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype;
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 투표를 복구할 수 있어요.' using errcode='42501'; end if;
 update public.portal_committee_polls set deleted_at=null,deleted_by=null where id=p_id and deleted_at is not null returning * into p;
 if not found then raise exception '삭제된 투표를 찾을 수 없어요.'; end if;
 return p.closed_at is null and p.closes_at>clock_timestamp();
end $$;
revoke all on function public.portal_committee_poll_delete(uuid),public.portal_committee_poll_trash(),public.portal_committee_poll_restore(uuid) from public,anon,authenticated;
grant execute on function public.portal_committee_poll_delete(uuid),public.portal_committee_poll_trash(),public.portal_committee_poll_restore(uuid) to authenticated;
create or replace function public.portal_committee_poll_vote_v2(p_id uuid,p_choices integer[])
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype; n int; v_choices integer[];
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id and deleted_at is null for update;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 if p.closed_at is not null or p.closes_at<=clock_timestamp() then raise exception '이미 마감된 투표예요.'; end if;
 n:=coalesce(cardinality(p_choices),0);
 if n<1 or n>10 or coalesce(array_ndims(p_choices),0)<>1 or (p.vote_mode='single' and n<>1) or (p.vote_mode='ranked' and n<>p.rank_count) then raise exception '투표 방식에 맞게 선택해 주세요.'; end if;
 if p.vote_mode='multiple' and p.multiple_max>0 and n>p.multiple_max then raise exception '복수 선택 최대 개수를 초과했어요.'; end if;
 if (select count(distinct x) from unnest(p_choices) as u(x))<>n then raise exception '같은 선택지를 중복 선택할 수 없어요.'; end if;
 if exists(select 1 from unnest(p_choices) as u(x) where not exists(select 1 from public.portal_committee_poll_options o where o.poll_id=p_id and o.option_no=u.x)) then raise exception '선택지를 확인해 주세요.'; end if;
 select array_agg(x order by ordinality) into v_choices from unnest(p_choices) with ordinality as u(x,ordinality);
 insert into public.portal_committee_poll_ballots(poll_id,member_id,option_no,choices,updated_at)
 values(p_id,auth.uid(),v_choices[1],v_choices,clock_timestamp())
 on conflict(poll_id,member_id) do update set option_no=excluded.option_no,choices=excluded.choices,updated_at=excluded.updated_at;
 return true;
end $$;

create or replace function public.portal_committee_poll_list(p_open_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'created_at',p.created_at,'closes_at',p.closes_at,'closed_at',p.closed_at,
  'open',p.closed_at is null and p.closes_at>now(),'vote_mode',p.vote_mode,'rank_count',p.rank_count,'multiple_max',p.multiple_max,'anonymous',p.anonymous,
  'my_option',(select b.option_no from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.member_id=auth.uid()),
  'participants',(select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id),
  'comment_count',(select count(*) from public.portal_committee_poll_comments c where c.poll_id=p.id)
 ) order by p.created_at desc,p.id),'[]'::jsonb) into v_result from public.portal_committee_polls p
 where p.deleted_at is null and (not coalesce(p_open_only,false) or (p.closed_at is null and p.closes_at>now()));
 return v_result;
end $$;

create or replace function public.portal_committee_poll_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype; v_open boolean; v_options jsonb; v_my integer[]; v_total bigint; v_comments jsonb; v_named jsonb:='[]'::jsonb;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 투표에 참여할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id and deleted_at is null;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 v_open:=p.closed_at is null and p.closes_at>now();
 select b.choices into v_my from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.member_id=auth.uid();
 select count(*) into v_total from public.portal_committee_poll_ballots b where b.poll_id=p.id;
 select coalesce(jsonb_agg(jsonb_build_object('option_no',o.option_no,'label',o.label,'image_data',o.image_data,
  'votes',case when not v_open then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and o.option_no=any(b.choices)) else null end,
  'first_votes',case when not v_open and p.vote_mode='ranked' then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.choices[1]=o.option_no) else null end,
  'second_votes',case when not v_open and p.vote_mode='ranked' then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.choices[2]=o.option_no) else null end,
  'third_votes',case when not v_open and p.vote_mode='ranked' and p.rank_count=3 then (select count(*) from public.portal_committee_poll_ballots b where b.poll_id=p.id and b.choices[3]=o.option_no) else null end,
  'rank_score',case when not v_open and p.vote_mode='ranked' then (select coalesce(sum(case when b.choices[1]=o.option_no then 5 when b.choices[2]=o.option_no then 3 when p.rank_count=3 and b.choices[3]=o.option_no then 1 else 0 end),0) from public.portal_committee_poll_ballots b where b.poll_id=p.id) else null end
 ) order by o.option_no),'[]'::jsonb) into v_options from public.portal_committee_poll_options o where o.poll_id=p.id;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',case when p.anonymous then '익명' else coalesce(m.name,'탈퇴 위원') end,'mine',c.member_id=auth.uid(),'body',c.body,'created_at',c.created_at) order by c.created_at,c.id),'[]'::jsonb)
 into v_comments from public.portal_committee_poll_comments c left join public.portal_members m on m.id=c.member_id where c.poll_id=p.id;
 if not p.anonymous and not v_open then
  select coalesce(jsonb_agg(jsonb_build_object('name',m.name,'choices',b.choices) order by m.name,b.member_id),'[]'::jsonb) into v_named
  from public.portal_committee_poll_ballots b join public.portal_members m on m.id=b.member_id where b.poll_id=p.id;
 end if;
 return jsonb_build_object('id',p.id,'title',p.title,'description',p.description,'created_at',p.created_at,'closes_at',p.closes_at,'closed_at',p.closed_at,'open',v_open,
  'vote_mode',p.vote_mode,'rank_count',p.rank_count,'multiple_max',p.multiple_max,'anonymous',p.anonymous,'my_choices',coalesce(v_my,'{}'::integer[]),'my_option',v_my[1],'participants',v_total,'options',v_options,
  'comments',v_comments,'named_ballots',v_named,'can_manage',public.portal_committee_poll_manager());
end $$;

create or replace function public.portal_committee_poll_close(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.portal_committee_polls%rowtype;
begin
 if not public.portal_committee_poll_manager() then raise exception '위원장·부위원장만 투표를 마감할 수 있어요.' using errcode='42501'; end if;
 select * into p from public.portal_committee_polls where id=p_id and deleted_at is null for update;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 if p.closed_at is null and p.closes_at>clock_timestamp() then update public.portal_committee_polls set closed_at=clock_timestamp() where id=p_id; end if;
 return true;
end $$;

create or replace function public.portal_committee_poll_comment(p_id uuid,p_body text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not public.portal_is_member() then raise exception '활성 위원만 댓글을 남길 수 있어요.' using errcode='42501'; end if;
 perform 1 from public.portal_committee_polls where id=p_id and deleted_at is null for update;
 if not found then raise exception '투표를 찾을 수 없어요.'; end if;
 if not exists(select 1 from public.portal_committee_poll_ballots where poll_id=p_id and member_id=auth.uid()) then raise exception '투표에 참여한 후 댓글을 남겨 주세요.'; end if;
 if char_length(btrim(coalesce(p_body,''))) not between 1 and 1500 then raise exception '의견은 1~1500자로 입력해 주세요.'; end if;
 insert into public.portal_committee_poll_comments(poll_id,member_id,body) values(p_id,auth.uid(),btrim(p_body)) returning id into v_id;
 return v_id;
end $$;

create or replace function public.portal_committee_poll_delete_comment(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 댓글을 삭제할 수 있어요.' using errcode='42501'; end if;
 delete from public.portal_committee_poll_comments where id=p_id and member_id=auth.uid() and exists(select 1 from public.portal_committee_polls p where p.id=portal_committee_poll_comments.poll_id and p.deleted_at is null);
 return found;
end $$;
commit;
select 'PASS: reversible poll deletion and manager-only trash applied' as result;

-- Internal EFWork suggestions.
begin;
create table if not exists public.portal_suggestions (
 id uuid primary key default gen_random_uuid(),
 author_id uuid not null references public.portal_members(id) on delete cascade,
 title text not null check (char_length(btrim(title)) between 1 and 120),
 body text not null check (char_length(btrim(body)) between 1 and 5000),
 status text not null default 'new' check (status in ('new','reviewing','planned','done')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists portal_suggestions_created_idx on public.portal_suggestions(created_at desc,id);
alter table public.portal_suggestions enable row level security;
revoke all on public.portal_suggestions from public,anon,authenticated;

create or replace function public.portal_suggestion_list(p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id)
 from (select s.id,s.title,s.body,s.status,s.created_at,s.updated_at,
 m.name as author_name,s.author_id=auth.uid() as is_mine
 from public.portal_suggestions s join public.portal_members m on m.id=s.author_id
 order by s.created_at desc,s.id limit 11 offset greatest(0,least(coalesce(p_offset,0),100000))) q),'[]'::jsonb);
end
$$;
create or replace function public.portal_suggestion_save(p_id uuid,p_title text,p_body text)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if not public.portal_is_member() or auth.uid() is null then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
 if p_title is null or char_length(btrim(p_title)) not between 1 and 120 or p_body is null or char_length(btrim(p_body)) not between 1 and 5000 then
  raise exception '제목은 120자, 내용은 5,000자 이내로 입력해 주세요.';
 end if;
 if p_id is null then
  insert into public.portal_suggestions(author_id,title,body) values(auth.uid(),btrim(p_title),btrim(p_body)) returning id into result;
 else
  update public.portal_suggestions set title=btrim(p_title),body=btrim(p_body),updated_at=now()
   where id=p_id and author_id=auth.uid() returning id into result;
  if result is null then raise exception '본인 건의만 수정할 수 있어요.' using errcode='42501'; end if;
 end if;
 return result;
end
$$;
create or replace function public.portal_suggestion_status(p_id uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_is_member() or not exists(select 1 from public.portal_members where id=auth.uid() and job_title in ('chair','vice')) then
  raise exception '위원장·부위원장만 변경할 수 있어요.' using errcode='42501';
 end if;
 if p_status is null or p_status not in ('new','reviewing','planned','done') then raise exception '상태를 확인해 주세요.'; end if;
 update public.portal_suggestions set status=p_status,updated_at=now() where id=p_id;
end
$$;
revoke execute on function public.portal_suggestion_list(integer),public.portal_suggestion_save(uuid,text,text),public.portal_suggestion_status(uuid,text) from public,anon;
grant execute on function public.portal_suggestion_list(integer),public.portal_suggestion_save(uuid,text,text),public.portal_suggestion_status(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;

begin;
create table if not exists public.portal_cheer_bubbles (
 id uuid primary key default gen_random_uuid(),
 author_id uuid not null references public.portal_members(id) on delete cascade,
 body text not null check (char_length(body) between 1 and 100),
 created_at timestamptz not null default now()
);
create index if not exists portal_cheer_bubbles_author_time on public.portal_cheer_bubbles(author_id,created_at desc);
alter table public.portal_cheer_bubbles enable row level security;
revoke all on public.portal_cheer_bubbles from public,anon,authenticated;
create or replace function public.portal_cheer_bubbles_list()
returns table(id uuid,body text,mine boolean)
language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_is_member() then raise exception '활성 위원만 사용할 수 있어요' using errcode='42501'; end if;
 return query select b.id,b.body,b.author_id=(select auth.uid())
 from public.portal_cheer_bubbles b order by random() limit 60;
end $$;
create or replace function public.portal_cheer_bubble_add(p_body text)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); message text:=btrim(coalesce(p_body,''));
begin
 if not public.portal_is_member() or actor is null then raise exception '활성 위원만 사용할 수 있어요' using errcode='42501'; end if;
 if char_length(message) not between 1 and 100 then raise exception '응원은 1~100자로 적어 주세요'; end if;
 perform pg_advisory_xact_lock(hashtext(actor::text));
 if (select count(*) from public.portal_cheer_bubbles b where b.author_id=actor and b.created_at>now()-interval '1 minute')>=5 then
  raise exception '잠시 후 다시 응원을 남겨 주세요';
 end if;
 insert into public.portal_cheer_bubbles(author_id,body) values(actor,message);
 return true;
end $$;
create or replace function public.portal_cheer_bubble_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
 if not public.portal_is_member() or actor is null then raise exception '활성 위원만 사용할 수 있어요' using errcode='42501'; end if;
 delete from public.portal_cheer_bubbles b where b.id=p_id and (b.author_id=actor or exists(
  select 1 from public.portal_members m where m.id=actor and m.job_title='chair'
 ));
 if not found then raise exception '삭제할 수 없는 응원이에요' using errcode='42501'; end if;
 return true;
end $$;
revoke all on function public.portal_cheer_bubbles_list(),public.portal_cheer_bubble_add(text),public.portal_cheer_bubble_delete(uuid) from public,anon;
grant execute on function public.portal_cheer_bubbles_list(),public.portal_cheer_bubble_add(text),public.portal_cheer_bubble_delete(uuid) to authenticated;
commit;

-- EFWork: voluntary, temporary committee room check-ins.
begin;
create table if not exists public.portal_room_presence (
  member_id uuid primary key references public.portal_members(id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.portal_room_presence enable row level security;
revoke all on public.portal_room_presence from public, anon, authenticated;

create or replace function public.portal_room_presence_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.portal_is_member() then raise exception '위원 전용 기능이에요.' using errcode='42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'name',m.name,'team_id',m.team_id,'is_mine',p.member_id=auth.uid(),
      'checked_in_at',p.checked_in_at,'expires_at',p.expires_at
    ) order by p.checked_in_at)
    from public.portal_room_presence p join public.portal_members m on m.id=p.member_id
    where p.expires_at>now() and m.active is not false and m.removed_at is null
  ),'[]'::jsonb);
end
$$;

create or replace function public.portal_room_presence_set(p_present boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.portal_is_member() or auth.uid() is null then
    raise exception '위원 전용 기능이에요.' using errcode='42501';
  end if;
  if p_present is null then raise exception '사용 상태를 선택해 주세요.'; end if;
  if p_present then
    insert into public.portal_room_presence(member_id,checked_in_at,expires_at)
    values(auth.uid(),now(),now()+interval '4 hours')
    on conflict(member_id) do update set checked_in_at=excluded.checked_in_at,expires_at=excluded.expires_at;
  else
    delete from public.portal_room_presence where member_id=auth.uid();
  end if;
  return public.portal_room_presence_list();
end
$$;
revoke execute on function public.portal_room_presence_list(),public.portal_room_presence_set(boolean) from public,anon;
grant execute on function public.portal_room_presence_list(),public.portal_room_presence_set(boolean) to authenticated;
notify pgrst,'reload schema';
commit;

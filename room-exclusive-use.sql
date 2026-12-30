-- EFWork: exclusive committee-room requests. Existing reservations remain unchanged.
begin;
alter table public.portal_room_meta add column if not exists exclusive_use boolean not null default false;

create or replace function public.portal_room_summary(p_room public.portal_records,p_meta public.portal_room_meta)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  owns_or_manages boolean := p_room.created_by=auth.uid() or public.portal_room_can_manage();
  may_show boolean := p_meta.record_id is not null or public.portal_can_view_entry(p_room.kind,p_room.calendar_scope,p_room.team_id,p_room.meeting_team_ids);
begin
  return jsonb_build_object(
    'id',p_room.id,'title',case when may_show then p_room.title else '위원회실 사용' end,
    'purpose',coalesce(p_meta.purpose,'other'),
    'exclusive_use',coalesce(p_meta.exclusive_use,false),
    'decision',coalesce(p_meta.decision,case p_room.status when 'todo' then 'pending' when 'cancelled' then 'withdrawn' else 'approved' end),
    'start_at',p_room.start_at,'end_at',p_room.end_at,'created_at',p_room.created_at,
    'team_id',case when may_show then p_room.team_id else null end,
    'applicant',case when may_show then (select m.name from public.portal_members m where m.id=p_room.created_by) else null end,
    'is_mine',p_room.created_by=auth.uid(),
    'note',case when owns_or_manages then p_room.description else null end,
    'reason',case when owns_or_manages then p_meta.reason else null end,
    'reviewed_at',p_meta.reviewed_at
  );
end
$$;

create or replace function public.portal_room_create_exclusive(
  p_title text,p_purpose text,p_note text,p_start timestamptz,p_end timestamptz,p_exclusive boolean default false
) returns uuid language plpgsql security definer set search_path='' as $$
declare new_id uuid;
begin
  -- The existing creation function checks membership, time and overlapping reservations.
  new_id := public.portal_room_create(p_title,p_purpose,p_note,p_start,p_end);
  update public.portal_room_meta set exclusive_use=coalesce(p_exclusive,false) where record_id=new_id;
  return new_id;
end
$$;
revoke all on function public.portal_room_create_exclusive(text,text,text,timestamptz,timestamptz,boolean) from public,anon;
grant execute on function public.portal_room_create_exclusive(text,text,text,timestamptz,timestamptz,boolean) to authenticated;
commit;

begin;
alter table public.portal_records add column if not exists confirmed_slot_id uuid
 references public.portal_meeting_slots(id) on delete set null;
alter table public.portal_records add constraint portal_confirmed_slot_kind
 check (confirmed_slot_id is null or kind='meeting');

create or replace function public.portal_validate_confirmed_slot()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.confirmed_slot_id is not null and not exists (
  select 1 from public.portal_meeting_slots s where s.id=new.confirmed_slot_id
   and s.record_id=new.id and s.start_at=new.start_at and s.end_at=new.end_at
 ) then raise exception 'Confirmed time must match a meeting slot'; end if;
 return new;
end $$;
create trigger portal_confirmed_slot_guard before insert or update of confirmed_slot_id,start_at,end_at
 on public.portal_records for each row execute function public.portal_validate_confirmed_slot();
commit;

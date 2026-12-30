-- Link festival programs to the campus building directory.
begin;
alter table public.portal_festival_info add column if not exists building_code text;
alter table public.portal_festival_info drop constraint if exists festival_program_building_code_check;
alter table public.portal_festival_info add constraint festival_program_building_code_check
 check (building_code is null or (category='program' and building_code ~ '^[0-9]{3}$'));
create index if not exists festival_program_building_idx on public.portal_festival_info(festival_type,building_code) where category='program';
commit;

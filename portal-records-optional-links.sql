-- Links on committee posts are optional. Keep older clients safe if they send null.
alter table public.portal_records
 alter column resource_url drop not null,
 alter column result_url drop not null;

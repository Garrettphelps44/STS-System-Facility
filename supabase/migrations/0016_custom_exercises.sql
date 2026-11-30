-- =====================================================================
-- STS Facility — the facility's own exercises
-- Migration 16. Requires 0001-0015.
--
-- The exercise database (EXDB) is built into the app, with a workload
-- coefficient per movement. A coach can now add a movement that isn't in
-- it, from the exercise search (program calendar and Floor Log). It's
-- shared by every coach in the facility and shows in every exercise
-- search from then on. It has no coefficient, so it carries no workload
-- (ASC) value — just the name.
--
-- Safe to re-run. Members read; owner/coach write.
-- =====================================================================

create table if not exists public.custom_exercises (
  id          uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.facilities(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 80),
  created_at  timestamptz not null default now()
);
-- One of each name per facility, ignoring case and outer spaces.
create unique index if not exists custom_exercises_name_uniq
  on public.custom_exercises (facility_id, lower(trim(name)));

alter table public.custom_exercises enable row level security;

drop policy if exists custom_exercises_select on public.custom_exercises;
create policy custom_exercises_select on public.custom_exercises
  for select using (public.is_facility_member(facility_id));

drop policy if exists custom_exercises_write on public.custom_exercises;
create policy custom_exercises_write on public.custom_exercises
  for all using (public.can_write_facility(facility_id))
  with check (public.can_write_facility(facility_id));

-- =====================================================================
-- STS Facility — coach edits to a built program (whole program or one athlete)
-- Migration 15. Requires 0001-0014.
--
-- Programs aren't stored day by day: Build Program generates every day
-- from the program's settings. So a coach's change to a day (swap an
-- exercise, change sets x reps) is stored here as an edit that's laid on
-- top of the generated day wherever it's shown — the calendar popup and
-- Floor Log.
--
--   athlete_id null  = the whole program (everyone on it)
--   athlete_id set   = that athlete only; everyone else keeps the plan
--   week_to = week_from  → that one day
--   week_to null         → that day and every week after
--   block_index/row_index → which exercise in the generated day
--   original_ex       → the generated exercise it replaced; if the program
--                       is later rebuilt and that spot holds something
--                       else, the edit simply stops applying (never lands
--                       on the wrong exercise)
--   exercise / vol    → the change (null = keep the generated one)
--
-- Safe to re-run. Coach/owner write. Members read, except an athlete only
-- sees whole-program edits and their own (never a teammate's).
-- =====================================================================

create table if not exists public.program_edits (
  id          uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.facilities(id) on delete cascade,
  program_id  uuid not null,
  athlete_id  uuid,
  day_index   int  not null check (day_index >= 0),
  week_from   int  not null check (week_from between 1 and 52),
  week_to     int  check (week_to is null or week_to between week_from and 52),
  block_index int  not null check (block_index >= 0),
  row_index   int  not null check (row_index >= 0),
  original_ex text not null,
  exercise    text,
  vol         text,
  created_at  timestamptz not null default now(),
  check (exercise is not null or vol is not null),
  -- Same composite-key pattern as everything else: an edit can only point
  -- at a program / athlete in its own facility. Deleting either deletes
  -- its edits.
  foreign key (program_id, facility_id) references public.programs (id, facility_id) on delete cascade,
  foreign key (athlete_id, facility_id) references public.athletes (id, facility_id) on delete cascade
);
create index if not exists program_edits_program_idx on public.program_edits(program_id);

alter table public.program_edits enable row level security;

drop policy if exists program_edits_select on public.program_edits;
create policy program_edits_select on public.program_edits
  for select using (
    public.is_facility_member(facility_id)
    and (
      public.facility_role(facility_id) in ('owner', 'coach')
      or athlete_id is null
      or athlete_id = public.my_athlete_id(facility_id)
    )
  );

drop policy if exists program_edits_write on public.program_edits;
create policy program_edits_write on public.program_edits
  for all using (public.can_write_facility(facility_id))
  with check (public.can_write_facility(facility_id));

-- =====================================================================
-- STS Facility — no default program
-- Migration 23. Requires 0001-0022.
--
-- An athlete with no program used to follow the facility's newest one.
-- Now they have none until the coach sets it. So that nobody already on
-- the roster goes blank, this pins each unassigned athlete to the program
-- they are following today (their facility's newest).
--
-- Run this BEFORE deploying. Safe to re-run: the pinning happens only the
-- first time (the facilities column it adds marks it as done), so athletes
-- added later stay unassigned. Logged data is not touched. Athletes added
-- between this run and the deploy will show "Not set".
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'facilities' and column_name = 'default_program_retired'
  ) then
    alter table public.facilities add column default_program_retired boolean not null default true;

    update public.athletes a
    set program_id = p.id
    from (
      select distinct on (facility_id) facility_id, id
      from public.programs
      order by facility_id, created_at desc
    ) p
    where a.facility_id = p.facility_id and a.program_id is null;
  end if;
end $$;

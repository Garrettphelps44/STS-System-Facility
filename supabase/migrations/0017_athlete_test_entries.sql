-- =====================================================================
-- STS Facility — athletes record their own daily data
-- Migration 17. Requires 0001-0016.
--
-- Floor Log has a "Record data" button (body weight, jump height, any
-- Tracker metric). It saves to test_entries, which until now only
-- coaches and owners could write.
--
-- What this adds — and nothing more:
--   test_entries: an athlete may INSERT and UPDATE rows for their own
--     athlete record. No DELETE — removing an entry stays coach-only.
-- Reads are unchanged — athletes already only see their own rows.
-- Permissive policies OR together, so the existing coach/owner policy
-- is untouched. Safe to re-run.
-- =====================================================================

drop policy if exists test_entries_athlete_insert on public.test_entries;
create policy test_entries_athlete_insert on public.test_entries
  for insert with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
  );

drop policy if exists test_entries_athlete_update on public.test_entries;
create policy test_entries_athlete_update on public.test_entries
  for update
  using (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
  )
  with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
  );

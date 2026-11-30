-- =====================================================================
-- STS Facility — athletes log their own Floor Log
-- Migration 14. Requires 0001-0013.
--
-- An athlete login (invited, pinned to one athletes row via
-- facility_members.athlete_id) now lands on Floor Log for themselves only
-- and can fill it out. Until now every write was owner/coach only.
--
-- What this adds — and nothing more:
--   floor_sessions: an athlete may INSERT and UPDATE their own sessions
--     (opening a day creates it; the PSC auto-fill and training-day pick
--     update it). No DELETE — cancelling a whole session stays coach-only.
--   floor_logs: an athlete may INSERT / UPDATE / DELETE set rows that are
--     theirs AND sit in a session that is theirs (removing an exercise or
--     switching the day deletes its set rows). Checking the session too
--     stops a row tagged with their own athlete_id being slipped into a
--     teammate's session.
-- Reads are unchanged — athletes already only see their own rows.
-- Permissive policies OR together, so the existing coach/owner policies
-- are untouched. Safe to re-run.
-- =====================================================================

drop policy if exists floor_sessions_athlete_insert on public.floor_sessions;
create policy floor_sessions_athlete_insert on public.floor_sessions
  for insert with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
  );

drop policy if exists floor_sessions_athlete_update on public.floor_sessions;
create policy floor_sessions_athlete_update on public.floor_sessions
  for update
  using (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
  )
  with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
  );

drop policy if exists floor_logs_athlete_write on public.floor_logs;
create policy floor_logs_athlete_write on public.floor_logs
  for all
  using (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
    and exists (
      select 1 from public.floor_sessions s
      where s.id = floor_logs.session_id and s.athlete_id = floor_logs.athlete_id
    )
  )
  with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
    and exists (
      select 1 from public.floor_sessions s
      where s.id = floor_logs.session_id and s.athlete_id = floor_logs.athlete_id
    )
  );

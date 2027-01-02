-- =====================================================================
-- STS Facility — reps "each side"
-- Migration 24. Requires 0001-0023.
--
-- floor_logs.each_side: the reps on this set are per side ("5 each"), so
-- the workload math counts them twice (10). Sets already logged stay as
-- they were scored.
--
-- Run this BEFORE deploying. Safe to re-run. RLS is unchanged: a column on
-- floor_logs, covered by its existing policies.
-- =====================================================================

alter table public.floor_logs add column if not exists each_side boolean not null default false;

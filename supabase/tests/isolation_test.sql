-- =====================================================================
-- RLS ISOLATION TEST
--
-- Proves the multi-facility isolation from 0001_schema.sql /
-- 0002_policies.sql actually holds: creates two facilities with two
-- owner users (plus one athlete-role user), inserts data into each,
-- then reads as each user and confirms cross-facility rows never come
-- back — including the athlete-role case, where a facility-A athlete
-- must not even see their own facility's OTHER athlete's rows.
--
-- HOW TO RUN
--   Paste this whole file into the Supabase SQL Editor and run it, or:
--     supabase db execute -f supabase/tests/isolation_test.sql
--   Either way it must run as the `postgres` / service-role connection
--   (it inserts directly into auth.users, which normal API roles can't
--   do) — the SQL Editor already connects that way.
--
--   RUN THIS ONLY AGAINST A DEV/STAGING PROJECT. It creates and deletes
--   throwaway auth.users rows with fixed test UUIDs.
--
-- HOW TO READ THE OUTPUT
--   Every check inserts one row into a scratch results table instead of
--   raising immediately, so one failure doesn't stop the rest of the
--   suite from running. The final SELECT at the bottom prints every
--   check with PASS/FAIL, and the last statement raises an exception
--   (visible as a red ERROR) if anything failed. All PASS + no ERROR at
--   the bottom = isolation confirmed.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Fixed test IDs (deterministic so this script is safe to re-run)
-- ---------------------------------------------------------------------
--   USER_A_OWNER   11111111-1111-1111-1111-111111111111  (facility A, owner)
--   USER_A_ATHLETE 11111111-1111-1111-1111-111111111112  (facility A, athlete role, pinned to ATHLETE_A1)
--   USER_B_OWNER   22222222-2222-2222-2222-222222222222  (facility B, owner)
--   FACILITY_A     aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa
--   FACILITY_B     bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb
--   ATHLETE_A1     a1111111-0000-0000-0000-000000000001  (facility A — USER_A_ATHLETE's own record)
--   ATHLETE_A2     a2222222-0000-0000-0000-000000000002  (facility A — a teammate, NOT USER_A_ATHLETE's own record)
--   ATHLETE_B1     b1111111-0000-0000-0000-000000000001  (facility B)
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 1. Clean slate + scratch results table
-- ---------------------------------------------------------------------
delete from public.facilities where id in
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
delete from auth.users where id in
  ('11111111-1111-1111-1111-111111111111',
   '11111111-1111-1111-1111-111111111112',
   '22222222-2222-2222-2222-222222222222');

drop table if exists _test_results;
create temporary table _test_results (
  seq         serial primary key,
  check_name  text not null,
  passed      boolean not null,
  detail      text
);
-- Assertions below run as role `authenticated`, which isn't the owner of
-- this temp table (the connecting role, typically `postgres`, is) — grant
-- it explicitly so the impersonated checks can log their own results.
grant select, insert on _test_results to authenticated;
-- `seq serial` implicitly created a sequence backing the default; INSERT
-- needs nextval() on it too, which is a SEPARATE privilege from the table
-- grant above — without this, every impersonated INSERT below fails with
-- "permission denied for sequence _test_results_seq_seq".
do $$
begin
  execute format('grant usage, select on sequence %s to authenticated', pg_get_serial_sequence('_test_results', 'seq'));
end $$;

-- ---------------------------------------------------------------------
-- 2. Seed data — run as the elevated connection role (bypasses RLS as
--    table owner, same as any migration), so no impersonation needed yet.
-- ---------------------------------------------------------------------

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner-a@isolation-test.local',   '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb),
  ('11111111-1111-1111-1111-111111111112', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'athlete-a@isolation-test.local', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner-b@isolation-test.local',   '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb)
on conflict (id) do nothing;
-- If this insert errors on a NOT NULL column, your Supabase project's
-- auth.users schema requires more columns than this minimal set — add
-- the missing one(s) (commonly: confirmation_token, recovery_token,
-- email_change_token_new, email_change — Postgres empty string '' is a
-- safe value for all of them).

insert into public.facilities (id, name, created_by)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Isolation Test — Facility A', '11111111-1111-1111-1111-111111111111'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Isolation Test — Facility B', '22222222-2222-2222-2222-222222222222');

insert into public.athletes (id, facility_id, name, sport, sex, grad_year)
values
  ('a1111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Athlete A1 (self)',     'Football', 'M', 2027),
  ('a2222222-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Athlete A2 (teammate)', 'Football', 'M', 2027),
  ('b1111111-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Athlete B1',            'Soccer',   'F', 2026);

insert into public.facility_members (facility_id, user_id, role, athlete_id)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'owner',   null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111112', 'athlete', 'a1111111-0000-0000-0000-000000000001'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 'owner',   null);

insert into public.metrics (facility_id, key, label, unit, higher_is_better)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'vert', 'Vertical', 'in', true),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'vert', 'Vertical', 'in', true);

insert into public.custom_formulas (facility_id, anchor_metric_key, label, expr, data_used)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'vert', 'Vert x2', 'vertical * 2', 'today'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'vert', 'Vert x2', 'vertical * 2', 'today');

insert into public.test_entries (facility_id, athlete_id, date, metric_key, value)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', current_date, 'vert', 28),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002', current_date, 'vert', 26),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001', current_date, 'vert', 22);

insert into public.attendance (facility_id, athlete_id, date, status)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', current_date, 'present'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001', current_date, 'present');

insert into public.programs (facility_id, name, system, constraints, start_date)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Facility A Fall Program', 'sts-v1', '{}'::jsonb, current_date),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Facility B Fall Program', 'sts-v1', '{}'::jsonb, current_date);

-- Added with 0015: program edits — one whole-program edit per facility,
-- plus athlete-only edits for A1 (the athlete login's own) and A2 (a teammate).
insert into public.program_edits (facility_id, program_id, athlete_id, day_index, week_from, week_to, block_index, row_index, original_ex, exercise)
select p.facility_id, p.id, x.athlete_id::uuid, 0, 1, null, 2, 0, 'Back Squat', 'front squat'
from public.programs p
join (values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', null)
) as x(facility_id, athlete_id) on p.facility_id = x.facility_id::uuid;

-- Added with 0016: one custom exercise per facility.
insert into public.custom_exercises (facility_id, name)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Facility A Sled Carry'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Facility B Sled Carry');

-- Added Phase 5.5 (0008_facility_branding.sql) — these facilities were
-- seeded directly above, not through create_facility(), so they need an
-- explicit branding row the way a real signup would get automatically.
insert into public.facility_branding (facility_id, display_name)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Isolation Test — Facility A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Isolation Test — Facility B');

-- Added this session: seed data for the five tables that had never had
-- isolation coverage since they were introduced (teams/team_members,
-- report_shares in Phase 2; invites in Phase 3; floor_sessions in Phase
-- 4/Step 24; assessments in Phase 4/Step 26). All new IDs below use an
-- 'a'-prefix (facility A) / 'b'-prefix (facility B) scheme matching the
-- existing athlete/facility ID convention, with a second digit per table
-- so nothing collides with the IDs already declared above.

insert into public.teams (id, facility_id, name)
values
  ('a3333333-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Team A'),
  ('b3333333-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Team B');

insert into public.team_members (team_id, athlete_id, facility_id)
values
  ('a3333333-0000-0000-0000-000000000001', 'a1111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('a3333333-0000-0000-0000-000000000001', 'a2222222-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('b3333333-0000-0000-0000-000000000001', 'b1111111-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

-- Added with 0009 (attendance per team): a second facility-A team with
-- athlete A1 on BOTH teams, so per-team attendance marks can be tested.
-- (This file needs 0009_attendance_per_team.sql applied first.)
insert into public.teams (id, facility_id, name)
values ('a3444444-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Team A2');
insert into public.team_members (team_id, athlete_id, facility_id)
values ('a3444444-0000-0000-0000-000000000002', 'a1111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

insert into public.report_shares (id, facility_id, athlete_id)
values
  ('a6111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001'),
  ('a6222222-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002'),
  ('b6111111-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001');

insert into public.invites (id, facility_id, role)
values
  ('a9111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'coach'),
  ('b9111111-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'coach');

insert into public.floor_sessions (id, facility_id, athlete_id, date, projected)
values
  ('a7111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', current_date, 100),
  ('a7222222-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002', current_date, 90),
  ('b7111111-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001', current_date, 80);

-- floor_logs seeded here, not up near test_entries/attendance, because it
-- needs a real floor_sessions row to reference via session_id — the table
-- was reshaped in 0005_floor_log.sql (Phase 4/Step 24) from a flat
-- date/exercise/sets/reps/weight row to one row per logged SET, keyed to
-- a session. This script's original floor_logs seed predates that
-- reshape and was still using the old columns until this session, which
-- is why running this file errored on "column date does not exist"
-- before any of the new checks below even had a chance to run.
insert into public.floor_logs (facility_id, athlete_id, session_id, exercise_index, exercise, set_index, weight, reps)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'a7111111-0000-0000-0000-000000000001', 0, 'Back Squat', 0, 225, 5),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002', 'a7222222-0000-0000-0000-000000000002', 0, 'Back Squat', 0, 205, 5),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001', 'b7111111-0000-0000-0000-000000000001', 0, 'Trap Bar Deadlift', 0, 275, 5);

insert into public.assessments (id, facility_id, athlete_id, psc, assessed_on)
values
  ('a8111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 500, current_date),
  ('a8222222-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002', 480, current_date),
  ('b8111111-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001', 300, current_date);

-- ---------------------------------------------------------------------
-- 3. Assertion checks — each block impersonates one user (SET LOCAL
--    ROLE authenticated + the request.jwt.claims sub PostgREST would
--    set for that user) inside its own transaction, so RLS is actually
--    enforced rather than bypassed as it would be under the elevated
--    connection role used for seeding above.
-- ---------------------------------------------------------------------

-- 3a. Positive control: owner A can see their own facility's data.
--     (Runs first so a "PASS" on every negative check below can't just
--     mean RLS is silently blocking everything, including legit reads.)
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A sees own facility athletes (expect 2)',
    count(*) = 2,
    'got ' || count(*) || ' row(s)'
  from public.athletes where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
commit;

-- 3b. Negative: owner A reading facility B's athletes returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B athletes',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.athletes where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3c. Negative: owner A reading facility B's floor_logs returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B floor_logs',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.floor_logs where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3d. Negative: owner A reading facility B's attendance returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B attendance',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.attendance where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3e. Negative: owner A reading facility B's test_entries returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B test_entries',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.test_entries where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3f. Negative: owner A reading facility B's programs returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B programs',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.programs where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3g. Athlete-role own-record check: USER_A_ATHLETE reading athletes in
--     their OWN facility sees exactly one row, and it's their own —
--     not their teammate ATHLETE_A2's.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A sees only own athlete row within facility A',
    count(*) = 1 and bool_and(id = 'a1111111-0000-0000-0000-000000000001'),
    'got ' || count(*) || ' row(s): ' || coalesce(string_agg(id::text, ', '), '(none)')
  from public.athletes where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
commit;

-- 3h. Athlete-role own-record check on a child table: USER_A_ATHLETE
--     cannot see teammate ATHLETE_A2's floor_logs, even within the same
--     facility.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A cannot read teammate''s floor_logs',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.floor_logs where athlete_id = 'a2222222-0000-0000-0000-000000000002';
commit;

-- 3i. Athlete-role own-record check, positive half: USER_A_ATHLETE CAN
--     see their own floor_logs (proves 3h isn't just blocking everything).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A can read own floor_logs',
    count(*) = 1,
    'got ' || count(*) || ' row(s)'
  from public.floor_logs where athlete_id = 'a1111111-0000-0000-0000-000000000001';
commit;

-- 3j. Athlete-role cross-facility check: USER_A_ATHLETE reading facility
--     B returns nothing (facility isolation applies to every role).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A cannot read facility B athletes',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.athletes where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3k. Bonus — write isolation, not just read: owner A attempting to
--     INSERT a row claiming facility B must be rejected by the WITH
--     CHECK clause, not merely hidden afterward.
--
--     Note this block ends in COMMIT, not ROLLBACK: the inner
--     BEGIN/EXCEPTION in the DO block already establishes its own
--     implicit savepoint, so when the insert is correctly rejected,
--     only that failed insert is discarded — the _test_results row
--     logged in the EXCEPTION branch survives and needs to be
--     committed to show up in the report below. (A ROLLBACK here would
--     silently erase this check's own result along with everything
--     else.) In the unexpected case where the bad insert actually
--     succeeds, the leftover row is still swept up by the cascading
--     DELETE in step 5 below.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.attendance (facility_id, athlete_id, date, status)
      values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b1111111-0000-0000-0000-000000000001', current_date + 1, 'present');
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B attendance', false, 'insert succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B attendance', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3l. Added Phase 5.5: positive control — owner A can read their own
--     facility's branding row.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A sees own facility_branding row',
    count(*) = 1,
    'got ' || count(*) || ' row(s)'
  from public.facility_branding where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
commit;

-- 3m. Negative: owner A reading facility B's branding returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B facility_branding',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.facility_branding where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3n. Write isolation on facility_branding, same pattern as 3k: owner A
--     attempting to UPDATE facility B's branding must affect zero rows.
--     (This table's write policy is owner-only, not owner+coach like
--     everything else — that role distinction was verified separately,
--     live, against a real coach-role account during the Phase 5.5
--     session; this check only re-confirms the cross-facility half.)
--
--     NOT a data-modifying CTE (`with attempt as (update ... returning
--     ...) insert into ... select ... from attempt`) — that form was
--     tried first and reliably threw `relation "facility" does not
--     exist` in the Supabase SQL Editor specifically, even though the
--     identical UPDATE run bare (no CTE) proved the RLS logic itself is
--     correct (own-facility update succeeds, cross-facility update
--     silently affects 0 rows, no policy violation). Root-caused to the
--     editor's own handling of that query shape, not a real bug — a
--     plain UPDATE + GET DIAGNOSTICS inside a DO block sidesteps it.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare
    affected int;
  begin
    update public.facility_branding
    set display_name = 'HIJACKED'
    where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics affected = row_count;
    insert into _test_results (check_name, passed, detail)
    values (
      'owner A cannot write into facility B facility_branding',
      affected = 0,
      'update affected ' || affected || ' row(s)'
    );
  end $$;
commit;

-- 3o. Negative: owner A reading facility B's teams returns nothing.
--     (No athlete_id column on this table — same shape as programs/3f.)
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B teams',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.teams where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3p. Negative: owner A reading facility B's team_members returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B team_members',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.team_members where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3q. Athlete-role own-record check: athlete A cannot see teammate A2's
--     team_members row, even within the same facility.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A cannot read teammate''s team_members row',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.team_members where athlete_id = 'a2222222-0000-0000-0000-000000000002';
commit;

-- 3r. Negative: owner A reading facility B's report_shares returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B report_shares',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.report_shares where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3s. Athlete-role own-record check: athlete A cannot see teammate A2's
--     report_shares row.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A cannot read teammate''s report_shares row',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.report_shares where athlete_id = 'a2222222-0000-0000-0000-000000000002';
commit;

-- 3t. Negative: owner A reading facility B's invites returns nothing.
--     (invites_select is can_write_facility-gated, not athlete-narrowed
--     — this check covers facility isolation only, not the separate
--     owner-vs-coach-vs-athlete permission question.)
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B invites',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.invites where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3u. Negative: owner A reading facility B's floor_sessions returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B floor_sessions',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.floor_sessions where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3v. Athlete-role own-record check: athlete A cannot see teammate A2's
--     floor_sessions row.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A cannot read teammate''s floor_sessions row',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.floor_sessions where athlete_id = 'a2222222-0000-0000-0000-000000000002';
commit;

-- 3w. Negative: owner A reading facility B's assessments returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B assessments',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.assessments where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3x. Athlete-role own-record check: athlete A cannot see teammate A2's
--     assessments row.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'athlete A cannot read teammate''s assessments row',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.assessments where athlete_id = 'a2222222-0000-0000-0000-000000000002';
commit;

-- 3y. Added with 0009: the same athlete on two teams keeps two separate
--     attendance marks for the same date (the bug this migration fixes).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    begin
      insert into public.attendance (facility_id, athlete_id, team_id, date, status)
      values
        ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'a3333333-0000-0000-0000-000000000001', current_date + 3, 'present'),
        ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'a3444444-0000-0000-0000-000000000002', current_date + 3, 'absent');
      select count(*) into n from public.attendance
        where athlete_id = 'a1111111-0000-0000-0000-000000000001' and date = current_date + 3;
      insert into _test_results (check_name, passed, detail)
      values ('same athlete + same date on two teams keeps two separate marks', n = 2, 'got ' || n || ' row(s)');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('same athlete + same date on two teams keeps two separate marks', false, 'insert failed: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3z. Added with 0009: an attendance mark can't claim facility A while
--     pointing at facility B's team (composite foreign key).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.attendance (facility_id, athlete_id, team_id, date, status)
      values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'b3333333-0000-0000-0000-000000000001', current_date + 4, 'present');
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot attach a facility A mark to facility B''s team', false, 'insert succeeded — the foreign key did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot attach a facility A mark to facility B''s team', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3aa. Added with 0009: deleting a team keeps its attendance marks
--      (detached, team_id -> null) instead of deleting or blocking.
--      Uses the two marks 3y created on date current_date + 3.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare total int; detached int;
  begin
    begin
      delete from public.teams where id = 'a3444444-0000-0000-0000-000000000002';
      select count(*) into total from public.attendance
        where athlete_id = 'a1111111-0000-0000-0000-000000000001' and date = current_date + 3;
      select count(*) into detached from public.attendance
        where athlete_id = 'a1111111-0000-0000-0000-000000000001' and date = current_date + 3 and team_id is null;
      insert into _test_results (check_name, passed, detail)
      values ('deleting a team keeps its attendance marks (detached)', total = 2 and detached = 1, total || ' mark(s) remain, ' || detached || ' detached');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('deleting a team keeps its attendance marks (detached)', false, 'delete failed: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ab. Added with 0013: owner A reading facility B's custom_formulas
--      returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select
    'owner A cannot read facility B custom_formulas',
    count(*) = 0,
    'got ' || count(*) || ' row(s)'
  from public.custom_formulas where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3ac. Added with 0013: write isolation on custom_formulas, same pattern
--      as 3k — owner A inserting a formula claiming facility B is rejected.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.custom_formulas (facility_id, anchor_metric_key, label, expr)
      values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'vert', 'Injected', 'vertical');
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B custom_formulas', false, 'insert succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B custom_formulas', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ad. Added with 0013: athlete A (read-only role) cannot add a formula
--      even in their own facility.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.custom_formulas (facility_id, anchor_metric_key, label, expr)
      values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'vert', 'Athlete edit', 'vertical');
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot write custom_formulas', false, 'insert succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot write custom_formulas', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ae. Added with 0014: positive — athlete A CAN open (insert) their own Floor Log session.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.floor_sessions (facility_id, athlete_id, date) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', current_date + 1);
      insert into _test_results (check_name, passed, detail)
      values ('athlete A can open own floor session', true, 'write succeeded');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A can open own floor session', false, 'write was rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3af. Added with 0014: positive — athlete A CAN log a set in their own session.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.floor_logs (facility_id, athlete_id, session_id, exercise_index, exercise, set_index, weight, reps) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'a7111111-0000-0000-0000-000000000001', 0, 'Back Squat', 1, 235, 5);
      insert into _test_results (check_name, passed, detail)
      values ('athlete A can log a set in own session', true, 'write succeeded');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A can log a set in own session', false, 'write was rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ag. Added with 0014: negative — athlete A cannot open a session for teammate A2.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.floor_sessions (facility_id, athlete_id, date) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002', current_date + 2);
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot open a teammate''s floor session', false, 'write succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot open a teammate''s floor session', true, 'write correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ah. Added with 0014: negative — athlete A cannot slip a set (tagged as their own) into teammate A2's session.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.floor_logs (facility_id, athlete_id, session_id, exercise_index, exercise, set_index, weight, reps) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'a7222222-0000-0000-0000-000000000002', 0, 'Back Squat', 1, 999, 1);
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot log into a teammate''s session', false, 'write succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot log into a teammate''s session', true, 'write correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ai. Added with 0014: athlete A's UPDATE of teammate A2's set changes
--      nothing (RLS hides the row, so 0 rows are touched).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.floor_logs set weight = 999 where athlete_id = 'a2222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot edit a teammate''s sets', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3aj. Added with 0014: athlete A cannot delete their own whole session
--      (cancelling a session stays coach-only) — 0 rows deleted.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    delete from public.floor_sessions where id = 'a7111111-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot delete a floor session', n = 0, n || ' row(s) deleted');
  end $$;
commit;

-- 3ak. Added with 0015: owner A reading facility B's program_edits returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select 'owner A cannot read facility B program_edits', count(*) = 0, 'got ' || count(*) || ' row(s)'
  from public.program_edits where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3al. Added with 0015: owner A cannot write an edit into facility B.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.program_edits (facility_id, program_id, day_index, week_from, block_index, row_index, original_ex, exercise)
      select facility_id, id, 0, 1, 2, 0, 'Back Squat', 'injected' from public.programs where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
      if found then
        insert into _test_results (check_name, passed, detail)
        values ('owner A cannot write into facility B program_edits', false, 'insert succeeded — RLS did not block it');
      else
        insert into _test_results (check_name, passed, detail)
        values ('owner A cannot write into facility B program_edits', true, 'facility B program not even visible — nothing inserted');
      end if;
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B program_edits', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3am. Added with 0015: athlete A cannot edit the program (coach-only), even
--      for themselves.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.program_edits (facility_id, program_id, athlete_id, day_index, week_from, block_index, row_index, original_ex, exercise)
      select facility_id, id, 'a1111111-0000-0000-0000-000000000001', 0, 1, 2, 0, 'Back Squat', 'athlete edit' from public.programs where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot write program_edits', false, 'insert succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot write program_edits', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3an. Added with 0015: athlete A cannot see a teammate's athlete-only edits.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select 'athlete A cannot read a teammate''s program edits', count(*) = 0, 'got ' || count(*) || ' row(s)'
  from public.program_edits where athlete_id = 'a2222222-0000-0000-0000-000000000002';
commit;

-- 3ao. Added with 0015: positive — athlete A sees the whole-program edit and
--      their own (Floor Log needs both to build their day).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select 'athlete A can read whole-program and own program edits',
    count(*) filter (where athlete_id is null) = 1 and count(*) filter (where athlete_id = 'a1111111-0000-0000-0000-000000000001') = 1,
    count(*) filter (where athlete_id is null) || ' whole-program, ' || count(*) filter (where athlete_id = 'a1111111-0000-0000-0000-000000000001') || ' own'
  from public.program_edits;
commit;

-- 3ap. Added with 0016: owner A reading facility B's custom exercises returns nothing.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select 'owner A cannot read facility B custom_exercises', count(*) = 0, 'got ' || count(*) || ' row(s)'
  from public.custom_exercises where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
commit;

-- 3aq. Added with 0016: owner A cannot add an exercise to facility B.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.custom_exercises (facility_id, name) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Injected');
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B custom_exercises', false, 'insert succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A cannot write into facility B custom_exercises', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3ar. Added with 0016: athlete A cannot add to the exercise list (coach-only).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.custom_exercises (facility_id, name) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Athlete Exercise');
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot write custom_exercises', false, 'insert succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot write custom_exercises', true, 'insert correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3as. Added with 0016: positive — athlete A can read their facility's
--      custom exercises (Floor Log's exercise search lists them).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  insert into _test_results (check_name, passed, detail)
  select 'athlete A can read own facility custom_exercises', count(*) = 1, 'got ' || count(*) || ' row(s)'
  from public.custom_exercises where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
commit;

-- 3at. Added with 0017: positive — athlete A can record their own data
--      (Floor Log's Record data button).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.test_entries (facility_id, athlete_id, date, metric_key, value, source)
      values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', current_date + 5, 'vert', 30, 'daily');
      insert into _test_results (check_name, passed, detail)
      values ('athlete A can record own test entry', true, 'write succeeded');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A can record own test entry', false, 'write was rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3au. Added with 0017: positive — athlete A can change their own entry.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.test_entries set value = 31 where athlete_id = 'a1111111-0000-0000-0000-000000000001' and date = current_date + 5 and metric_key = 'vert';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A can update own test entry', n = 1, n || ' row(s) updated');
  end $$;
commit;

-- 3av. Added with 0017: negative — athlete A cannot record data for teammate A2.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.test_entries (facility_id, athlete_id, date, metric_key, value, source)
      values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a2222222-0000-0000-0000-000000000002', current_date + 5, 'vert', 30, 'daily');
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot record a teammate''s test entry', false, 'write succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot record a teammate''s test entry', true, 'write correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3aw. Added with 0017: athlete A's UPDATE of teammate A2's entry changes
--      nothing (RLS hides the row, so 0 rows are touched).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.test_entries set value = 99 where athlete_id = 'a2222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot edit a teammate''s test entry', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3ax. Added with 0017: athlete A cannot delete an entry, even their own.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    delete from public.test_entries where athlete_id = 'a1111111-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot delete a test entry', n = 0, n || ' row(s) deleted');
  end $$;
commit;

-- 3ay. Added with 0018: athlete A cannot record a 'test' entry, only daily ones.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      insert into public.test_entries (facility_id, athlete_id, date, metric_key, value, source)
      values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', current_date + 6, 'vert', 99, 'test');
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot record a test-type entry', false, 'write succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot record a test-type entry', true, 'write correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3az. Added with 0018: athlete A cannot change a test a coach recorded
--      (the seeded vert for today is one) — 0 rows.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.test_entries set value = 99 where athlete_id = 'a1111111-0000-0000-0000-000000000001' and date = current_date and metric_key = 'vert';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot change a coach''s test entry', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3ba. Added with 0018: athlete A cannot turn their daily entry into a test.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  begin
    begin
      update public.test_entries set source = 'test' where athlete_id = 'a1111111-0000-0000-0000-000000000001' and date = current_date + 5 and metric_key = 'vert';
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot relabel a daily entry as a test', false, 'write succeeded — RLS did not block it');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('athlete A cannot relabel a daily entry as a test', true, 'write correctly rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3bb. Added with 0018: a share link with no daily metrics chosen returns
--      no daily rows (A1 has one daily row by now, from 3at).
begin;
  insert into public.report_shares (id, facility_id, athlete_id, token)
  values ('a9111111-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a1111111-0000-0000-0000-000000000001', 'isolation-test-share');
  insert into _test_results (check_name, passed, detail)
  select 'share link hides daily data unless chosen', count(*) = 0, 'got ' || count(*) || ' daily row(s)'
  from jsonb_array_elements(public.get_shared_report('isolation-test-share') -> 'testEntries') e
  where e ->> 'source' = 'daily';
commit;

-- 3bc. Added with 0018: positive — the same link shows a daily metric once
--      it is chosen.
begin;
  update public.report_shares set daily_keys = '{vert}' where token = 'isolation-test-share';
  insert into _test_results (check_name, passed, detail)
  select 'share link shows the chosen daily metric', count(*) = 1, 'got ' || count(*) || ' daily row(s)'
  from jsonb_array_elements(public.get_shared_report('isolation-test-share') -> 'testEntries') e
  where e ->> 'source' = 'daily';
commit;

-- 3bd. Added with 0019: positive — athlete A can mark their own set logged
--      and their own day changed.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int; m int;
  begin
    update public.floor_logs set logged_at = now() where session_id = 'a7111111-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    update public.floor_sessions set edited_at = now() where id = 'a7111111-0000-0000-0000-000000000001';
    get diagnostics m = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A can mark own set logged and own day changed', n > 0 and m = 1, n || ' set(s), ' || m || ' session(s) updated');
  end $$;
commit;

-- 3be. Added with 0019: athlete A cannot do that to teammate A2.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int; m int;
  begin
    update public.floor_logs set logged_at = now() where session_id = 'a7222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    update public.floor_sessions set edited_at = now() where id = 'a7222222-0000-0000-0000-000000000002';
    get diagnostics m = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot mark a teammate''s set or day', n = 0 and m = 0, n || ' set(s), ' || m || ' session(s) updated');
  end $$;
commit;

-- 3bf. Added with 0019: owner A cannot do that in facility B.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int; m int;
  begin
    update public.floor_logs set logged_at = now() where session_id = 'b7111111-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    update public.floor_sessions set edited_at = now() where id = 'b7111111-0000-0000-0000-000000000001';
    get diagnostics m = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('owner A cannot mark facility B sets or days', n = 0 and m = 0, n || ' set(s), ' || m || ' session(s) updated');
  end $$;
commit;

-- 3bg. Added with 0020: positive — owner A can save a tempo-only edit and a
--      removal (neither has an exercise or an amount).
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    begin
      insert into public.program_edits (facility_id, program_id, day_index, week_from, block_index, row_index, original_ex, tempo)
      select facility_id, id, 0, 1, 2, 1, 'Iso Tempo', '3010' from public.programs where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' limit 1;
      get diagnostics n = row_count;
      insert into public.program_edits (facility_id, program_id, day_index, week_from, block_index, row_index, original_ex, removed)
      select facility_id, id, 0, 1, 2, 2, 'Iso Removed', true from public.programs where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' limit 1;
      insert into _test_results (check_name, passed, detail)
      values ('owner A can save tempo and removal edits', n = 1, 'saved');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A can save tempo and removal edits', false, 'rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3bh. Added with 0020: athlete A cannot change tempo or remove an exercise.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.program_edits set tempo = '9999', removed = true;
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot set tempo or removed on program edits', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3bi. Added with 0020: owner A cannot do that in facility B.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.program_edits set tempo = '9999', removed = true where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('owner A cannot set tempo or removed in facility B', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3bj. Added with 0021: athlete A CAN save time and distance on their own set.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.floor_logs set time_sec = 12.5, distance = 20, distance_unit = 'yd' where session_id = 'a7111111-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A can save time and distance on own sets', n > 0, n || ' row(s) changed');
  end $$;
commit;

-- 3bk. Added with 0021: athlete A cannot do that on teammate A2.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.floor_logs set time_sec = 1, distance = 1 where athlete_id = 'a2222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot set time or distance on a teammate', n = 0, n || ' row(s) changed');
  end $$;
commit;

-- 3bl. Added with 0021: owner A cannot do that in facility B.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.floor_logs set time_sec = 1, distance = 1 where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('owner A cannot set time or distance in facility B', n = 0, n || ' row(s) changed');
  end $$;
commit;

-- 3bm. Added with 0021 (Remove set): athlete A cannot delete a teammate's set.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    delete from public.floor_logs where athlete_id = 'a2222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot delete a teammate''s sets', n = 0, n || ' row(s) changed');
  end $$;
commit;

-- 3bn. Added with 0021 (Remove set): athlete A CAN delete a set from their own session.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    delete from public.floor_logs where session_id = 'a7111111-0000-0000-0000-000000000001' and set_index = 1;
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A can remove a set from own session', n = 1, n || ' row(s) changed');
  end $$;
commit;

-- 3bo. Added with 0022: positive — owner A can save an exercise order.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    begin
      insert into public.program_edits (facility_id, program_id, day_index, week_from, block_index, row_index, original_ex, row_order)
      select facility_id, id, 0, 1, 2, 0, '~Iso Block', array['r1', 'r0'] from public.programs where facility_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' limit 1;
      get diagnostics n = row_count;
      insert into _test_results (check_name, passed, detail)
      values ('owner A can save an exercise order', n = 1, n || ' row(s) saved');
    exception when others then
      insert into _test_results (check_name, passed, detail)
      values ('owner A can save an exercise order', false, 'rejected: ' || sqlerrm);
    end;
  end $$;
commit;

-- 3bp. Added with 0022: athlete A cannot change the order.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.program_edits set row_order = array['r0'];
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot change exercise order', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3bq. Added with 0022: owner A cannot change the order in facility B.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.program_edits set row_order = array['r0'] where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('owner A cannot change exercise order in facility B', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3br. Added with 0022: athlete A cannot tag a teammate's sets.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.floor_logs set program_key = '0:r0' where athlete_id = 'a2222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot set program_key on a teammate', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3bs. Added with 0023: athlete A cannot set their own program — only a
-- coach does.
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.athletes set program_id = (select id from public.programs limit 1) where id = 'a1111111-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot set their own program', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- 3bt. Added with 0023: owner A cannot set programs or the migration's
-- marker in facility B. (This needs 0023_no_default_program.sql applied.)
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  do $$
  declare n int; m int;
  begin
    update public.athletes set program_id = null where facility_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics n = row_count;
    update public.facilities set default_program_retired = false where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics m = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('owner A cannot change programs in facility B', n = 0 and m = 0, n || ' athlete(s), ' || m || ' facility row(s) updated');
  end $$;
commit;

-- 3bu. Added with 0024: athlete A cannot mark a teammate's sets "each side".
-- (This needs 0024_reps_each_side.sql applied.)
begin;
  set local role authenticated;
  select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111112', 'role', 'authenticated')::text, true);
  do $$
  declare n int;
  begin
    update public.floor_logs set each_side = true where athlete_id = 'a2222222-0000-0000-0000-000000000002';
    get diagnostics n = row_count;
    insert into _test_results (check_name, passed, detail)
    values ('athlete A cannot set each_side on a teammate', n = 0, n || ' row(s) updated');
  end $$;
commit;

-- ---------------------------------------------------------------------
-- 4. Report — back on the elevated connection role.
-- ---------------------------------------------------------------------
select
  seq,
  case when passed then 'PASS' else 'FAIL' end as result,
  check_name,
  detail
from _test_results
order by seq;

do $$
declare fail_count int;
begin
  select count(*) into fail_count from _test_results where not passed;
  if fail_count > 0 then
    raise exception 'ISOLATION TEST FAILED: % check(s) did not pass — see the report above', fail_count;
  end if;
  raise notice 'ISOLATION TEST PASSED: all % checks confirmed cross-facility isolation holds', (select count(*) from _test_results);
end $$;

-- ---------------------------------------------------------------------
-- 5. Teardown (safe to skip — step 1 re-cleans on the next run anyway)
-- ---------------------------------------------------------------------
delete from public.facilities where id in
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
delete from auth.users where id in
  ('11111111-1111-1111-1111-111111111111',
   '11111111-1111-1111-1111-111111111112',
   '22222222-2222-2222-2222-222222222222');

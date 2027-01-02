# Feature Ideas / Parking Lot

Things flagged during a session as "handle later" so they don't get lost when context clears. Not a roadmap — just a catch net. Promote an item into `STS-Facility-Rebuild-Plan.md` as a real phase/step once it's actually being scheduled.

---

## STS app updates (raised 2026-12-31, planning only)

### 1. Team Report (leaderboard), from Attendance, by team
Status: idea only. Today the 📊 button on each team row in Attendance already ranks that team's athletes by attendance % (all dates).
- A. Add a date range, present/late/missed counts and print to that 📊 pop-up. Small, no database change.
- **B. (suggested)** A Team Report tab in Reports: teams ranked by attendance %, tap a team to rank its athletes, date range, print. Medium, no database change.
- C. B plus test results and training load per team, share link / athletes can see the board. Large, database change.
- To decide: does late count as attended and excused count against (today: yes, yes)? Do athletes see it?

### 2. "5 each" in reps
Status: built and tested 2027-01-01, not pushed. `0024_reps_each_side.sql` has been run. Reps box takes "5 each"; the workload math counts 10. Floor Log cards have an "Each side" button.

### 3. Loaded jump height (OVR)
Status: waiting on their answer.
- A. Today, no build: add a "Loaded Jump" test (in) and record it in the Data row. One number per day, not tied to bar weight; Reports shows a weekly average.
- **B. (suggested if they want it per set)** Height box next to reps on the lift card. Medium, database change.
- C. Import a file exported from the OVR Connect app. Large; need a sample file first (export not confirmed to exist).
- To ask them: one number a day or every set? Which OVR device/app, and can it export?

### 4. 10, 30 and 60 yard
Status: waiting on their answer. Already possible, no build: Tracker → Test Database → Add test → name, unit `s`, **Lower = better** → Track new test.

### 5. No default program; coach sets it in Attendance
Status: built 2027-01-01, not pushed. Run `supabase/migrations/0023_no_default_program.sql` first (it keeps current athletes on the program they follow now).
- Roster "+ Add" and "Upload list" take an optional program and team, or make a new team.
- Attendance has a "Needs a program" box; Floor Log says when an athlete has none.

### On hold: Phase 4, values and progress
1. New lift exercises get a suggested "Closest to" exercise for a workload value (accept, change or "No value"; never average a family).
2. Store the match and borrowed value, mark it "est.", new sets only.
3. Show "1 exercise not counted in ASC" when one has no value.
4. Coaches can rename an exercise or change its "Closest to" without breaking history.
5. "Exercise Progress" in Reports: any exercise's history by date with a chart (athletes see their own; not in share links yet).

Phase 5: mentioned, but its wording was never written down.

### Other to-dos
- Run the permission test (`supabase/tests/isolation_test.sql`) after 0022.
- Before real users: password-reset email setup in Supabase (live URL, custom SMTP) and turn "Confirm email" back on.
- Upload a real facility logo once to test it.
- Later: Stripe billing (Phase 6 in `CLAUDE.md`).

Add entries below as they come up:

<!-- ## <short title>
Raised: <date>, during <context>
<one or two sentences: what it is and why it was deferred rather than built now>
-->

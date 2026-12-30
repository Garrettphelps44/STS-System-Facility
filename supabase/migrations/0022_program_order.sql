-- STS Facility: exercise order on the program, and a tag that places each
-- Floor Log exercise in it.
-- Migration 22. Requires 0001-0021. Run it BEFORE deploying. Safe to re-run.
--   program_edits.row_order - the order of one block's exercises, as set on
--       the program calendar. Build Program and Floor Log both read this.
--   floor_logs.program_key  - which program exercise a logged row came from,
--       so Floor Log can show it in the program's order. It is not an order,
--       and existing rows are not changed.
-- No new policies: the existing rules already cover new columns.

alter table public.program_edits add column if not exists row_order text[];
alter table public.floor_logs add column if not exists program_key text;

-- A change of order is an edit too.
alter table public.program_edits drop constraint if exists program_edits_has_change;
alter table public.program_edits add constraint program_edits_has_change
  check (exercise is not null or vol is not null or tempo is not null or removed is not null or row_order is not null);

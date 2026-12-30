-- STS Facility: tempo and "remove from the plan" on program edits.
-- Migration 20. Requires 0001-0019. Run it BEFORE deploying. Safe to re-run.
--   tempo   - a tempo set by the coach (null = keep the plan's, '' = none)
--   removed - true = exercise taken off the day, false = put back
-- No new policies: the 0015 rules already cover new columns.

alter table public.program_edits add column if not exists tempo text;
alter table public.program_edits add column if not exists removed boolean;

-- An edit used to need an exercise or an amount. A tempo-only change or a
-- removal is an edit too.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.program_edits'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%exercise is not null%'
  loop
    execute format('alter table public.program_edits drop constraint %I', c.conname);
  end loop;

  alter table public.program_edits add constraint program_edits_has_change
    check (exercise is not null or vol is not null or tempo is not null or removed is not null);
end $$;

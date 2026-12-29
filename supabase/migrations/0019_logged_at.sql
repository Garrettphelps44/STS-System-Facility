-- =====================================================================
-- STS Facility — remember what a person actually entered on Floor Log
-- Migration 19. Requires 0001-0018. Run it BEFORE deploying.
--
-- floor_logs.logged_at     — set when a person enters or changes a set or
--                            a warm-up / speed row. Auto-fill never sets
--                            it, so an auto-filled weight isn't "logged".
-- floor_sessions.edited_at — set when a person adds, swaps or removes an
--                            exercise, types a PSC/ASC, or taps Done. A
--                            removed exercise leaves no row behind, so this
--                            has to live on the day.
--
-- A day with either one is never re-seeded by a program change.
--
-- No new policies: the existing coach/owner (0005) and athlete (0014)
-- write rules already cover new columns.
--
-- Safe to re-run: the columns and the one-time backfill only happen the
-- first time. (Re-running the backfill later would wrongly mark newer
-- auto-filled sets as logged.)
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'floor_logs' and column_name = 'logged_at'
  ) then
    alter table public.floor_logs add column logged_at timestamptz;
    alter table public.floor_sessions add column if not exists edited_at timestamptz;

    -- Sets after the first, and rows marked "changed": a person did those.
    update public.floor_logs
       set logged_at = created_at
     where set_index > 0 or purpose like '% · changed';

    -- Up to today, typed and auto-filled can't be told apart on set 1, so
    -- anything filled in counts as logged. Nothing is changed or removed.
    update public.floor_logs l
       set logged_at = l.created_at
      from public.floor_sessions s
     where s.id = l.session_id
       and l.logged_at is null
       and s.date <= current_date
       and (l.weight is not null or l.value is not null or l.tempo is not null);

    -- Days where someone already added or swapped an exercise, or typed
    -- an ASC.
    update public.floor_sessions s
       set edited_at = now()
     where s.asc_override is not null
        or exists (
          select 1 from public.floor_logs l
          where l.session_id = s.id
            and (
              -- an exercise typed into an added or own-session box
              (l.prescribed is null and l.exercise <> '')
              -- an added box on a program day
              or (l.prescribed is null and exists (
                    select 1 from public.floor_logs p
                    where p.session_id = s.id and p.prescribed is not null))
              -- a lift swapped away from what the program prescribed
              or (l.exercise_index < 100 and l.prescribed is not null
                  and l.exercise <> '' and lower(l.exercise) <> lower(l.prescribed))
            )
        );
  end if;
end $$;

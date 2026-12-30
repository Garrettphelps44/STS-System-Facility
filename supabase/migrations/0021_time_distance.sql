-- STS Facility: time and distance on logged sets.
-- Migration 21. Requires 0001-0020. Run it BEFORE deploying. Safe to re-run.
--   time_sec      - seconds
--   distance      - a number, in distance_unit ('yd', 'm', 'ft', 'mi', 'km')
-- No new policies: the floor_logs rules already cover new columns.

alter table public.floor_logs add column if not exists time_sec numeric;
alter table public.floor_logs add column if not exists distance numeric;
alter table public.floor_logs add column if not exists distance_unit text;

-- A set now counts toward ASC only once someone logs it. Days opened ahead
-- of time had a score filled in for them; take it off the ones still in the
-- future that nobody has logged. Past days and today are left as they are.
update public.floor_logs l
set value = null
from public.floor_sessions s
where s.id = l.session_id
  and s.date > current_date
  and l.logged_at is null
  and l.value is not null;

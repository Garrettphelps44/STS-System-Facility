-- =====================================================================
-- STS Facility — daily data kept apart from test data
-- Migration 18. Requires 0001-0017.
--
--   test_entries.source   'test' (Test Database) or 'daily' (Floor Log's
--                         Data row). Everything recorded so far is 'test'.
--   report_shares.daily_keys   which daily metrics a share link may show.
--                         Empty (every existing link) = none.
--   Athletes may now only write 'daily' rows — they can no longer change
--   a test a coach recorded.
--   get_shared_report() is redefined to carry source and rank and to
--   filter daily rows.
--
-- Safe to re-run. Run it right before deploying: the app version before
-- this one can't record athlete data once it has run.
-- =====================================================================

alter table public.test_entries add column if not exists source text not null default 'test';
alter table public.test_entries drop constraint if exists test_entries_source_check;
alter table public.test_entries add constraint test_entries_source_check check (source in ('test', 'daily'));

alter table public.report_shares add column if not exists daily_keys text[] not null default '{}';

drop policy if exists test_entries_athlete_insert on public.test_entries;
create policy test_entries_athlete_insert on public.test_entries
  for insert with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
    and source = 'daily'
  );

drop policy if exists test_entries_athlete_update on public.test_entries;
create policy test_entries_athlete_update on public.test_entries
  for update
  using (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
    and source = 'daily'
  )
  with check (
    public.facility_role(facility_id) = 'athlete'
    and athlete_id = public.my_athlete_id(facility_id)
    and source = 'daily'
  );

create or replace function public.get_shared_report(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_facility_id uuid;
  v_athlete_id uuid;
  v_daily_keys text[];
  v_result jsonb;
begin
  select facility_id, athlete_id, daily_keys
    into v_facility_id, v_athlete_id, v_daily_keys
  from public.report_shares
  where token = p_token
    and (expires_at is null or expires_at > now())
  limit 1;

  if v_athlete_id is null then
    return null;
  end if;

  select jsonb_build_object(
    'athlete', (
      select jsonb_build_object('id', id, 'name', name, 'sport', sport, 'sex', sex)
      from public.athletes
      where id = v_athlete_id and facility_id = v_facility_id
    ),
    'metrics', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'key', key, 'label', label, 'unit', unit, 'higher_is_better', higher_is_better, 'rank', rank
      ) order by created_at), '[]'::jsonb)
      from public.metrics
      where facility_id = v_facility_id and active = true
    ),
    'testEntries', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'date', date, 'metric_key', metric_key, 'value', value, 'source', source
      )), '[]'::jsonb)
      from public.test_entries
      where athlete_id = v_athlete_id and facility_id = v_facility_id
        -- Daily numbers only leave the database for the metrics the coach
        -- chose to show when making this link.
        and (source = 'test' or metric_key = any(v_daily_keys))
    ),
    'attendance', (
      select coalesce(jsonb_agg(jsonb_build_object('date', date, 'status', status)), '[]'::jsonb)
      from public.attendance
      where athlete_id = v_athlete_id and facility_id = v_facility_id
    ),
    'floorSessions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'date', fs.date,
        'projected', fs.projected,
        'total', coalesce(fs.asc_override, sums.total, 0)
      )), '[]'::jsonb)
      from public.floor_sessions fs
      left join (
        select session_id, sum(value) as total
        from public.floor_logs
        group by session_id
      ) sums on sums.session_id = fs.id
      where fs.athlete_id = v_athlete_id and fs.facility_id = v_facility_id
    ),
    'assessment', (
      select jsonb_build_object('psc', psc, 'assessed_on', assessed_on)
      from public.assessments
      where athlete_id = v_athlete_id and facility_id = v_facility_id
    ),
    'branding', (
      select jsonb_build_object(
        'displayName', display_name,
        'logoUrl', logo_url,
        'accentColor', accent_color,
        'accentDim', accent_dim
      )
      from public.facility_branding
      where facility_id = v_facility_id
    )
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function public.get_shared_report(text) to anon;
grant execute on function public.get_shared_report(text) to authenticated;

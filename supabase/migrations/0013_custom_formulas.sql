-- =====================================================================
-- STS Facility — custom formula columns in the Test Database
-- Migration 13. Requires 0001-0012.
--
-- A coach builds a calculated column off one test ("+ ƒ" on its header):
-- a label, an expression in that test's single variable (e.g. "bsq * 0.9"),
-- and which value it uses (today's entry, the athlete's most recent, or
-- their all-time highest). The column is computed in the browser; only the
-- definition is stored here, shared by every coach in the facility.
--
-- Safe to re-run. Same RLS as metrics: any member reads, owner/coach writes.
-- =====================================================================

create table if not exists public.custom_formulas (
  id                uuid primary key default gen_random_uuid(),
  facility_id       uuid not null references public.facilities(id) on delete cascade,
  anchor_metric_key text not null,
  label             text not null,
  expr              text not null,
  data_used         text not null default 'today' check (data_used in ('today', 'latest', 'max')),
  created_at        timestamptz not null default now(),
  -- Pinned to a real test in the SAME facility; deleting the test (metric)
  -- takes its formula columns with it.
  foreign key (facility_id, anchor_metric_key) references public.metrics (facility_id, key) on delete cascade
);
create index if not exists custom_formulas_facility_idx on public.custom_formulas(facility_id);

alter table public.custom_formulas enable row level security;

drop policy if exists custom_formulas_select on public.custom_formulas;
create policy custom_formulas_select on public.custom_formulas
  for select using (public.is_facility_member(facility_id));

drop policy if exists custom_formulas_write on public.custom_formulas;
create policy custom_formulas_write on public.custom_formulas
  for all using (public.can_write_facility(facility_id))
  with check (public.can_write_facility(facility_id));

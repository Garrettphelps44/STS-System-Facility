// A Floor Log day's PSC, from the athlete's Assessment. One place for the
// math so the first-open auto-fill, the ↻ button and a re-test from the
// Assessment tab can never disagree.
import { supabase } from '../../lib/supabase'
import * as api from './floorLogApi'
import * as assessmentApi from '../assessment/assessmentApi'
import * as buildProgramApi from '../build-program/buildProgramApi'
import { mondayISO } from '../build-program/constants'
import { resolveDaySession } from './floorEngine'
import { athleteWeekTotals, progressedPSC } from './progression'

// A program day gets its share of the week's target (high/low, progressed
// off logged weeks); a non-program or own session ("offday") gets an
// average training day's share of the week. `history` can be passed in
// when computing many days at once. Returns null with no assessment.
export function dayPSCFrom(assessment, history, program, date, day) {
  if (assessment?.psc == null) return null
  if (!day.offday) {
    const weekTotals = athleteWeekTotals(history, program, date)
    return progressedPSC(Number(assessment.psc), weekTotals, day.week, day.dayIndex, day.trainingDays || 1)
  }
  const trainingDays = Object.values((program?.constraints || {}).days || {}).filter(Boolean).length || 1
  return Math.round((Number(assessment.psc) / trainingDays) * 100) / 100
}

export async function computeDayPSC(facilityId, athlete, program, date, day) {
  const assessment = await assessmentApi.fetchAssessment(facilityId, athlete.id)
  if (assessment?.psc == null) return { psc: null, assessment }
  const history = day.offday ? [] : await api.fetchAthleteHistory(facilityId, athlete.id)
  return { psc: dayPSCFrom(assessment, history, program, date, day), assessment }
}

// After a re-test: give the athlete's already-opened Floor Log days from
// this week on (Monday) the PSC from their new assessment. Past weeks keep
// the target they trained against (Reports adherence stays true); ↻ in
// Floor Log still updates any single older day. Replaces a typed PSC too
// — the new assessment wins. Returns how many days changed.
export async function refreshAthleteDayPSCs(facilityId, athlete, fromDate = mondayISO()) {
  if (athlete.height_feet == null) return 0
  const { data: sessions, error } = await supabase
    .from('floor_sessions')
    .select('id, date, projected, day_index')
    .eq('facility_id', facilityId)
    .eq('athlete_id', athlete.id)
    .gte('date', fromDate)
  if (error) throw error
  if (!sessions.length) return 0

  // The athlete's own program, else the facility default (newest) — same
  // rule Floor Log uses.
  const programs = await buildProgramApi.fetchPrograms(facilityId)
  const programId = programs.some((p) => p.id === athlete.program_id) ? athlete.program_id : programs[0]?.id
  if (!programId) return 0
  const [program, assessment, history, { data: logs, error: logErr }] = await Promise.all([
    buildProgramApi.fetchProgram(programId),
    assessmentApi.fetchAssessment(facilityId, athlete.id),
    api.fetchAthleteHistory(facilityId, athlete.id),
    supabase.from('floor_logs').select('session_id, prescribed').in('session_id', sessions.map((s) => s.id)),
  ])
  if (logErr) throw logErr
  if (assessment?.psc == null) return 0

  let changed = 0
  for (const s of sessions) {
    const rows = logs.filter((l) => l.session_id === s.id)
    const scheduled = resolveDaySession(program, s.date, s.day_index)
    // Same "own session" rule as FloorLogSession: every exercise added by hand.
    const custom = rows.length > 0 && rows.every((r) => r.prescribed == null)
    const day = custom ? { ...scheduled, offday: true } : scheduled
    const psc = dayPSCFrom(assessment, history, program, s.date, day)
    if (psc == null || (s.projected != null && Math.abs(Number(s.projected) - psc) < 0.005)) continue
    await api.updateSession(s.id, { projected: psc })
    changed++
  }
  return changed
}

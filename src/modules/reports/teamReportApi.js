import { supabase } from '../../lib/supabase'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { fetchMetrics } from './reportsApi'

// Everything one team's report is built from, for its current athletes.
// Reads only, under the same row security as the athlete report.
export async function fetchTeamReportData(facilityId, teamId, athleteIds) {
  const mine = (table, columns) => () => supabase
    .from(table)
    .select(columns)
    .eq('facility_id', facilityId)
    .in('athlete_id', athleteIds)
    .order('id')
  const [metrics, entries, attendance, rawSessions, logs] = await Promise.all([
    fetchMetrics(facilityId),
    fetchAllRows(mine('test_entries', 'athlete_id, date, metric_key, value, source')),
    // This team's marks only: an athlete on two teams has separate ones.
    fetchAllRows(() => supabase
      .from('attendance')
      .select('athlete_id, date, status')
      .eq('facility_id', facilityId)
      .eq('team_id', teamId)
      .order('athlete_id')
      .order('date')),
    fetchAllRows(mine('floor_sessions', 'id, athlete_id, date, projected, asc_override')),
    fetchAllRows(() => mine('floor_logs', 'session_id, value')().not('value', 'is', null)),
  ])
  const sums = {}
  logs.forEach((l) => { sums[l.session_id] = (sums[l.session_id] || 0) + Number(l.value) })
  const sessions = rawSessions.map((s) => ({
    athlete_id: s.athlete_id,
    date: s.date,
    projected: s.projected != null ? Number(s.projected) : null,
    total: s.asc_override != null ? Number(s.asc_override) : (sums[s.id] || 0),
  }))
  return { metrics, entries, attendance, sessions }
}

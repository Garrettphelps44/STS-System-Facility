// The team report: how one Attendance team is moving, as a group. Pure
// math, no ranking of athletes.
//
// "Change" compares each athlete with themselves (first vs latest), then
// averages — so a new or untested athlete can't move the team's number.
// The charts are the team's average per week, or per month once the data
// covers more than 12 weeks.
import { metVal } from '../tracker/metrics'
import { normalizeRange, weekStart } from './reportBuilder'

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
const digitsFor = (m) => (m.key === 'fly' || m.key === 'rsi' ? 2 : 1)

const groupBy = (rows, key) => {
  const map = new Map()
  rows.forEach((r) => {
    const k = key(r)
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(r)
  })
  return map
}

// [{period, rows}] in date order.
const periods = (rows, bucket) =>
  [...groupBy(rows, (r) => bucket(r.date))].sort(([a], [b]) => (a < b ? -1 : 1)).map(([week, list]) => ({ week, rows: list }))

// One metric for the team. `daily` numbers are noisy, so an athlete's
// first and latest are their first and latest weekly averages.
function metricProgress(metric, entries, daily, bucket) {
  const points = entries
    .filter((e) => e.metric_key === metric.key && e.value != null)
    .map((e) => ({ athleteId: e.athlete_id, date: e.date, value: metVal(metric, Number(e.value)) }))
    .filter((p) => p.value != null && !isNaN(p.value))
  if (!points.length) return null
  const athletes = [...groupBy(points, (p) => p.athleteId).values()].map((own) => {
    const series = periods(own, daily ? weekStart : (d) => d).map((p) => mean(p.rows.map((r) => r.value)))
    return { id: own[0].athleteId, first: series[0], latest: series[series.length - 1], compared: series.length > 1 }
  })
  const compared = athletes.filter((a) => a.compared)
  const group = compared.length ? compared : athletes
  const ids = new Set(group.map((a) => a.id))
  const digits = digitsFor(metric)
  const first = compared.length ? mean(compared.map((a) => a.first)) : null
  const latest = mean(group.map((a) => a.latest))
  const change = first == null ? null : Number((latest - first).toFixed(digits))
  const rank = metric.rank !== false
  const better = (a) => (metric.higher_is_better ? a.latest > a.first : a.latest < a.first)
  let dir = 'flat'
  if (change && rank) dir = (metric.higher_is_better ? change > 0 : change < 0) ? 'up' : 'down'
  return {
    key: `${daily ? 'd' : 't'}:${metric.key}`,
    label: metric.label,
    unit: metric.key === 'fly' ? 'mph' : metric.unit || '',
    digits,
    rank,
    first,
    latest,
    change,
    dir,
    tested: athletes.length,
    compared: compared.length,
    improved: rank ? compared.filter(better).length : null,
    // Each athlete counts once per period, however often they recorded.
    weeks: periods(points.filter((p) => ids.has(p.athleteId)), bucket).map(({ week, rows }) => {
      const per = [...groupBy(rows, (r) => r.athleteId).values()].map((own) => mean(own.map((r) => r.value)))
      return { week, avg: mean(per), n: per.length }
    }),
  }
}

const attended = (r) => r.status === 'present' || r.status === 'late'
const pctOf = (rows) => (rows.filter(attended).length / rows.length) * 100

function attendanceProgress(rows, bucket) {
  if (!rows.length) return null
  const count = (status) => rows.filter((r) => r.status === status).length
  return {
    pct: Math.round(pctOf(rows)),
    days: new Set(rows.map((r) => r.date)).size,
    present: count('present'),
    late: count('late'),
    absent: count('absent'),
    excused: count('excused'),
    weeks: periods(rows, bucket).map((p) => ({ week: p.week, avg: pctOf(p.rows), n: p.rows.length })),
  }
}

// Logged workouts only (ASC above 0): a day opened but never logged would
// drag the team down.
function loadProgress(sessions, bucket) {
  const logged = sessions.filter((s) => s.total > 0)
  if (!logged.length) return null
  const planned = (rows) => rows.filter((s) => s.projected > 0)
  const vsPlan = (rows) => mean(rows.map((s) => s.total / s.projected)) * 100
  const grouped = periods(logged, bucket)
  return {
    sessions: logged.length,
    avgAsc: mean(logged.map((s) => s.total)),
    vsPlan: planned(logged).length ? Math.round(vsPlan(planned(logged))) : null,
    ascWeeks: grouped.map((p) => ({ week: p.week, avg: mean(p.rows.map((s) => s.total)), n: p.rows.length })),
    planWeeks: grouped
      .filter((p) => planned(p.rows).length)
      .map((p) => ({ week: p.week, avg: vsPlan(planned(p.rows)), n: planned(p.rows).length })),
  }
}

// data: {metrics, entries, attendance, sessions} for the team's current
// athletes. range: {from, to}, either may be blank (blank = all time).
export function buildTeamReport(memberIds, data, range) {
  const r = normalizeRange(range)
  const members = new Set(memberIds)
  const keep = (row) => members.has(row.athlete_id) && (!r || ((!r.from || row.date >= r.from) && (!r.to || row.date <= r.to)))
  const entries = data.entries.filter(keep)
  const attendance = data.attendance.filter(keep)
  const sessions = data.sessions.filter(keep)

  const dates = [...entries, ...attendance, ...sessions].map((x) => x.date).sort()
  const byMonth = dates.length > 0 && Date.parse(dates[dates.length - 1]) - Date.parse(dates[0]) > 84 * 86400000
  const bucket = byMonth ? (d) => `${d.slice(0, 7)}-01` : weekStart

  const tests = entries.filter((e) => e.source !== 'daily')
  const daily = entries.filter((e) => e.source === 'daily')
  return {
    range: r,
    byMonth,
    attendance: attendanceProgress(attendance, bucket),
    load: loadProgress(sessions, bucket),
    tests: data.metrics.map((m) => metricProgress(m, tests, false, bucket)).filter(Boolean),
    daily: data.metrics.map((m) => metricProgress(m, daily, true, bucket)).filter(Boolean),
  }
}

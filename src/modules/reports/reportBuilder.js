// Pure computation, ported in spirit from reference/reference:Index.html's
// testsFor/attendanceFor/programFor/dailyPvaFor (~lines 4557-4642) — minus
// cultureFor (Culture is cut) and radarFor (cut per Garrett's call, this
// report stays a single page for a parent, not a coach dashboard).
//
// Used by BOTH the authenticated in-app view and the anonymous share-link
// view: the RPC that backs the share link returns the same raw-shaped
// data (test entries, attendance rows, floor session totals, one
// assessment) as the authenticated fetch, so there is exactly one place
// that turns raw rows into the report a parent reads — no duplicated math
// between the two paths.
import { metVal, metShow } from '../tracker/metrics'

export function computeTestsSection(entries, metrics) {
  if (!entries.length) return null
  const dates = [...new Set(entries.map((e) => e.date))].sort()
  const rows = metrics
    .map((m) => {
      const es = entries.filter((e) => e.metric_key === m.key).sort((a, b) => (a.date < b.date ? -1 : 1))
      if (!es.length) return null
      let first = null
      let last = null
      let best = null
      es.forEach((e) => {
        const v = metVal(m, e.value)
        if (v == null || isNaN(v)) return
        if (first == null) first = v
        last = v
        best = best == null ? v : (m.higher_is_better ? Math.max(best, v) : Math.min(best, v))
      })
      if (last == null) return null
      const chg = first != null ? last - first : null
      const dir = chg == null ? 'flat' : ((m.higher_is_better ? chg > 0 : chg < 0) ? 'up' : (chg === 0 ? 'flat' : 'down'))
      return {
        key: m.key,
        label: m.label,
        unit: m.unit,
        latest: metShow(m, last),
        best: metShow(m, best),
        change: chg == null || chg === 0 ? '—' : (chg > 0 ? '+' : '') + Math.round(chg * 100) / 100,
        dir,
      }
    })
    .filter(Boolean)
  if (!rows.length) return null
  return { count: dates.length, first: dates[0], last: dates[dates.length - 1], rows }
}

// The Monday (ISO date) of the week a date falls in.
export function weekStart(iso) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

// Daily numbers (Floor Log's Data row) as one average per week per metric,
// so progression reads through the day-to-day noise. There is no "best":
// these aren't tests. `dir` is neutral for unranked metrics (body weight),
// where up isn't good or bad by itself.
export function computeDailySection(entries, metrics) {
  const rows = metrics
    .map((m) => {
      const byWeek = new Map()
      entries.forEach((e) => {
        if (e.metric_key !== m.key || e.value == null) return
        const v = metVal(m, Number(e.value))
        if (v == null || isNaN(v)) return
        const week = weekStart(e.date)
        if (!byWeek.has(week)) byWeek.set(week, [])
        byWeek.get(week).push(v)
      })
      if (!byWeek.size) return null
      const weeks = [...byWeek.keys()].sort().map((week) => {
        const values = byWeek.get(week)
        return { week, avg: values.reduce((a, b) => a + b, 0) / values.length, n: values.length }
      })
      const digits = m.key === 'fly' || m.key === 'rsi' ? 2 : 1
      const change = weeks.length > 1 ? Number((weeks[weeks.length - 1].avg - weeks[0].avg).toFixed(digits)) : null
      let dir = 'flat'
      if (change && m.rank !== false) dir = (m.higher_is_better ? change > 0 : change < 0) ? 'up' : 'down'
      return {
        key: m.key,
        label: m.label,
        unit: m.key === 'fly' ? 'mph' : m.unit || '',
        rank: m.rank !== false,
        digits,
        weeks,
        change,
        dir,
      }
    })
    .filter(Boolean)
  return rows.length ? rows : null
}

export function computeAttendanceSection(rows) {
  if (!rows.length) return null
  const sessions = rows.length
  const attended = rows.filter((r) => r.status === 'present' || r.status === 'late').length
  return { sessions, attended, pct: Math.round((attended / sessions) * 100) }
}

// floorSessions: [{date, projected, total}]. Adherence is the average of
// (actual ÷ planned) across every session that had a target — matches
// the reference's programFor exactly.
export function computeProgramSection(floorSessions) {
  if (!floorSessions.length) return null
  const sorted = [...floorSessions].sort((a, b) => (a.date < b.date ? -1 : 1))
  const withTarget = sorted.filter((s) => s.projected != null && s.projected > 0)
  const adherence = withTarget.length
    ? Math.round((withTarget.reduce((sum, r) => sum + r.total / r.projected, 0) / withTarget.length) * 100)
    : null
  return { sessions: sorted.length, adherence, latestTotal: sorted[sorted.length - 1].total }
}

// Training-load bars for the given floor sessions. With no date range the
// chart is the last 30 days; with one, the sessions are already trimmed
// to it, so `last30` is off.
export function computeTrainingLoad(floorSessions, last30 = true) {
  const cutoff = last30 ? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10) : ''
  return floorSessions
    .filter((s) => s.date >= cutoff && (s.total || s.projected))
    .map((s) => ({ date: s.date, planned: s.projected || 0, actual: s.total || 0 }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
}

// {from, to} ISO dates, either may be blank → a clean range, or null when
// neither is set. A backwards range is flipped rather than showing nothing.
export function normalizeRange(range) {
  let from = range?.from || ''
  let to = range?.to || ''
  if (!from && !to) return null
  if (from && to && from > to) [from, to] = [to, from]
  return { from, to }
}

export function computeHistorySection(entries, metrics) {
  const dates = [...new Set(entries.map((e) => e.date))].sort()
  if (!dates.length) return null
  return {
    cols: metrics.map((m) => m.label),
    rows: dates.map((date) => ({
      date,
      cells: metrics.map((m) => {
        const e = entries.find((x) => x.date === date && x.metric_key === m.key)
        return e ? metShow(m, metVal(m, e.value)) : '—'
      }),
    })),
  }
}

// branding: {displayName, logoUrl, accentColor, accentDim} | null — same
// shape from both callers (the authenticated fetch and the anonymous
// get_shared_report RPC), attached as-is so ReportCard has one field to
// read regardless of which path built the report.
//
// range: {from, to} (see normalizeRange). No range → testing, attendance
// and workouts are all-time and the training-load chart is the last 30
// days. With a range, every section only counts what falls inside it. The
// strength benchmark (assessment PSC) is always the current one.
export function buildReport(athlete, raw, branding = null, range = null) {
  const r = normalizeRange(range)
  const keep = (row) => !r || ((!r.from || row.date >= r.from) && (!r.to || row.date <= r.to))
  const all = raw.entries.filter(keep)
  const entries = all.filter((e) => e.source !== 'daily') // tests
  const daily = all.filter((e) => e.source === 'daily')
  const attendanceRows = raw.attendanceRows.filter(keep)
  const floorSessions = raw.floorSessions.filter(keep)
  const { metrics, assessment } = raw
  return {
    name: athlete.name,
    sport: athlete.sport || '',
    sex: athlete.sex || '',
    generated: new Date().toISOString(),
    tests: computeTestsSection(entries, metrics),
    attendance: computeAttendanceSection(attendanceRows),
    program: computeProgramSection(floorSessions),
    trainingLoad: computeTrainingLoad(floorSessions, !r),
    range: r,
    history: computeHistorySection(entries, metrics),
    daily: computeDailySection(daily, metrics),
    assessment: assessment?.psc != null ? { psc: assessment.psc, assessedOn: assessment.assessed_on } : null,
    branding,
  }
}

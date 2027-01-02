import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as attendanceApi from '../attendance/attendanceApi'
import { fetchTeamReportData } from './teamReportApi'
import { buildTeamReport } from './teamReportBuilder'
import { Chart } from './DailyTracking'
import { rangeLabel } from './ReportCard'

const COLOR = { up: 'var(--green)', down: 'var(--gold)', flat: 'var(--muted)' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const readStored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) || fallback } catch { return fallback }
}
const writeStored = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode: lasts until reload */ }
}

const fmt = (v, digits) => (v == null ? '—' : v.toFixed(digits))
const signed = (v) => (v > 0 ? `+${v}` : String(v))

function Stat({ label, value }) {
  return (
    <div className="stat-card" style={{ minWidth: 130 }}>
      <div className="eyebrow stat-card-label" style={{ fontSize: '10.5px', marginBottom: 4 }}>{label}</div>
      <div className="stat-card-value" style={{ fontSize: 24, fontWeight: 900 }}>{value}</div>
    </div>
  )
}

function TrendCard({ title, value, unit = '', digits, weeks, byMonth, note, change, dir = 'flat' }) {
  const label = (week) => {
    const [y, m, d] = week.split('-')
    return byMonth ? `${MONTHS[m - 1]} ’${y.slice(2)}` : `${Number(m)}/${Number(d)}`
  }
  const first = weeks[0]
  const last = weeks[weeks.length - 1]
  return (
    <div className="dt-card">
      <div className="dt-label">{title}</div>
      <div className="dt-value">{value}<span className="dt-unit">{unit}</span></div>
      <div className="dt-change">
        {change == null ? <span className="sub">&nbsp;</span> : <b style={{ color: COLOR[dir] }}>{signed(change)}{unit}</b>}
      </div>
      {weeks.length > 0 && (
        <>
          <Chart
            row={{ label: title, digits, unit: unit.trim(), weeks }}
            pointTitle={(w) => `${byMonth ? '' : 'Week of '}${label(w.week)}: ${w.avg.toFixed(digits)}${unit} (${note(w.n)})`}
          />
          <div className="dt-ends">
            <span>{label(first.week)} · {first.avg.toFixed(digits)}</span>
            {weeks.length > 1 && <span>{label(last.week)} · {last.avg.toFixed(digits)}</span>}
          </div>
        </>
      )}
    </div>
  )
}

function ProgressSection({ title, rows, byMonth }) {
  return (
    <div className="panel">
      <p className="eyebrow">{title}</p>
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr><th>Measure</th><th>Team start</th><th>Team now</th><th>Change</th><th>Improved</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.label}{r.unit ? <span className="sub"> {r.unit}</span> : null}</td>
                <td>{fmt(r.first, r.digits)}</td>
                <td>{fmt(r.latest, r.digits)}</td>
                <td style={{ color: COLOR[r.dir], fontWeight: 800 }}>{r.change == null ? '—' : signed(r.change)}</td>
                <td>{!r.compared ? <span className="sub">needs a 2nd result</span> : r.improved == null ? '—' : `${r.improved} of ${r.compared}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="dt-grid" style={{ marginTop: 12 }}>
        {rows.filter((r) => r.weeks.length > 1).map((r) => (
          <TrendCard
            key={r.key}
            title={r.label}
            value={fmt(r.latest, r.digits)}
            unit={r.unit ? ` ${r.unit}` : ''}
            digits={r.digits}
            change={r.change}
            dir={r.dir}
            weeks={r.weeks}
            byMonth={byMonth}
            note={(n) => `${n} athlete${n === 1 ? '' : 's'}`}
          />
        ))}
      </div>
    </div>
  )
}

// Coach/owner only: athletes can read their own rows and nothing of a team.
export function TeamReport() {
  const { membership, branding } = useAuth()
  const facilityId = membership.facilityId
  const prefsKey = `sts.teamReport.${facilityId}`
  const setsKey = `sts.teamReportSets.${facilityId}`

  const [teams, setTeams] = useState(null)
  const [teamId, setTeamId] = useState('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  // What's ticked, and the named sets — both remembered on this device.
  const [prefs, setPrefs] = useState(() => readStored(prefsKey, {}))
  const [sets, setSets] = useState(() => readStored(setsKey, []))
  const [setName, setSetName] = useState('')

  const team = teams?.find((t) => t.id === teamId) || null

  useEffect(() => {
    let active = true
    attendanceApi.fetchTeams(facilityId)
      .then((list) => {
        if (!active) return
        setTeams(list)
        setTeamId((list.find((t) => t.members.length) || list[0])?.id || '')
      })
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [facilityId])

  useEffect(() => {
    setData(null)
    if (!team?.members.length) return
    let active = true
    setError('')
    fetchTeamReportData(facilityId, team.id, team.members)
      .then((d) => active && setData(d))
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [facilityId, team])

  const report = useMemo(() => (data && team ? buildTeamReport(team.members, data, range) : null), [data, team, range])

  // Everything that can be ticked. Unranked numbers (body weight) start off.
  const choices = report
    ? [
        { key: 'att', label: 'Attendance', on: true },
        { key: 'load', label: 'Training load', on: true },
        ...report.tests.map((r) => ({ key: r.key, label: r.label, on: r.rank })),
        ...report.daily.map((r) => ({ key: r.key, label: `${r.label} (daily)`, on: r.rank })),
      ]
    : []
  const defaults = Object.fromEntries(choices.map((c) => [c.key, c.on]))
  const isOn = (key) => prefs[key] ?? defaults[key] ?? false

  function choose(next) {
    setPrefs(next)
    writeStored(prefsKey, next)
  }

  function saveSet() {
    const name = setName.trim()
    if (!name) return
    const on = choices.filter((c) => isOn(c.key)).map((c) => c.key)
    const next = [...sets.filter((s) => s.name !== name), { name, on }].sort((a, b) => a.name.localeCompare(b.name))
    setSets(next)
    writeStored(setsKey, next)
    setSetName('')
  }

  // A set is exactly its list: anything not in it is off, on every team.
  function applySet(set) {
    const keys = ['att', 'load', ...data.metrics.flatMap((m) => [`t:${m.key}`, `d:${m.key}`])]
    choose(Object.fromEntries(keys.map((k) => [k, set.on.includes(k)])))
  }

  function removeSet(name) {
    const next = sets.filter((s) => s.name !== name)
    setSets(next)
    writeStored(setsKey, next)
  }

  const isActive = (set) => choices.every((c) => isOn(c.key) === set.on.includes(c.key))
  const activeSet = sets.find(isActive)

  if (error && !teams) return <p className="error-text" role="alert">{error}</p>
  if (!teams) return <p className="sub">Loading teams…</p>

  const tests = report ? report.tests.filter((r) => isOn(r.key)) : []
  const daily = report ? report.daily.filter((r) => isOn(r.key)) : []
  const att = report && isOn('att') ? report.attendance : null
  const load = report && isOn('load') ? report.load : null
  const ranked = tests.filter((r) => r.rank)
  const compared = ranked.reduce((n, r) => n + r.compared, 0)
  const improved = ranked.reduce((n, r) => n + r.improved, 0)
  const rangeText = report ? rangeLabel(report.range) : ''
  const displayName = branding?.displayName || 'Strength Through Systems'
  const athleteCount = team ? `${team.members.length} athlete${team.members.length === 1 ? '' : 's'}` : ''

  return (
    <div style={{ maxWidth: 860 }}>
      <div className="no-print">
        {error && <p className="error-text" role="alert">{error}</p>}
        {!teams.length && <p className="sub">No teams yet — make one in Attendance.</p>}
        {teams.length > 0 && (
          <label className="field" style={{ maxWidth: 340 }}>
            <span className="lab">Team</span>
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}

        <div className="report-range">
          <span className="lab">Date range</span>
          <label className="rr-field">
            <input type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
          </label>
          <span className="rr-to">to</span>
          <label className="rr-field">
            <input type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          </label>
          {(range.from || range.to) && (
            <button className="btn ghost btn-small" type="button" onClick={() => setRange({ from: '', to: '' })}>Clear</button>
          )}
          <span className="rr-hint">{range.from || range.to ? 'Only data in this range' : 'Blank = all time'}</span>
        </div>

        {choices.length > 0 && (
          <>
            {sets.length > 0 && (
              <div className="tr-sets">
                <span className="lab">Saved sets</span>
                {sets.map((s) => (
                  <button key={s.name} className="btn ghost btn-small" type="button" aria-pressed={activeSet?.name === s.name} onClick={() => applySet(s)}>{s.name}</button>
                ))}
                {activeSet && (
                  <button className="pe-link" type="button" onClick={() => removeSet(activeSet.name)}>Delete “{activeSet.name}”</button>
                )}
              </div>
            )}
            <fieldset className="report-daily">
              <legend className="lab">What’s in this report</legend>
              {choices.map((c) => (
                <label key={c.key}>
                  <input type="checkbox" checked={isOn(c.key)} onChange={() => choose({ ...prefs, [c.key]: !isOn(c.key) })} />
                  {c.label}
                </label>
              ))}
            </fieldset>
            <form className="tr-save" onSubmit={(e) => { e.preventDefault(); saveSet() }}>
              <input value={setName} placeholder="Name this set, e.g. Speed" aria-label="Name for this set" maxLength={40} onChange={(e) => setSetName(e.target.value)} />
              <button className="btn ghost btn-small" type="submit" disabled={!setName.trim()}>Save set</button>
            </form>
          </>
        )}

        {team && !team.members.length && <p className="sub">No athletes on this team yet — add them in Attendance.</p>}
        {team?.members.length > 0 && !data && !error && <p className="sub">Loading report…</p>}
      </div>

      {report && (
        <>
          <div className="print-only" style={{ borderBottom: '2px solid var(--green)', paddingBottom: 10, marginBottom: 14, gap: 8, alignItems: 'baseline' }}>
            <strong>{displayName}</strong>
            <span>·</span>
            <strong>{team.name}</strong>
            <span>· {athleteCount}{rangeText ? ` · ${rangeText}` : ''} · Generated {new Date().toLocaleDateString()}</span>
          </div>

          <div className="panel">
            <p className="eyebrow">Team Progress{rangeText ? ` — ${rangeText}` : ''}</p>
            <h2>{team.name}</h2>
            <div className="tr-stats">
              <Stat label="Athletes" value={team.members.length} />
              {att && <Stat label="Attendance" value={`${att.pct}%`} />}
              {load && <Stat label="Workouts logged" value={load.sessions} />}
              {load?.vsPlan != null && <Stat label="Load vs plan" value={`${load.vsPlan}%`} />}
              {compared > 0 && <Stat label="Test results improved" value={`${improved} of ${compared}`} />}
            </div>
          </div>

          {tests.length > 0 && <ProgressSection title="Testing — Team Average" rows={tests} byMonth={report.byMonth} />}
          {daily.length > 0 && <ProgressSection title="Daily Tracking — Team Average" rows={daily} byMonth={report.byMonth} />}

          {(att || load) && (
            <div className="panel">
              <p className="eyebrow">Attendance &amp; Training</p>
              <div className="dt-grid">
                {att && (
                  <TrendCard title="Attendance" value={att.pct} unit="%" digits={0} weeks={att.weeks} byMonth={report.byMonth} note={(n) => `${n} mark${n === 1 ? '' : 's'}`} />
                )}
                {load && (
                  <TrendCard title="Average load per workout (ASC)" value={load.avgAsc.toFixed(1)} digits={1} weeks={load.ascWeeks} byMonth={report.byMonth} note={(n) => `${n} workout${n === 1 ? '' : 's'}`} />
                )}
                {load?.vsPlan != null && (
                  <TrendCard title="Load vs plan" value={load.vsPlan} unit="%" digits={0} weeks={load.planWeeks} byMonth={report.byMonth} note={(n) => `${n} workout${n === 1 ? '' : 's'}`} />
                )}
              </div>
              {att && (
                <p className="sub" style={{ marginBottom: 0 }}>
                  {att.days} day{att.days === 1 ? '' : 's'} marked · {att.present} present, {att.late} late, {att.absent} absent, {att.excused} excused
                </p>
              )}
            </div>
          )}

          {!tests.length && !daily.length && !att && !load && (
            <p className="sub">{report.range ? 'Nothing recorded for this team in this date range.' : 'Nothing to show yet for the pieces ticked.'}</p>
          )}
          {(tests.length > 0 || daily.length > 0) && (
            <p className="sub" style={{ fontSize: 12 }}>
              Start and now compare each athlete with their own first and latest result, then average them. Charts show the team average each {report.byMonth ? 'month' : 'week'}.
            </p>
          )}

          <div className="no-print" style={{ marginTop: 16 }}>
            <button className="btn ghost" type="button" onClick={() => window.print()}>Print / Save PDF</button>
          </div>
        </>
      )}
    </div>
  )
}

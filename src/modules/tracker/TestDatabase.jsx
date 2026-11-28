import { useEffect, useMemo, useRef, useState } from 'react'
import { flyMPH } from './metrics'
import { useAuth } from '../../auth/AuthContext'
import * as attendanceApi from '../attendance/attendanceApi'
import * as trackerApi from './trackerApi'
import { compileFormula, pickValue, showFormulaResult, testVariable, DATA_USED } from './formulas'
import { FormulaModal } from './FormulaModal'

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function csvCell(s) {
  s = String(s)
  return /[,"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

function cellKey(athleteId, metricKey) {
  return athleteId + '|' + metricKey
}

const PHONE = '(max-width: 640px)'
function useIsPhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => {
    const mq = window.matchMedia(PHONE)
    const onChange = (e) => setPhone(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return phone
}

// Test Database is a deliberate session, not a live-editing spreadsheet:
// nothing shows until you pick who you're testing (a sport/sex filter
// above, specific athletes below, or a past test date to review), you
// enter values freely, then Save commits them and clears the screen —
// Garrett's call, so the grid never sits there half-filled from a
// previous session. Every keystroke lands in liveVals (cellKey → typed
// text), which Save reads — so a value typed in the phone's By-test view
// survives switching tests or views. Nothing persists on blur.
export function TestDatabase({ groupFields, athletes, allAthletes, filterActive, filterKey, metrics, entries, onUpsertEntry, onAddMetric, onDeactivateMetric }) {
  const knownDates = useMemo(() => [...new Set(entries.map((e) => e.date))].sort(), [entries])
  const [selectedDate, setSelectedDate] = useState(todayStr())
  const [newDateInput, setNewDateInput] = useState('')
  const [metricLabel, setMetricLabel] = useState('')
  const [metricUnit, setMetricUnit] = useState('')
  const [metricHigher, setMetricHigher] = useState('1')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  // Ad-hoc testing group: pick specific athletes across sport/sex lines
  // (e.g. 5 kids from 5 different teams getting a vertical retest today)
  // instead of the Sport/Sex filter bar's whole-group scoping above.
  const [testGroupIds, setTestGroupIds] = useState([])
  const [groupQuery, setGroupQuery] = useState('')
  const [showGroupOptions, setShowGroupOptions] = useState(false)

  // Blanks the grid after a Save/Cancel until a new, deliberate selection
  // is made (a different date, a changed sport/sex filter, or picking
  // another individual athlete) — see the handlers below, each of which
  // flips this back to false. Without this, re-showing "whoever has an
  // entry on the selected date" would immediately re-reveal the athletes
  // you just saved, since they now have an entry on that very date.
  const [justSaved, setJustSaved] = useState(false)

  // "From Attendance": add a whole team's athletes in one go — everyone
  // marked present or late on that team for the test date (same rule as
  // Floor Log's), on top of whoever's already in the grid.
  const { membership } = useAuth()
  const facilityId = membership.facilityId
  const [teams, setTeams] = useState([])
  const [teamNotice, setTeamNotice] = useState('')
  // Folded-away controls (Garrett: only date + attendance + name search
  // showing by default).
  const [showGroup, setShowGroup] = useState(false)
  const groupOpen = showGroup || filterActive
  const [showPast, setShowPast] = useState(false)
  const [showAddTest, setShowAddTest] = useState(false)
  useEffect(() => {
    let live = true
    attendanceApi.fetchTeams(facilityId).then((t) => live && setTeams(t)).catch(() => {})
    return () => { live = false }
  }, [facilityId])

  async function handleAddFromAttendance(teamId) {
    if (!teamId) return
    const team = teams.find((t) => t.id === teamId)
    setTeamNotice('')
    try {
      const ids = await attendanceApi.fetchAttendingAthleteIds(facilityId, teamId, selectedDate)
      const known = new Set((allAthletes || athletes).map((a) => a.id))
      const attending = ids.filter((id) => known.has(id))
      // Nobody marked present/late that day (roll not taken yet) → the
      // whole team roster instead, so testing never waits on Attendance.
      const wholeTeam = !attending.length
      const pick = wholeTeam ? team.members.filter((id) => known.has(id)) : attending
      if (!pick.length) {
        setTeamNotice(`${team.name} has no athletes on its roster yet — add them in Attendance.`)
        return
      }
      const added = pick.filter((id) => !testGroupIds.includes(id))
      setTestGroupIds((cur) => [...cur, ...pick.filter((id) => !cur.includes(id))])
      setJustSaved(false)
      const why = wholeTeam ? `whole team — nobody marked present on ${selectedDate}` : `present or late on ${selectedDate}`
      setTeamNotice(`Added ${added.length} from ${team.name} (${why})${pick.length > added.length ? ` — ${pick.length - added.length} already in` : ''}.`)
    } catch (err) {
      setTeamNotice(err.message)
    }
  }

  // What's typed in each box (cellKey → string) before Save. Save reads
  // this; the fly-10 mph hint and formula columns update from it live.
  const [liveVals, setLiveVals] = useState({})

  // Phone: "By test" view — one test at a time, a big box per athlete
  // down the list (how a testing day runs). The full grid is one tap away.
  const isPhone = useIsPhone()
  const [viewChoice, setViewChoice] = useState(null) // null = by screen size
  const view = viewChoice ?? (isPhone ? 'test' : 'grid')
  const [testKey, setTestKey] = useState('')
  const testRefs = useRef([])

  const cellRefs = useRef(new Map())

  const activeMetrics = useMemo(() => metrics.filter((m) => m.active), [metrics])

  // ---- Custom formula columns ("+ ƒ") ----
  const [formulas, setFormulas] = useState([])
  const [formulaNotice, setFormulaNotice] = useState('')
  const [formulaModal, setFormulaModal] = useState(null) // { metric, initial }
  const [confirmDelete, setConfirmDelete] = useState(null) // formula
  useEffect(() => {
    let live = true
    trackerApi.fetchFormulas(facilityId)
      .then((f) => live && setFormulas(f))
      .catch((err) => live && setFormulaNotice('Formula columns unavailable: ' + err.message))
    return () => { live = false }
  }, [facilityId])

  // Each test's variable ("Fly 10" → fly10), and every variable in use so
  // a formula naming a different test gets a clear error.
  const varByKey = useMemo(() => Object.fromEntries(activeMetrics.map((m) => [m.key, testVariable(m)])), [activeMetrics])
  const allVars = useMemo(() => new Set(Object.values(varByKey)), [varByKey])
  const otherVarsFor = (key) => new Set([...allVars].filter((v) => v !== varByKey[key]))

  const compiledFormulas = useMemo(() => formulas
    .filter((f) => varByKey[f.anchor_metric_key])
    .map((f) => {
      const v = varByKey[f.anchor_metric_key]
      return { ...f, compiled: compileFormula(f.expr, v, new Set([...allVars].filter((x) => x !== v))) }
    }), [formulas, varByKey, allVars])

  // Saved values per athlete+test across every date: cellKey → [{date, value}].
  const savedSeries = useMemo(() => {
    const map = new Map()
    entries.forEach((e) => {
      const k = cellKey(e.athlete_id, e.metric_key)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push({ date: e.date, value: e.value })
    })
    return map
  }, [entries])

  // An athlete's values for a test, with whatever is typed (unsaved) in
  // this grid's box standing in for the selected date.
  function seriesWithLive(athleteId, metricKey) {
    const k = cellKey(athleteId, metricKey)
    const saved = savedSeries.get(k) || []
    if (!(k in liveVals)) return saved
    const typed = liveVals[k] === '' ? null : Number(liveVals[k])
    return [...saved.filter((v) => v.date !== selectedDate), { date: selectedDate, value: typed }]
  }

  function formulaValue(f, athleteId) {
    if (!f.compiled.ok) return null
    return f.compiled.run(pickValue(seriesWithLive(athleteId, f.anchor_metric_key), f.data_used, selectedDate))
  }

  async function handleSaveFormula({ label, expr, dataUsed }) {
    const { metric, initial } = formulaModal
    const saved = initial
      ? await trackerApi.updateFormula(initial.id, { label, expr, dataUsed })
      : await trackerApi.addFormula(facilityId, { anchorMetricKey: metric.key, label, expr, dataUsed })
    setFormulas((cur) => (initial ? cur.map((f) => (f.id === saved.id ? saved : f)) : [...cur, saved]))
    setFormulaModal(null)
    setFormulaNotice('')
  }

  async function handleDeleteFormula() {
    const f = confirmDelete
    try {
      await trackerApi.deleteFormula(f.id)
      setFormulas((cur) => cur.filter((x) => x.id !== f.id))
      setConfirmDelete(null)
    } catch (err) {
      setFormulaNotice('Error: ' + err.message)
      setConfirmDelete(null)
    }
  }
  const groupSearchPool = allAthletes || athletes

  useEffect(() => { setJustSaved(false) }, [filterKey])

  const groupOptions = useMemo(() => {
    const t = groupQuery.toLowerCase()
    return groupSearchPool.filter((a) => !testGroupIds.includes(a.id) && a.name.toLowerCase().includes(t))
  }, [groupSearchPool, testGroupIds, groupQuery])

  function addToTestGroup(id) {
    setTestGroupIds((cur) => (cur.includes(id) ? cur : [...cur, id]))
    setGroupQuery('')
    setJustSaved(false)
  }
  function removeFromTestGroup(id) {
    setTestGroupIds((cur) => cur.filter((x) => x !== id))
  }

  function selectDate(date) {
    setTeamNotice('')
    setSelectedDate(date)
    setLiveVals({}) // typed values belong to the old date's boxes
    setTestGroupIds([])
    setJustSaved(false)
    setNotice('')
  }

  const athletesWithEntriesOnDate = useMemo(() => {
    const ids = new Set(entries.filter((e) => e.date === selectedDate && e.value != null).map((e) => e.athlete_id))
    return groupSearchPool.filter((a) => ids.has(a.id))
  }, [entries, selectedDate, groupSearchPool])

  const displayAthletes = useMemo(() => {
    if (justSaved) return []
    const ids = new Set()
    athletesWithEntriesOnDate.forEach((a) => ids.add(a.id))
    testGroupIds.forEach((id) => ids.add(id))
    if (filterActive) athletes.forEach((a) => ids.add(a.id))
    return groupSearchPool.filter((a) => ids.has(a.id))
  }, [justSaved, athletesWithEntriesOnDate, testGroupIds, filterActive, athletes, groupSearchPool])

  const isReviewingHistory = athletesWithEntriesOnDate.length > 0 && !justSaved

  // By test: the test on screen (defaults to the first), how many athletes
  // have a value for it on this day, and how many boxes have unsaved edits.
  const currentTest = activeMetrics.find((m) => m.key === testKey) || activeMetrics[0] || null
  const testIdx = currentTest ? activeMetrics.indexOf(currentTest) : -1
  const enteredCount = currentTest
    ? displayAthletes.filter((a) => String(shownValue(a.id, currentTest.key)).trim() !== '').length
    : 0
  const changedCount = Object.entries(liveVals).filter(([ck, v]) => {
    const [aid, key] = ck.split('|')
    const old = entryFor(aid, key)?.value ?? null
    const nv = String(v).trim() === '' ? null : +v
    return nv !== old && displayAthletes.some((a) => a.id === aid)
  }).length

  // Shown value for a box: what's typed (unsaved) if anything, else saved.
  function shownValue(athleteId, metricKey) {
    const ck = cellKey(athleteId, metricKey)
    if (ck in liveVals) return liveVals[ck]
    return entryFor(athleteId, metricKey)?.value ?? ''
  }
  function typeValue(athleteId, metricKey, v) {
    setLiveVals((cur) => ({ ...cur, [cellKey(athleteId, metricKey)]: v }))
  }

  // The athlete's most recent saved value for a test before this test day
  // — shown under their name in By test, for a quick "is that right?".
  function lastBefore(athleteId, metricKey) {
    const prior = (savedSeries.get(cellKey(athleteId, metricKey)) || [])
      .filter((v) => v.value != null && v.date < selectedDate)
    if (!prior.length) return null
    return prior.reduce((a, b) => (b.date > a.date ? b : a))
  }

  // Preview row for the formula popup: the first athlete in the grid with
  // a value for that test (under the chosen Data Used).
  function formulaSample(metricKey, dataUsed) {
    for (const a of displayAthletes) {
      const x = pickValue(seriesWithLive(a.id, metricKey), dataUsed, selectedDate)
      if (x != null) return { name: a.name, x: Number(x) }
    }
    return null
  }


  function entryFor(athleteId, metricKey) {
    return entries.find((e) => e.athlete_id === athleteId && e.metric_key === metricKey && e.date === selectedDate)
  }

  function handleAddDate() {
    selectDate(newDateInput || todayStr())
    setNewDateInput('')
  }

  async function handleAddMetric(e) {
    e.preventDefault()
    if (!metricLabel.trim()) return
    await onAddMetric({ label: metricLabel, unit: metricUnit, higher: metricHigher === '1' })
    setMetricLabel('')
    setMetricUnit('')
    setShowAddTest(false)
  }

  async function handleStopTracking(metric) {
    if (!window.confirm(`Stop tracking "${metric.label}"? Existing values stay saved but hidden.`)) return
    await onDeactivateMetric(metric.id)
  }

  async function handleSave() {
    setSaving(true)
    setNotice('')
    try {
      const updates = []
      displayAthletes.forEach((a) => {
        activeMetrics.forEach((m) => {
          const ck = cellKey(a.id, m.key)
          if (!(ck in liveVals)) return // untouched box
          const raw = String(liveVals[ck]).trim()
          const newValue = raw === '' ? null : +raw
          if (newValue != null && Number.isNaN(newValue)) return
          const oldValue = entryFor(a.id, m.key)?.value ?? null
          if (newValue !== oldValue) updates.push({ athleteId: a.id, metricKey: m.key, date: selectedDate, value: newValue })
        })
      })
      if (updates.length) await Promise.all(updates.map(onUpsertEntry))
      setTestGroupIds([])
      setLiveVals({})
      setJustSaved(true)
      setNotice(updates.length ? `Saved ${updates.length} value${updates.length !== 1 ? 's' : ''}.` : 'Nothing to save.')
    } catch (err) {
      setNotice('Error: ' + err.message)
    } finally {
      setSaving(false)
    }
  }

  function handleCancel() {
    setTestGroupIds([])
    setLiveVals({})
    setJustSaved(true)
    setNotice('')
  }

  function handleExport() {
    const byAthlete = new Map(groupSearchPool.map((a) => [a.id, a]))

    // Group entries by athlete+date so each CSV row carries every metric's
    // value together, matching the old app's one-row-per-athlete-per-date export.
    const rowsByKey = new Map()
    entries.forEach((e) => {
      if (!byAthlete.has(e.athlete_id)) return
      const k = e.athlete_id + '|' + e.date
      if (!rowsByKey.has(k)) rowsByKey.set(k, { athleteId: e.athlete_id, date: e.date, values: {} })
      rowsByKey.get(k).values[e.metric_key] = e.value
    })

    const head = ['Athlete', 'Sport', 'Sex', 'Date']
    activeMetrics.forEach((m) => {
      if (m.key === 'fly') head.push('Fly10_sec', 'Fly10_mph')
      else head.push((m.label || m.key).replace(/,/g, ''))
      compiledFormulas.filter((f) => f.anchor_metric_key === m.key).forEach((f) => head.push(f.label.replace(/,/g, '')))
    })

    const csvRows = [head.join(',')]
    ;[...rowsByKey.values()]
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .forEach((row) => {
        const a = byAthlete.get(row.athleteId)
        const cols = [csvCell(a.name), csvCell(a.sport || ''), csvCell(a.sex || ''), row.date]
        activeMetrics.forEach((m) => {
          const v = row.values[m.key]
          if (m.key === 'fly') {
            const mph = flyMPH(v)
            cols.push(v ?? '', mph ? mph.toFixed(2) : '')
          } else {
            cols.push(v ?? '')
          }
          compiledFormulas.filter((f) => f.anchor_metric_key === m.key).forEach((f) => {
            const r = f.compiled.ok ? f.compiled.run(pickValue(savedSeries.get(cellKey(row.athleteId, m.key)) || [], f.data_used, row.date)) : null
            cols.push(r ?? '')
          })
        })
        csvRows.push(cols.join(','))
      })

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'sts-athlete-data.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="tdb-compact">
      {/* One container: test date · From Attendance · Add athletes by name,
          with Sport/Sex and past test days folded away to the right. */}
      <div className="panel tdb-bar">
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="lab">Test date</span>
          <input type="date" value={newDateInput || selectedDate} onChange={(e) => setNewDateInput(e.target.value)} />
        </label>
        <button className="btn ghost" type="button" onClick={handleAddDate} disabled={!newDateInput || newDateInput === selectedDate}>
          + Add date
        </button>
        <label className="field" style={{ marginBottom: 0 }} title={`Add everyone on a team marked present or late on ${selectedDate}`}>
          <span className="lab">From Attendance</span>
          <select value="" disabled={!teams.length} onChange={(e) => handleAddFromAttendance(e.target.value)}>
            <option value="">{teams.length ? 'Add a team…' : 'No teams yet'}</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>
        <label className="field" style={{ flex: '1 1 200px', minWidth: 170, marginBottom: 0, position: 'relative' }}>
          <span className="lab">Add athletes by name</span>
          <input
            placeholder="Search a name to add…"
            autoComplete="off"
            value={groupQuery}
            onFocus={() => setShowGroupOptions(true)}
            onChange={(e) => { setGroupQuery(e.target.value); setShowGroupOptions(true) }}
            onBlur={() => setTimeout(() => setShowGroupOptions(false), 200)}
          />
          {showGroupOptions && (
            <div className="panel" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10, padding: 8, maxHeight: 220, overflowY: 'auto' }}>
              {!groupOptions.length && <div className="sub">No matching athletes</div>}
              {groupOptions.map((a) => (
                <div key={a.id} onMouseDown={(e) => { e.preventDefault(); addToTestGroup(a.id) }} style={{ padding: '8px 6px', cursor: 'pointer' }}>
                  {a.name}{a.sport ? <small className="sub"> — {a.sport}</small> : null}
                </div>
              ))}
            </div>
          )}
        </label>

        {/* Folded to the right: Sport/Sex group loader (stays open while a
            filter is set, so an active filter is never hidden) … */}
        <button
          className="btn ghost tdb-toggle"
          type="button"
          aria-expanded={groupOpen}
          onClick={() => setShowGroup((v) => !v)}
          disabled={filterActive && groupOpen}
          title={filterActive ? 'A Sport/Sex group is loaded — set both back to — to fold this away' : 'Load a whole sport/sex group'}
        >
          Sport / Sex {groupOpen ? '▾' : '▸'}
        </button>
        {groupOpen && groupFields}

        {/* … and the old test-day list, for reviewing a past test. */}
        <button className="btn ghost tdb-toggle" type="button" aria-expanded={showPast} onClick={() => setShowPast((v) => !v)} title="Review a past test day">
          Past tests {showPast ? '▾' : '▸'}
        </button>
        {showPast && (
          <label className="field" style={{ marginBottom: 0 }}>
            <span className="lab">Past test day</span>
            <select value={knownDates.includes(selectedDate) ? selectedDate : ''} onChange={(e) => e.target.value && selectDate(e.target.value)}>
              <option value="">{knownDates.length ? 'Pick a day…' : 'No past tests'}</option>
              {[...knownDates].reverse().map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
        )}

        <button className="btn ghost" type="button" onClick={handleExport} style={{ marginLeft: 'auto' }}>
          ⬇ Export CSV
        </button>

        {testGroupIds.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', flex: '1 1 100%' }}>
            {testGroupIds.map((id) => {
              const a = groupSearchPool.find((x) => x.id === id)
              if (!a) return null
              return (
                <span key={id} className="btn ghost btn-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'default' }}>
                  {a.name}
                  <span role="button" style={{ cursor: 'pointer' }} title="Remove from test group" onClick={() => removeFromTestGroup(id)}>✕</span>
                </span>
              )
            })}
          </div>
        )}
      </div>

      {teamNotice && <p className="sub" role="status">{teamNotice}</p>}
      {formulaNotice && <p className="sub" role="status">{formulaNotice}</p>}

      {formulaModal && (
        <FormulaModal
          metric={formulaModal.metric}
          variable={varByKey[formulaModal.metric.key]}
          otherVars={otherVarsFor(formulaModal.metric.key)}
          initial={formulaModal.initial}
          sampleFor={(dataUsed) => formulaSample(formulaModal.metric.key, dataUsed)}
          onSave={handleSaveFormula}
          onCancel={() => setFormulaModal(null)}
        />
      )}

      {confirmDelete && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Delete formula column" onMouseDown={(e) => { if (e.target === e.currentTarget) setConfirmDelete(null) }}>
          <div className="modal-panel formula-modal" onKeyDown={(e) => e.key === 'Escape' && setConfirmDelete(null)}>
            <h3 style={{ margin: '0 0 8px' }}>Delete “{confirmDelete.label}”?</h3>
            <p className="sub" style={{ margin: '0 0 14px' }}>Removes the formula column for every coach. Test values aren't touched.</p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn ghost" type="button" autoFocus onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="btn primary" type="button" onClick={handleDeleteFormula}>Delete column</button>
            </div>
          </div>
        </div>
      )}

      {/* Add test — collapsed to one bar until it's needed. */}
      {!showAddTest ? (
        <button className="btn ghost tdb-addtest-toggle" type="button" aria-expanded="false" onClick={() => setShowAddTest(true)}>
          ▸ Add test
        </button>
      ) : (
        <form className="panel" onSubmit={handleAddMetric} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
          <label className="field" style={{ marginBottom: 0 }}>
            <span className="lab">
              <button type="button" className="tdb-collapse" aria-expanded="true" onClick={() => setShowAddTest(false)} title="Fold Add test away">▾ Add test</button>
            </span>
            <input
              autoFocus
              placeholder="Test name (e.g. Pro Agility)"
              value={metricLabel}
              onChange={(e) => setMetricLabel(e.target.value)}
            />
          </label>
          <input placeholder="Unit (s, in, lb)" style={{ width: 140 }} value={metricUnit} onChange={(e) => setMetricUnit(e.target.value)} />
          <select value={metricHigher} onChange={(e) => setMetricHigher(e.target.value)} style={{ width: 'auto' }}>
            <option value="1">Higher = better</option>
            <option value="0">Lower = better</option>
          </select>
          <button className="btn primary" type="submit">+ Track new test</button>
        </form>
      )}

      {notice && <p className="sub">{notice}</p>}

      {displayAthletes.length === 0 ? (
        <p className="sub">No athletes yet — add a team From Attendance or athletes by name above (or a Sport / Sex group, or review a Past test). Enter values, then Save.</p>
      ) : (
        <>
          {isReviewingHistory && <p className="sub">Reviewing {selectedDate} — editing here updates that day's saved values.</p>}
          <div className="tdb-viewbar" role="group" aria-label="View">
            <button type="button" className="btn ghost btn-small" aria-pressed={view === 'test'} onClick={() => setViewChoice('test')}>By test</button>
            <button type="button" className="btn ghost btn-small" aria-pressed={view === 'grid'} onClick={() => setViewChoice('grid')}>Grid</button>
          </div>

          {view === 'test' && currentTest ? (
            <div className="panel tdb-bytest">
              <div className="tbt-head">
                <button type="button" className="btn ghost tbt-step" aria-label="Previous test" disabled={testIdx <= 0} onClick={() => setTestKey(activeMetrics[testIdx - 1].key)}>‹</button>
                <label className="tbt-pick">
                  <span className="sr-only">Test</span>
                  <select value={currentTest.key} onChange={(e) => setTestKey(e.target.value)}>
                    {activeMetrics.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}{m.unit ? ` (${m.unit})` : ''}</option>
                    ))}
                  </select>
                </label>
                <button type="button" className="btn ghost tbt-step" aria-label="Next test" disabled={testIdx >= activeMetrics.length - 1} onClick={() => setTestKey(activeMetrics[testIdx + 1].key)}>›</button>
              </div>
              <div className="tbt-meta">
                <span>Test {testIdx + 1} of {activeMetrics.length} · <strong>{enteredCount}/{displayAthletes.length}</strong> entered</span>
                <button type="button" className="tdb-fx" onClick={() => setFormulaModal({ metric: currentTest, initial: null })}>+ ƒ</button>
              </div>

              <ol className="tbt-list">
                {displayAthletes.map((a, i) => {
                  const last = lastBefore(a.id, currentTest.key)
                  const shown = shownValue(a.id, currentTest.key)
                  const mph = currentTest.key === 'fly' ? flyMPH(shown) : null
                  const fs = compiledFormulas.filter((f) => f.anchor_metric_key === currentTest.key)
                  const isLast = i === displayAthletes.length - 1
                  return (
                    <li key={a.id} className="tbt-row">
                      <label className="tbt-name" htmlFor={`tbt-${a.id}`}>
                        {a.name}
                        {last && <span className="tbt-last">Last {last.value}{currentTest.unit ? ` ${currentTest.unit}` : ''} · {last.date.slice(5)}</span>}
                      </label>
                      <div className="tbt-entry">
                        <input
                          id={`tbt-${a.id}`}
                          key={`${selectedDate}|${currentTest.key}`}
                          ref={(el) => { testRefs.current[i] = el }}
                          type="number"
                          step="any"
                          inputMode="decimal"
                          enterKeyHint={isLast ? 'done' : 'next'}
                          placeholder="—"
                          defaultValue={shown}
                          onChange={(e) => typeValue(a.id, currentTest.key, e.target.value)}
                          onKeyDown={(e) => {
                            // Enter / Next on the phone keyboard → the next athlete.
                            if (e.key !== 'Enter') return
                            e.preventDefault()
                            const next = testRefs.current[i + 1]
                            if (next) { next.focus(); next.select() } else e.currentTarget.blur()
                          }}
                        />
                        {currentTest.unit && <span className="tbt-unit">{currentTest.unit}</span>}
                      </div>
                      {(mph != null || fs.length > 0) && (
                        <div className="tbt-calcs">
                          {mph != null && <span>{mph.toFixed(2)} mph</span>}
                          {fs.map((f) => (
                            <span key={f.id} className="tbt-fx">ƒ {f.label}: <strong>{f.compiled.ok ? showFormulaResult(formulaValue(f, a.id)) : 'error'}</strong></span>
                          ))}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ol>
            </div>
          ) : (
          <div className="panel tdb-grid" style={{ overflowX: 'auto' }}>
          <table className="table-compact">
            <thead>
              <tr>
                <th>Athlete</th>
                {activeMetrics.map((m) => [
                  <th key={m.key}>
                    {m.label}
                    {m.unit ? ` (${m.unit})` : ''}{' '}
                    <button
                      type="button"
                      className="tdb-fx"
                      title={`New formula column from ${m.label}`}
                      aria-label={`Add formula column from ${m.label}`}
                      onClick={() => setFormulaModal({ metric: m, initial: null })}
                    >
                      + ƒ
                    </button>{' '}
                    <span role="button" style={{ cursor: 'pointer' }} title="Stop tracking this test" onClick={() => handleStopTracking(m)}>
                      ✕
                    </span>
                  </th>,
                  ...compiledFormulas.filter((f) => f.anchor_metric_key === m.key).map((f) => (
                    <th key={f.id} className="tdb-fcol" title={`${f.expr} · ${DATA_USED.find((d) => d.value === f.data_used)?.label}`}>
                      <span className="tdb-fname">ƒ {f.label}</span>{' '}
                      <button type="button" className="tdb-ficon" aria-label={`Edit ${f.label}`} title="Edit formula" onClick={() => setFormulaModal({ metric: m, initial: f })}>✎</button>
                      <button type="button" className="tdb-ficon" aria-label={`Delete ${f.label}`} title="Delete formula column" onClick={() => setConfirmDelete(f)}>✕</button>
                    </th>
                  )),
                ])}
              </tr>
            </thead>
            <tbody>
              {displayAthletes.map((a, rowIndex) => (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  {activeMetrics.map((m, colIndex) => {
                    const entry = entryFor(a.id, m.key)
                    const raw = entry?.value ?? ''
                    const ck = cellKey(a.id, m.key)
                    const mph = m.key === 'fly' ? flyMPH(ck in liveVals ? liveVals[ck] : entry?.value) : null
                    return [
                      <td key={m.key}>
                        <input
                          // Uncontrolled + keyed on the date: a new test day
                          // remounts every box fresh. Typed values live in
                          // liveVals (read by Save), so adding an athlete or
                          // switching views doesn't wipe what's been typed.
                          key={selectedDate}
                          ref={(el) => {
                            if (el) cellRefs.current.set(cellKey(a.id, m.key), el)
                            else cellRefs.current.delete(cellKey(a.id, m.key))
                          }}
                          type="number"
                          step="any"
                          defaultValue={ck in liveVals ? liveVals[ck] : raw}
                          inputMode="decimal"
                          placeholder="—"
                          onChange={(e) => typeValue(a.id, m.key, e.target.value)}
                          onKeyDown={(e) => {
                            // Spreadsheet-style arrow navigation: Up/Down
                            // moves within this test's column (same
                            // metric, next/prev athlete); Left/Right
                            // moves within this athlete's row (same
                            // athlete, next/prev test). preventDefault is
                            // required even with step="any" — some
                            // browsers still treat Up/Down on a number
                            // input as an increment/decrement spinner
                            // otherwise. Left/Right jump unconditionally
                            // rather than only at the text-cursor's edge
                            // (the usual spreadsheet nuance) because
                            // number inputs don't expose selectionStart/
                            // End consistently across browsers — the
                            // tradeoff is you can't arrow sideways to
                            // edit mid-value, only retype or click in.
                            const isVertical = e.key === 'ArrowDown' || e.key === 'ArrowUp'
                            const isHorizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
                            if (!isVertical && !isHorizontal) return
                            e.preventDefault()
                            let targetInput
                            if (isVertical) {
                              const targetAthlete = displayAthletes[rowIndex + (e.key === 'ArrowDown' ? 1 : -1)]
                              if (!targetAthlete) return
                              targetInput = cellRefs.current.get(cellKey(targetAthlete.id, m.key))
                            } else {
                              const targetMetric = activeMetrics[colIndex + (e.key === 'ArrowRight' ? 1 : -1)]
                              if (!targetMetric) return
                              targetInput = cellRefs.current.get(cellKey(a.id, targetMetric.key))
                            }
                            if (targetInput) { targetInput.focus(); targetInput.select() }
                          }}
                        />
                        {mph != null && <span className="sub"> {mph.toFixed(2)} mph</span>}
                      </td>,
                      ...compiledFormulas.filter((f) => f.anchor_metric_key === m.key).map((f) => (
                        <td key={f.id} className="tdb-fcell">{f.compiled.ok ? showFormulaResult(formulaValue(f, a.id)) : <span className="fm-error" title={f.compiled.error}>error</span>}</td>
                      )),
                    ]
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          )}
          {/* Sticky to the bottom of the screen, so Save is always in reach. */}
          <div className="tdb-actions">
            <button className="btn primary" type="button" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : `Save${changedCount ? ` (${changedCount})` : ''}`}
            </button>
            <button className="btn ghost" type="button" onClick={handleCancel} disabled={saving}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  )
}

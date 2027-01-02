import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as trackerApi from '../tracker/trackerApi'
import * as api from './reportsApi'
import { buildReport } from './reportBuilder'
import { ReportCard } from './ReportCard'
import { TeamReport } from './TeamReport'
import { syncAssessmentPSCs } from '../assessment/assessmentApi'

function athleteLabel(a) {
  return a ? a.name + (a.sport ? ` — ${a.sport}` : '') : ''
}

// Athlete-role scoping here is a UX convenience, not the security
// boundary — trackerApi.fetchAthletes already only returns this user's
// own row for an athlete-role session (athletes_select RLS), so there's
// nothing to filter client-side; the picker just naturally has one
// option instead of hiding a real list.
function AthleteReports({ tabs }) {
  const { membership, branding } = useAuth()
  const facilityId = membership.facilityId
  const isAthlete = membership.role === 'athlete'

  const [athletes, setAthletes] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useState('')
  const [showOptions, setShowOptions] = useState(false)
  // Raw rows for the picked athlete; the report is rebuilt from them when
  // the date range changes, no refetch.
  const [raw, setRaw] = useState(null)
  const [range, setRange] = useState({ from: '', to: '' })
  const [loading, setLoading] = useState(true)
  const [reportLoading, setReportLoading] = useState(false)
  const [error, setError] = useState('')
  const [shareUrl, setShareUrl] = useState('')
  const [sharing, setSharing] = useState(false)

  const selectedAthlete = useMemo(() => athletes.find((a) => a.id === selectedId) || null, [athletes, selectedId])
  const report = useMemo(
    () => (raw && selectedAthlete ? buildReport(selectedAthlete, raw, branding, range) : null),
    [raw, selectedAthlete, branding, range],
  )
  const rangeSet = Boolean(range.from || range.to)

  // Which daily metrics go on the report. Remembered on this device; body
  // weight and other unranked ones start off, so nobody's shows up on a
  // shared report without being ticked.
  const prefsKey = `sts.reportDaily.${facilityId}`
  const [dailyPrefs, setDailyPrefs] = useState(() => {
    try { return JSON.parse(localStorage.getItem(`sts.reportDaily.${facilityId}`)) || {} } catch { return {} }
  })
  const dailyChoices = report?.daily || []
  const dailyOn = (row) => dailyPrefs[row.key] ?? row.rank
  const shownReport = report && { ...report, daily: dailyChoices.filter(dailyOn) }

  function toggleDaily(row) {
    const next = { ...dailyPrefs, [row.key]: !dailyOn(row) }
    setDailyPrefs(next)
    try { localStorage.setItem(prefsKey, JSON.stringify(next)) } catch { /* private mode: lasts until reload */ }
    setShareUrl('') // a link made earlier had the old choice
  }

  function setRangeField(field, value) {
    setRange((r) => ({ ...r, [field]: value }))
    setShareUrl('') // a link made earlier was for the old range
  }
  const filteredAthletes = useMemo(() => {
    const t = query.toLowerCase()
    return athletes.filter((a) => a.name.toLowerCase().includes(t))
  }, [athletes, query])

  function pickAthlete(id) {
    setSelectedId(id)
    setQuery(athleteLabel(athletes.find((a) => a.id === id)))
  }

  useEffect(() => {
    let active = true
    // Coaches/owners: bring saved PSCs up to the current formula first, so
    // the report's strength benchmark (and any share link) matches Floor
    // Log. Athletes can't write assessments; they see what's saved.
    ;(isAthlete ? Promise.resolve() : syncAssessmentPSCs(facilityId))
      .then(() => trackerApi.fetchAthletes(facilityId))
      .then((a) => {
        if (!active) return
        setAthletes(a)
        if (a.length === 1) { setSelectedId(a[0].id); setQuery(athleteLabel(a[0])) }
      })
      .catch((err) => active && setError(err.message))
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [facilityId, isAthlete])

  useEffect(() => {
    if (!selectedId) { setRaw(null); return }
    let active = true
    setRaw(null)
    setReportLoading(true)
    setError('')
    setShareUrl('')
    api.fetchAllReportData(facilityId, selectedId)
      .then((data) => { if (active) setRaw(data) })
      .catch((err) => active && setError(err.message))
      .finally(() => active && setReportLoading(false))
    return () => { active = false }
  }, [selectedId, facilityId])

  async function handleShare() {
    if (!selectedId) return
    setSharing(true)
    setError('')
    try {
      const token = await api.createShare(facilityId, selectedId, dailyChoices.filter(dailyOn).map((r) => r.key))
      // The link carries the date range, so it opens the same report.
      const params = new URLSearchParams()
      if (range.from) params.set('from', range.from)
      if (range.to) params.set('to', range.to)
      const extra = params.toString() ? `&${params}` : ''
      const url = `${window.location.origin}${window.location.pathname}#report=${token}${extra}`
      setShareUrl(url)
      try { await navigator.clipboard.writeText(url) } catch { /* clipboard access not available, link is still shown */ }
    } catch (err) {
      setError(err.message)
    } finally {
      setSharing(false)
    }
  }

  if (loading) return <p className="sub">Loading Reports…</p>

  return (
    <div>
      <div className="no-print">
        <p className="eyebrow">Reports</p>
        <h2>{isAthlete ? 'My Report' : 'Athlete Reports'}</h2>
        {tabs}
        <p className="sub">{isAthlete ? 'Your testing, attendance, and training progress in one place.' : 'One page per athlete — testing, attendance, and training progress in one place.'}</p>
        {error && <p className="error-text" role="alert">{error}</p>}

        {!isAthlete && athletes.length > 1 && (
          <label className="field" style={{ maxWidth: 340, position: 'relative' }}>
            <span className="lab">Athlete</span>
            <input
              placeholder="Select athlete…"
              autoComplete="off"
              value={query}
              onFocus={() => { setQuery(''); setShowOptions(true) }}
              onChange={(e) => { setQuery(e.target.value); setShowOptions(true) }}
              onBlur={() => setTimeout(() => { setShowOptions(false); setQuery(athleteLabel(selectedAthlete)) }, 200)}
            />
            {showOptions && (
              <div className="panel" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10, padding: 8, maxHeight: 220, overflowY: 'auto' }}>
                {!filteredAthletes.length && <div className="sub">No athletes match</div>}
                {filteredAthletes.map((a) => (
                  <div key={a.id} onMouseDown={(e) => { e.preventDefault(); setShowOptions(false); pickAthlete(a.id) }} style={{ padding: '8px 6px', cursor: 'pointer' }}>
                    {a.name}{a.sport ? <small className="sub"> — {a.sport}</small> : null}
                  </div>
                ))}
              </div>
            )}
          </label>
        )}

        <div className="report-range">
          <span className="lab">Date range</span>
          <label className="rr-field">
            <span className="sr-only">From</span>
            <input type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRangeField('from', e.target.value)} />
          </label>
          <span className="rr-to">to</span>
          <label className="rr-field">
            <span className="sr-only">To</span>
            <input type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRangeField('to', e.target.value)} />
          </label>
          {rangeSet && (
            <button className="btn ghost btn-small" type="button" onClick={() => { setRange({ from: '', to: '' }); setShareUrl('') }}>Clear</button>
          )}
          <span className="rr-hint">{rangeSet ? 'Only data in this range' : 'Blank = all time · training load last 30 days'}</span>
        </div>

        {!reportLoading && dailyChoices.length > 0 && (
          <fieldset className="report-daily">
            <legend className="lab">Daily tracking on this report</legend>
            {dailyChoices.map((r) => (
              <label key={r.key}>
                <input type="checkbox" checked={dailyOn(r)} onChange={() => toggleDaily(r)} />
                {r.label}
              </label>
            ))}
          </fieldset>
        )}

        {athletes.length === 0 && <p className="sub">No athletes yet — add one in Tracker first.</p>}
        {!selectedId && athletes.length > 1 && <p className="sub">Pick an athlete to see their report.</p>}
        {selectedId && reportLoading && <p className="sub">Loading report…</p>}
      </div>

      {report && !reportLoading && (
        <ReportCard
          report={shownReport}
          onPrint={() => window.print()}
          onShare={isAthlete ? undefined : (sharing ? undefined : handleShare)}
          shareUrl={shareUrl}
        />
      )}
    </div>
  )
}

// Coaches and owners pick between one athlete and one team. Athletes only
// ever have their own report.
export function ReportsModule() {
  const { membership } = useAuth()
  const [view, setView] = useState('athlete')
  if (membership.role === 'athlete') return <AthleteReports />

  const tabs = (
    <div className="tr-tabs no-print" role="group" aria-label="Report type">
      {[['athlete', 'Athlete'], ['team', 'Team']].map(([key, label]) => (
        <button key={key} className="btn ghost btn-small" type="button" aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>
      ))}
    </div>
  )
  if (view === 'athlete') return <AthleteReports tabs={tabs} />
  return (
    <div>
      <div className="no-print">
        <p className="eyebrow">Reports</p>
        <h2>Team Report</h2>
        {tabs}
        <p className="sub">How a team from Attendance is progressing as a group.</p>
      </div>
      <TeamReport />
    </div>
  )
}

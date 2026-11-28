import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as trackerApi from '../tracker/trackerApi'
import * as api from './assessmentApi'
import { ASSESS_MOVES, PSC_LIFTS, computePSC } from './assessMoves'
import { AddPlayerModal } from '../floor-log/AddPlayerModal'
import { refreshAthleteDayPSCs } from '../floor-log/dayPsc'

function playerLabel(a) {
  return a ? a.name + (a.height_feet != null ? ` — ${a.height_feet}'${a.height_inches || 0}"` : '') : ''
}

export function AssessmentModule() {
  const { membership } = useAuth()
  const facilityId = membership.facilityId

  const [athletes, setAthletes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [query, setQuery] = useState('')
  const [showOptions, setShowOptions] = useState(false)
  const [activeId, setActiveId] = useState(null)
  const [showAddPlayer, setShowAddPlayer] = useState(false)

  const [assessment, setAssessment] = useState(null)
  const [weightInputs, setWeightInputs] = useState({})
  const [assessLoading, setAssessLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [savedNote, setSavedNote] = useState('')
  // The movements that don't count toward the PSC start collapsed — only
  // the main lifts show when an athlete is opened.
  const [showOtherMoves, setShowOtherMoves] = useState(false)

  const refreshAthletes = async () => setAthletes(await trackerApi.fetchAthletes(facilityId))

  useEffect(() => {
    let active = true
    // Bring every saved PSC up to the current formula before showing any.
    api.syncAssessmentPSCs(facilityId)
      .then(() => trackerApi.fetchAthletes(facilityId))
      .then((a) => { if (active) { setAthletes(a); setLoading(false) } })
      .catch((err) => { if (active) { setError(err.message); setLoading(false) } })
    return () => { active = false }
  }, [facilityId])

  const activeAthlete = useMemo(() => athletes.find((a) => a.id === activeId) || null, [athletes, activeId])
  const filteredAthletes = useMemo(() => {
    const t = query.toLowerCase()
    return athletes.filter((a) => a.name.toLowerCase().includes(t))
  }, [athletes, query])

  function setActivePlayer(id) {
    setActiveId(id)
    const a = athletes.find((x) => x.id === id)
    setQuery(playerLabel(a))
  }

  useEffect(() => {
    if (!activeAthlete) { setAssessment(null); setWeightInputs({}); return }
    let active = true
    setAssessLoading(true)
    setNotice('')
    setSavedNote('')
    api.fetchAssessment(facilityId, activeAthlete.id)
      .then((a) => {
        if (!active) return
        setAssessment(a)
        const w = {}
        ASSESS_MOVES.forEach((m) => { w[m.key] = a?.weights?.[m.key] ?? '' })
        setWeightInputs(w)
      })
      .catch((err) => active && setError(err.message))
      .finally(() => active && setAssessLoading(false))
    return () => { active = false }
  }, [activeAthlete, facilityId])

  async function handleCompute() {
    if (!activeAthlete) return
    if (activeAthlete.height_feet == null) { setNotice("Set the player's height in the Roster first — the PSC math needs it."); return }
    const weights = {}
    Object.entries(weightInputs).forEach(([key, v]) => { if (v !== '') weights[key] = +v })
    const psc = computePSC(weights, activeAthlete.height_feet, activeAthlete.height_inches)
    if (psc == null) { setNotice('Enter a working weight for at least one of the PSC lifts (marked PSC).'); return }
    setSaving(true)
    setNotice('')
    setSavedNote('')
    try {
      const assessedOn = new Date().toISOString().slice(0, 10)
      const saved = await api.saveAssessment(facilityId, activeAthlete.id, { psc, weights, refPerDay: PSC_LIFTS.length, assessedOn })
      setAssessment(saved)
      // A re-test carries straight into Floor Log: this week's and later
      // already-opened days get the new PSC (past weeks keep theirs).
      try {
        const n = await refreshAthleteDayPSCs(facilityId, activeAthlete)
        setSavedNote(n ? `Floor Log updated: ${n === 1 ? '1 day' : `${n} days`} from this week on ${n === 1 ? 'uses' : 'use'} the new PSC.` : '')
      } catch (err) {
        setSavedNote(`Saved, but Floor Log days weren't updated (${err.message}) — use ↻ in Floor Log.`)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const otherMoves = ASSESS_MOVES.filter((m) => !m.countsTowardPSC)
  const otherFilled = otherMoves.filter((m) => weightInputs[m.key] !== '' && weightInputs[m.key] != null && +weightInputs[m.key] > 0).length

  function renderMoveRow(m) {
    return (
      <tr key={m.key}>
        <td>{m.label}{m.countsTowardPSC && <small style={{ color: 'var(--green)', fontWeight: 800, marginLeft: 6 }}>PSC</small>}</td>
        <td>{m.reps}</td>
        <td>
          <input
            type="number"
            step="5"
            min="0"
            inputMode="numeric"
            placeholder="lbs"
            value={weightInputs[m.key] ?? ''}
            onChange={(e) => setWeightInputs((w) => ({ ...w, [m.key]: e.target.value }))}
          />
        </td>
      </tr>
    )
  }

  if (loading) return <p className="sub">Loading Assessment…</p>
  if (error) return <p className="error-text" role="alert">{error}</p>

  return (
    <div>
      <h2>Assessment</h2>
      <p className="sub">Pick a player, enter a hard-but-completable working weight for each movement, then Compute. This sets the player's PSC and lets Floor Log auto-fill it and auto-prescribe weights to hit it.</p>

      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <label className="field" style={{ flex: 1, minWidth: 220, marginBottom: 0, position: 'relative' }}>
          <span className="lab">Player</span>
          <input
            placeholder="Select player…"
            autoComplete="off"
            value={query}
            onFocus={() => { setQuery(''); setShowOptions(true) }}
            onChange={(e) => { setQuery(e.target.value); setShowOptions(true) }}
            onBlur={() => setTimeout(() => { setShowOptions(false); setQuery(playerLabel(activeAthlete)) }, 200)}
          />
          {showOptions && (
            <div className="panel" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10, padding: 8, maxHeight: 220, overflowY: 'auto' }}>
              {!filteredAthletes.length && <div className="sub">No players — tap + Add Player</div>}
              {filteredAthletes.map((a) => (
                <div key={a.id} onMouseDown={(e) => { e.preventDefault(); setShowOptions(false); setActivePlayer(a.id) }} style={{ padding: '8px 6px', cursor: 'pointer' }}>
                  {a.name} <small className="sub">{a.height_feet != null ? `${a.height_feet}'${a.height_inches || 0}"` : 'no ht'}</small>
                </div>
              ))}
            </div>
          )}
        </label>
        <button className="btn ghost" type="button" onClick={() => setShowAddPlayer(true)} style={{ alignSelf: 'flex-end' }}>+ Add Player</button>
      </div>

      {showAddPlayer && (
        <AddPlayerModal
          onClose={() => setShowAddPlayer(false)}
          onSave={async (input) => {
            const a = await trackerApi.addAthlete(facilityId, input)
            await refreshAthletes()
            setShowAddPlayer(false)
            setActivePlayer(a.id)
          }}
        />
      )}

      {!activeAthlete && <p className="sub">Pick a player to begin — or add one.</p>}

      {activeAthlete && assessLoading && <p className="sub">Loading assessment…</p>}

      {activeAthlete && !assessLoading && (
        <div className="panel">
          {activeAthlete.height_feet == null && <p className="sub">Set {activeAthlete.name}'s height in the Roster (Tracker) — the PSC math needs it.</p>}
          <p className="eyebrow" style={{ marginBottom: 2 }}>PSC · weekly</p>
          <h2 style={{ marginBottom: 4 }}>{assessment?.psc != null ? Number(assessment.psc).toFixed(2) : '—'}</h2>
          <p className="sub">{activeAthlete.name} · {activeAthlete.height_feet != null ? `${activeAthlete.height_feet}'${activeAthlete.height_inches || 0}"` : 'no height'}{assessment?.assessed_on ? ` · assessed ${assessment.assessed_on}` : ''}</p>

          <table style={{ margin: '16px 0' }}>
            <thead>
              <tr><th>Movement</th><th>Reps</th><th>Working Weight (lbs)</th></tr>
            </thead>
            <tbody>
              {ASSESS_MOVES.filter((m) => m.countsTowardPSC).map(renderMoveRow)}
              <tr>
                <td colSpan={3} style={{ padding: '10px 0' }}>
                  <button
                    className="btn ghost"
                    type="button"
                    aria-expanded={showOtherMoves}
                    onClick={() => setShowOtherMoves((v) => !v)}
                    style={{ width: '100%', display: 'flex', justifyContent: 'space-between', gap: 12 }}
                  >
                    <span>{showOtherMoves ? '▾' : '▸'} Other movements ({otherMoves.length}) — don't change the PSC</span>
                    <span style={{ opacity: 0.7, fontWeight: 400 }}>{otherFilled} entered</span>
                  </button>
                </td>
              </tr>
              {showOtherMoves && otherMoves.map(renderMoveRow)}
            </tbody>
          </table>

          {notice && <p className="error-text" role="alert">{notice}</p>}
          <button className="btn primary" type="button" onClick={handleCompute} disabled={saving}>Compute &amp; Save PSC</button>
          {savedNote && <p className="sub" role="status" style={{ marginTop: 12, color: 'var(--green)' }}>{savedNote}</p>}
          {assessment?.psc != null && (
            <p className="sub" style={{ marginTop: 12 }}>Weekly PSC saved for <b style={{ color: 'var(--white)' }}>{activeAthlete.name}</b>: {Number(assessment.psc).toFixed(2)}. Floor Log splits it across each training day and prescribes weights to hit it.</p>
          )}
        </div>
      )}
    </div>
  )
}

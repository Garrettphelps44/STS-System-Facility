import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import * as trackerApi from '../modules/tracker/trackerApi'

// Owner/coach only — AppShell doesn't render this for the athlete role.
// An athlete invite pins the login to one athletes row: pick them from the
// roster (so the login opens their existing Floor Log history), or create
// a new athlete if they aren't on it yet. That login then sees only their
// own Floor Log and Report. Height (ft/in) is optional here; Floor Log's
// workload (ASC) math needs it and an athlete can't set it themselves, so
// it can be added now or later on the Roster.
//
// Rendered as a modal (same .modal-overlay/.modal-panel pattern as
// SessionModal etc.), triggered from a compact button in the brandbar
// rather than sitting inline at the bottom of every module page.
export function InvitePanel({ facilityId, onClose, onCreated }) {
  const [role, setRole] = useState('coach')
  const [athleteName, setAthleteName] = useState('')
  const [roster, setRoster] = useState([])
  const [athletePick, setAthletePick] = useState('') // athlete id, or 'new'
  const [athleteQuery, setAthleteQuery] = useState('')
  const [feet, setFeet] = useState('')
  const [inches, setInches] = useState('')

  useEffect(() => {
    let live = true
    trackerApi.fetchAthletes(facilityId).then((a) => live && setRoster(a)).catch(() => {})
    return () => { live = false }
  }, [facilityId])
  const matches = useMemo(() => {
    const t = athleteQuery.toLowerCase()
    return roster.filter((a) => a.name.toLowerCase().includes(t))
  }, [roster, athleteQuery])
  const picked = roster.find((a) => a.id === athletePick) || null

  // Picking someone fills in the height already on their roster record.
  function pickAthlete(a) {
    setAthletePick(a.id)
    setFeet(a.height_feet ?? '')
    setInches(a.height_feet != null ? (a.height_inches ?? 0) : '')
    setLink('')
  }
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleCreate(e) {
    e.preventDefault()
    setError('')
    setLink('')

    if (role === 'athlete' && !picked && !(athletePick === 'new' && athleteName.trim())) {
      setError(athletePick === 'new' ? "Enter the new athlete's name." : 'Pick the athlete from the roster (or add a new one).')
      return
    }
    // Blank = no height given (an existing one is left alone). Anything
    // typed has to be a real height.
    const hasHeight = feet !== '' || inches !== ''
    const ft = hasHeight ? Number(feet) : null
    const inch = hasHeight ? Number(inches) : null // '' -> 0 inches
    if (role === 'athlete' && hasHeight && (feet === '' || !Number.isInteger(ft) || ft < 3 || ft > 8 || !Number.isInteger(inch) || inch < 0 || inch > 11)) {
      setError('Check the height — feet 3–8 and inches 0–11, or leave both blank.')
      return
    }

    setSubmitting(true)
    try {
      let athleteId = null
      if (role === 'athlete' && picked) {
        athleteId = picked.id
        if (hasHeight && (picked.height_feet !== ft || (picked.height_inches ?? 0) !== inch)) {
          await trackerApi.updateAthlete(picked.id, { height_feet: ft, height_inches: inch })
        }
      } else if (role === 'athlete') {
        const athlete = await trackerApi.addAthlete(facilityId, { name: athleteName, heightFeet: ft, heightInches: inch })
        athleteId = athlete.id
      }

      const { data: invite, error: inviteError } = await supabase
        .from('invites')
        .insert({ facility_id: facilityId, role, athlete_id: athleteId })
        .select('token')
        .single()
      if (inviteError) throw inviteError

      setLink(`${window.location.origin}${window.location.pathname}?invite=${invite.token}`)
      setAthleteName('')
      if (role === 'athlete') {
        setRoster(await trackerApi.fetchAthletes(facilityId))
        setAthletePick(athleteId) // a new athlete is on the roster now — name them below
      }
      onCreated?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="modal-overlay no-print" role="dialog" aria-modal="true">
      <form className="modal-panel" onSubmit={handleCreate}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
          <div>
            <p className="eyebrow" style={{ marginBottom: 2 }}>Team</p>
            <h2 style={{ fontSize: 16 }}>Invite someone</h2>
          </div>
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
        </div>
        <label className="field">
          <span className="lab">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="coach">Coach</option>
            <option value="athlete">Athlete</option>
          </select>
        </label>
        {role === 'athlete' && (
          <>
            <p className="sub" style={{ marginTop: 0 }}>Athletes only get their own Floor Log and Report — they can log their sets, nothing else.</p>
            <label className="field">
              <span className="lab">Athlete</span>
              <input
                placeholder="Search the roster…"
                autoComplete="off"
                value={picked ? picked.name : athleteQuery}
                onChange={(e) => { setAthleteQuery(e.target.value); setAthletePick('') }}
                onFocus={() => { if (picked) { setAthleteQuery(''); setAthletePick('') } }}
              />
            </label>
            {!picked && athletePick !== 'new' && (
              <div className="invite-athlete-list">
                {matches.slice(0, 50).map((a) => (
                  <button key={a.id} type="button" className="invite-athlete" onClick={() => pickAthlete(a)}>
                    {a.name}{a.sport ? <small className="sub"> — {a.sport}</small> : null}
                  </button>
                ))}
                {!matches.length && <div className="sub" style={{ padding: '6px 8px' }}>No one on the roster matches.</div>}
                <button type="button" className="invite-athlete invite-athlete-new" onClick={() => { setAthletePick('new'); setAthleteName(athleteQuery); setFeet(''); setInches(''); setLink('') }}>
                  + New athlete{athleteQuery ? ` "${athleteQuery}"` : ''} (not on the roster)
                </button>
              </div>
            )}
            {athletePick === 'new' && (
              <label className="field">
                <span className="lab">New athlete name <button type="button" className="tdb-collapse" style={{ color: 'var(--green)', marginLeft: 8 }} onClick={() => setAthletePick('')}>pick from roster instead</button></span>
                <input autoFocus value={athleteName} onChange={(e) => setAthleteName(e.target.value)} />
              </label>
            )}
            {(picked || athletePick === 'new') && (
              <div className="invite-height">
                <label className="field">
                  <span className="lab">Height ft (optional)</span>
                  <input type="number" inputMode="numeric" min={3} max={8} step={1} placeholder="6" value={feet} onChange={(e) => setFeet(e.target.value)} />
                </label>
                <label className="field">
                  <span className="lab">In (optional)</span>
                  <input type="number" inputMode="numeric" min={0} max={11} step={1} placeholder="0" value={inches} onChange={(e) => setInches(e.target.value)} />
                </label>
                <p className="sub invite-height-note">
                  {picked && picked.height_feet == null ? 'Not on their roster record yet. ' : ''}
                  Floor Log needs it to calculate workload (ASC) — you can add it later on the Roster.
                </p>
              </div>
            )}
          </>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={submitting}>Generate invite link</button>
        {link && (
          <p className="sub">
            {role === 'athlete' && picked ? <>Send this to <b>{picked.name}</b> — it </> : 'Share this link — it '}expires in 14 days: <code>{link}</code>
          </p>
        )}
      </form>
    </div>
  )
}

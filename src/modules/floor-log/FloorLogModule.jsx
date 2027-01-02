import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as trackerApi from '../tracker/trackerApi'
import * as buildProgramApi from '../build-program/buildProgramApi'
import * as exercisesApi from '../build-program/exercisesApi'
import { fmtISO } from '../build-program/constants'
import { AddPlayerModal } from './AddPlayerModal'
import { isChangedRow } from './floorEngine'
import { FloorLogSession } from './FloorLogSession'
import { athleteProgramId } from '../build-program/athleteProgram'
import * as floorLogApi from './floorLogApi'
import * as attendanceApi from '../attendance/attendanceApi'
import { syncAssessmentPSCs } from '../assessment/assessmentApi'

function playerLabel(a) {
  return a ? a.name + (a.height_feet != null ? ` — ${a.height_feet}'${a.height_inches || 0}"` : '') : ''
}

// Who's on the floor, who's selected and the date, saved for this
// browser tab (per facility) so a page reload — or the tablet dropping a
// backgrounded tab — comes back to the same floor. Logged sets already
// save as they're typed; this is just the screen around them.
function floorKey(facilityId) { return `sts.floorLog.${facilityId}` }
function todayISO() { return fmtISO(new Date()) }
function loadFloorState(facilityId) {
  try { return JSON.parse(sessionStorage.getItem(floorKey(facilityId))) || {} } catch { return {} }
}

export function FloorLogModule({ active = true }) {
  const { membership } = useAuth()
  const facilityId = membership.facilityId
  // An athlete login logs only themselves: no roster, player search, team
  // picker or program change — just their own name, program and date.
  const isAthlete = membership.role === 'athlete'
  const [saved] = useState(() => loadFloorState(facilityId))

  // Each athlete has their own program (athletes.program_id), set by a
  // coach — there's no default. The Program dropdown always shows the
  // selected athlete's program, so nothing carries over from one athlete
  // to the next.
  const [programs, setPrograms] = useState([])
  const [programCache, setProgramCache] = useState({}) // id -> full program row
  const [programError, setProgramError] = useState('')
  const [athletes, setAthletes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [query, setQuery] = useState('')
  const [showOptions, setShowOptions] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const listRef = useRef(null)
  const [roster, setRoster] = useState(() => (Array.isArray(saved.roster) ? saved.roster : [])) // session "on the floor" chip list
  const [activeId, setActiveId] = useState(() => saved.activeId || null)
  // Floor Log opens on today. A date restored from this tab is kept only if
  // it was set today — a tab left open overnight comes back on the new day.
  const [date, setDate] = useState(() => (saved.savedOn === todayISO() && saved.date) || todayISO())
  const [showAddPlayer, setShowAddPlayer] = useState(false)
  const [doneNotice, setDoneNotice] = useState('')
  const [teams, setTeams] = useState([])
  const [groupNotice, setGroupNotice] = useState('')

  const refreshAthletes = useCallback(async () => setAthletes(await trackerApi.fetchAthletes(facilityId)), [facilityId])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        // Saved PSCs brought up to the current formula before any session
        // reads one (sessions only render after this load finishes). Coach
        // only — it rewrites assessments, which an athlete can't.
        if (!isAthlete) await syncAssessmentPSCs(facilityId)
        const [progs, aths, tms] = await Promise.all([
          buildProgramApi.fetchPrograms(facilityId),
          trackerApi.fetchAthletes(facilityId), // an athlete gets only their own row (RLS)
          isAthlete ? [] : attendanceApi.fetchTeams(facilityId),
        ])
        if (!active) return
        setPrograms(progs)
        setAthletes(aths)
        setTeams(tms)
        // A restored floor only keeps athletes that still exist.
        const ids = new Set(aths.map((a) => a.id))
        setRoster((r) => r.filter((id) => ids.has(id)))
        setActiveId((id) => (id && ids.has(id) ? id : null))
        const restored = aths.find((a) => a.id === saved.activeId)
        if (restored) setQuery(playerLabel(restored))
      } catch (err) {
        if (active) setError(err.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [facilityId, isAthlete])

  useEffect(() => {
    try { sessionStorage.setItem(floorKey(facilityId), JSON.stringify({ roster, activeId, date, savedOn: todayISO() })) } catch { /* storage unavailable: just not remembered */ }
  }, [facilityId, roster, activeId, date])

  // Back on this tab after working elsewhere (Floor Log stays mounted while
  // hidden): pick up athletes, heights, programs and teams added or edited
  // meanwhile — without touching the floor, the selection or the open
  // session.
  const firstShow = useRef(true)
  useEffect(() => {
    if (!active) return
    if (firstShow.current) { firstShow.current = false; return } // the initial load covers this
    let live = true
    Promise.all([
      buildProgramApi.fetchPrograms(facilityId),
      trackerApi.fetchAthletes(facilityId),
      isAthlete ? [] : attendanceApi.fetchTeams(facilityId),
    ]).then(([progs, aths, tms]) => {
      if (!live) return
      setPrograms(progs)
      setAthletes(aths)
      setTeams(tms)
    }).catch((err) => live && setGroupNotice(err.message))
    return () => { live = false }
  }, [active, facilityId, isAthlete])

  // An athlete is always on their own linked record.
  const currentId = isAthlete ? membership.athleteId : activeId
  const activeAthlete = useMemo(() => athletes.find((a) => a.id === currentId) || null, [athletes, currentId])

  const effectiveProgramId = athleteProgramId(activeAthlete, programs)
  // Only ever the program for whoever is selected right now — never a
  // previous athlete's, which is what keeps a session from being seeded
  // from the wrong program while the next one loads.
  const program = effectiveProgramId ? programCache[effectiveProgramId] || null : null

  useEffect(() => {
    if (!effectiveProgramId || programCache[effectiveProgramId]) return
    let active = true
    buildProgramApi.fetchProgram(effectiveProgramId).then((row) => {
      if (!active) return
      setProgramCache((c) => ({ ...c, [row.id]: row }))
    }).catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [effectiveProgramId, programCache])

  // The facility's own exercises (0016) for the exercise search; re-read
  // when the tab comes back. A coach can add one from the search.
  const [customExercises, setCustomExercises] = useState([])
  useEffect(() => {
    if (!active) return
    let live = true
    exercisesApi.fetchCustomExercises(facilityId).then((n) => live && setCustomExercises(n)).catch(() => {})
    return () => { live = false }
  }, [facilityId, active])
  async function handleAddNewExercise(name) {
    const saved = await exercisesApi.addCustomExercise(facilityId, name)
    setCustomExercises(await exercisesApi.fetchCustomExercises(facilityId))
    return saved
  }

  // Coach edits from the program calendar (0015): the whole-program ones
  // plus this athlete's own. A session isn't shown until the edits for its
  // program + athlete are in, so a day is never seeded without them — if
  // they can't be read, there's an error and a Retry instead.
  // Re-read when the tab comes back; unchanged edits keep the same array,
  // so an open session doesn't reload for nothing, and a failed re-read
  // leaves the edits already loaded in place.
  const [edits, setEdits] = useState({ key: '', rows: null, error: '' })
  const [editsTry, setEditsTry] = useState(0)
  const editsKey = effectiveProgramId && currentId ? `${effectiveProgramId}|${currentId}` : ''
  useEffect(() => {
    if (!editsKey || !active) return
    let live = true
    buildProgramApi.fetchProgramEdits(effectiveProgramId, currentId)
      .then((rows) => live && setEdits((cur) => (cur.key === editsKey && JSON.stringify(cur.rows) === JSON.stringify(rows) ? cur : { key: editsKey, rows, error: '' })))
      .catch((err) => live && setEdits((cur) => (cur.key === editsKey && cur.rows ? cur : { key: editsKey, rows: null, error: err.message })))
    return () => { live = false }
  }, [editsKey, active, effectiveProgramId, currentId, editsTry])

  // Assign a program to the selected athlete only. The session open on
  // screen was built from their old program, so it's reloaded from the
  // new one — asking first if sets were already logged in it.
  async function handleProgramChange(newId) {
    if (!activeAthlete || !newId || newId === effectiveProgramId) return
    setProgramError('')
    try {
      if (date) {
        const sess = await floorLogApi.ensureSession(facilityId, activeAthlete.id, date)
        const rows = await floorLogApi.fetchLogs(sess.id)
        const newName = programs.find((p) => p.id === newId)?.name || 'this program'
        const touched = sess.edited_at || rows.some((r) => r.logged_at || isChangedRow(r))
        // A first program replaces nothing, so a day with work in it is kept.
        if (touched && effectiveProgramId && !window.confirm(`Move ${activeAthlete.name} to ${newName}? The ${date} session will be reloaded from it, clearing what's been logged or changed in it.`)) return
        if (!touched || effectiveProgramId) await floorLogApi.switchSessionDay(sess.id, null)
      }
      await trackerApi.updateAthlete(activeAthlete.id, { program_id: newId })
      await refreshAthletes()
    } catch (err) {
      setProgramError(err.message)
    }
  }

  const filteredAthletes = useMemo(() => {
    const t = query.toLowerCase()
    return athletes.filter((a) => a.name.toLowerCase().includes(t))
  }, [athletes, query])

  function pickPlayer(id) {
    setShowOptions(false)
    addToFloor(id)
  }

  // Arrow keys move through the list (scrolling it along), Enter picks,
  // Escape closes — so a long roster can be browsed without the mouse.
  function handlePlayerKey(e) {
    if (!showOptions || !filteredAthletes.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setHighlight((h) => Math.min(filteredAthletes.length - 1, Math.max(0, h + step)))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const a = filteredAthletes[Math.min(highlight, filteredAthletes.length - 1)]
      if (a) pickPlayer(a.id)
    } else if (e.key === 'Escape') {
      setShowOptions(false)
    }
  }

  useEffect(() => {
    if (!showOptions) return
    listRef.current?.querySelector(`[data-index="${highlight}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlight, showOptions])

  function setActivePlayer(id) {
    setActiveId(id)
    const a = athletes.find((x) => x.id === id)
    setQuery(playerLabel(a))
  }

  function addToFloor(id) {
    setRoster((r) => (r.includes(id) ? r : [...r, id]))
    setActivePlayer(id)
  }

  // Put a whole group on the floor: everyone marked present or late on
  // that team in Attendance for the Floor Log date. Adds to whoever's
  // already on the floor (no duplicates); each comes in on their own
  // program. Roster order follows the athlete list (alphabetical).
  async function handleAddGroup(teamId) {
    if (!teamId || !date) return
    const team = teams.find((t) => t.id === teamId)
    setGroupNotice('')
    try {
      const ids = await attendanceApi.fetchAttendingAthleteIds(facilityId, teamId, date)
      const attending = athletes.filter((a) => ids.includes(a.id)).map((a) => a.id)
      if (!attending.length) {
        setGroupNotice(`Nobody on ${team.name} is marked present or late on ${date}.`)
        return
      }
      const added = attending.filter((id) => !roster.includes(id))
      setRoster((r) => [...r, ...added.filter((id) => !r.includes(id))])
      if (!activeId) setActivePlayer(attending[0])
      const already = attending.length - added.length
      setGroupNotice(`Added ${added.length} from ${team.name} (present or late on ${date})${already ? ` — ${already} already on the floor` : ''}.`)
    } catch (err) {
      setGroupNotice(err.message)
    }
  }

  function removeFromRoster(id) {
    const rest = roster.filter((x) => x !== id)
    setRoster(rest)
    if (activeId === id) {
      if (rest[0]) setActivePlayer(rest[0])
      else { setActiveId(null); setQuery('') }
    }
  }

  // An athlete tapped Done and their session is confirmed saved: take them
  // off the floor so it's obvious they're finished (the next athlete on the
  // floor, if any, comes up). Their data stays — reopen them any time.
  function handleSessionDone(athlete) {
    if (isAthlete) {
      setDoneNotice(`✓ Saved — ${date}. Nice work.`)
      setTimeout(() => setDoneNotice(''), 6000)
      return
    }
    removeFromRoster(athlete.id)
    setDoneNotice(`✓ ${athlete.name} is done — ${date} saved.`)
    setTimeout(() => setDoneNotice((n) => (n.includes(athlete.name) ? '' : n)), 6000)
  }

  if (loading) return <p className="sub">Loading Floor Log…</p>
  if (error) return <p className="error-text" role="alert">{error}</p>

  return (
    <div className="floor-compact">
      <h2>Floor Log</h2>

      {isAthlete ? (
        <div className="panel floor-bar">
          <div className="field fb-player" style={{ marginBottom: 0 }}>
            <span className="lab">Athlete</span>
            <div className="fb-static">{activeAthlete ? activeAthlete.name : '—'}</div>
          </div>
          <div className="field fb-program" style={{ marginBottom: 0 }}>
            <span className="lab">Program</span>
            <div className="fb-static">{programs.find((p) => p.id === effectiveProgramId)?.name || '—'}</div>
          </div>
          <label className="field fb-date" style={{ marginBottom: 0 }}>
            <span className="lab">Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
      ) : (
      /* The athlete bar: one line on a tablet/desktop (wraps on a phone). */
      <div className="panel floor-bar">
        <label className="field fb-program" style={{ marginBottom: 0 }} title={activeAthlete ? `Program for ${activeAthlete.name}` : 'Pick a player first'}>
          <span className="lab">Program</span>
          <select value={effectiveProgramId || ''} disabled={!activeAthlete} onChange={(e) => handleProgramChange(e.target.value)}>
            {!programs.length && <option value="">— build or save a program first —</option>}
            {programs.length > 0 && !effectiveProgramId && <option value="">{activeAthlete ? 'Not set — choose…' : '—'}</option>}
            {programs.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {programError && <span className="error-text" role="alert">{programError}</span>}
        </label>

        <label className="field fb-player" style={{ marginBottom: 0, position: 'relative' }}>
          <span className="lab">Player</span>
          <input
            placeholder="Select player…"
            autoComplete="off"
            value={query}
            onFocus={() => { setQuery(''); setShowOptions(true); setHighlight(0) }}
            onChange={(e) => { setQuery(e.target.value); setShowOptions(true); setHighlight(0) }}
            onKeyDown={handlePlayerKey}
            onBlur={() => setTimeout(() => { setShowOptions(false); setQuery(playerLabel(activeAthlete)) }, 200)}
          />
          {showOptions && (
            // Long rosters scroll inside this box. mousedown is swallowed on
            // the whole box (not just the rows) so grabbing its scrollbar
            // doesn't blur the input and close the list mid-scroll;
            // overscroll stays inside it so the page doesn't move with it.
            <div
              ref={listRef}
              className="panel"
              onMouseDown={(e) => e.preventDefault()}
              style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10, padding: 6, maxHeight: 'min(360px, 55vh)', overflowY: 'auto', overscrollBehavior: 'contain' }}
            >
              {!filteredAthletes.length && <div className="sub">No players — tap + Add Player</div>}
              {filteredAthletes.length > 0 && (
                <div className="sub" style={{ position: 'sticky', top: -6, background: 'var(--panel)', padding: '4px 6px', fontSize: 12, zIndex: 1 }}>
                  {filteredAthletes.length} player{filteredAthletes.length === 1 ? '' : 's'}{query ? ` matching "${query}"` : ''} · ↑↓ Enter
                </div>
              )}
              {filteredAthletes.map((a, i) => (
                <div
                  key={a.id}
                  data-index={i}
                  // A full click picks (not mousedown), so a press-and-drag
                  // across the list — scrolling it — never picks someone.
                  onClick={() => pickPlayer(a.id)}
                  onMouseEnter={() => setHighlight(i)}
                  style={{ display: 'flex', alignItems: 'baseline', gap: 6, padding: '7px 6px', cursor: 'pointer', borderRadius: 'var(--radius)', background: i === highlight ? 'var(--panel-2, rgba(127,127,127,.15))' : 'transparent' }}
                >
                  <span style={{ flex: 1 }}>{a.name} <small className="sub">{a.height_feet != null ? `${a.height_feet}'${a.height_inches || 0}"` : 'no ht'}</small></span>
                  {roster.includes(a.id) && <small style={{ color: 'var(--green)', fontWeight: 700 }}>on floor</small>}
                </div>
              ))}
            </div>
          )}
        </label>

        <button className="btn ghost fb-add" type="button" onClick={() => setShowAddPlayer(true)} title="Add a new player">+<span className="fb-add-word"> Player</span></button>

        <label className="field fb-team" style={{ marginBottom: 0 }} title="Add everyone on a team marked present or late on this date">
          <span className="lab">Attendance</span>
          <select
            value=""
            disabled={!teams.length || !date}
            title={!teams.length ? 'No teams in Attendance yet' : `Add everyone marked present or late on ${date}`}
            onChange={(e) => handleAddGroup(e.target.value)}
          >
            <option value="">{teams.length ? 'Add a team…' : 'No teams yet'}</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>

        <label className="field fb-date" style={{ marginBottom: 0 }}>
          <span className="lab">Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      )}
      {groupNotice && <p className="sub" role="status">{groupNotice}</p>}

      {!isAthlete && roster.length > 0 && (
        <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {roster.map((id) => {
            const a = athletes.find((x) => x.id === id)
            if (!a) return null
            return (
              <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button className="btn" aria-pressed={id === activeId} type="button" onClick={() => setActivePlayer(id)}>{a.name}</button>
                <button className="btn ghost" type="button" onClick={() => removeFromRoster(id)} aria-label={`Remove ${a.name}`}>✕</button>
              </span>
            )
          })}
          <button className="btn ghost" type="button" onClick={() => { setRoster([]); setActiveId(null); setQuery('') }}>Clear session</button>
        </div>
      )}

      {showAddPlayer && (
        <AddPlayerModal
          onClose={() => setShowAddPlayer(false)}
          onSave={async (input) => {
            const a = await trackerApi.addAthlete(facilityId, input)
            await refreshAthletes()
            setShowAddPlayer(false)
            addToFloor(a.id)
          }}
        />
      )}

      {doneNotice && (
        <div className="panel" role="status" style={{ borderColor: 'var(--green)', color: 'var(--green)', fontWeight: 800 }}>
          {doneNotice}
        </div>
      )}

      {!programs.length && <p className="sub">No program available. Build one in Build Program (or save one) first.</p>}
      {programs.length > 0 && !activeAthlete && (
        <p className="sub">{isAthlete ? "Your login isn't linked to an athlete yet — ask your coach to re-send your invite." : 'Add an athlete above to start logging.'}</p>
      )}
      {programs.length > 0 && activeAthlete && !effectiveProgramId && (
        <p className="sub" role="status">
          {isAthlete ? "Your coach hasn't set your program yet." : `${activeAthlete.name} has no program yet. Choose one under Program, or set it in Attendance.`}
        </p>
      )}
      {program && activeAthlete && !date && <p className="sub">Pick a date.</p>}
      {program && activeAthlete && date && edits.key === editsKey && edits.error && (
        <div className="panel">
          <p className="error-text" role="alert">Couldn't load the program changes for this day ({edits.error}). Check the connection and try again.</p>
          <button className="btn" type="button" onClick={() => { setEdits({ key: '', rows: null, error: '' }); setEditsTry((n) => n + 1) }}>Retry</button>
        </div>
      )}
      {program && activeAthlete && date && edits.key === editsKey && edits.rows && (
        <FloorLogSession
          key={activeAthlete.id + '|' + date}
          facilityId={facilityId}
          athlete={activeAthlete}
          program={program}
          edits={edits.rows}
          customExercises={customExercises}
          onAddNewExercise={isAthlete ? null : handleAddNewExercise}
          date={date}
          active={active}
          coach={!isAthlete}
          onDone={() => handleSessionDone(activeAthlete)}
        />
      )}
    </div>
  )
}

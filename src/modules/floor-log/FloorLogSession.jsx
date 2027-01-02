import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as api from './floorLogApi'
import { programDays, resolveDaySession, isSectionIndex, isChangedRow, markChanged, arrange, countedReps } from './floorEngine'
import { Section } from './SectionList'
import { ExerciseCard } from './ExerciseCard'
import { BLOCKS, blockOf } from './blocks'
import { createSaver } from './saver'
import { DataSection } from './DataSection'
import { planAutoFill, priorWeekWeights } from './progression'
import { computeDayPSC } from './dayPsc'
import { wkValue } from '../build-program/engine/workload'
import { exDisplay } from '../build-program/engine/edits'

function groupLogs(rows) {
  const map = new Map()
  rows.forEach((r) => {
    if (!map.has(r.exercise_index)) {
      map.set(r.exercise_index, {
        exercise_index: r.exercise_index,
        exercise: r.exercise,
        target: r.target,
        prescribed: r.prescribed,
        purpose: r.purpose,
        program_key: r.program_key,
        sets: [],
      })
    }
    map.get(r.exercise_index).sets.push(r)
  })
  return [...map.values()].sort((a, b) => a.exercise_index - b.exercise_index)
}

// Which sections are open, per athlete and date — so a coach flipping
// between athletes finds each one as they left it. All start closed.
const openMemory = new Map()

// One save queue per session, kept while the app is open: a change that
// failed to save survives switching athletes and is retried.
const savers = new Map()
function saverFor(sessionId) {
  if (!savers.has(sessionId)) {
    savers.set(sessionId, createSaver((id, patch) => (id === 'session' ? api.updateSession(sessionId, patch) : api.updateSet(id, patch))))
  }
  return savers.get(sessionId)
}

const todayISO = () => {
  const t = new Date()
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}

// What a set holds, for checking the database against the screen.
const SET_FIELDS = ['weight', 'reps', 'each_side', 'tempo', 'time_sec', 'distance', 'distance_unit', 'value']
const sameValue = (a, b) => (a ?? null) === (b ?? null) || (a != null && b != null && Number(a) === Number(b))
const sameSet = (a, b) => !!a.logged_at === !!b.logged_at && SET_FIELDS.every((f) => sameValue(a[f], b[f]))

// coach=false: an athlete logging themselves — they fill in sets, pick the
// training day and exercises, but the PSC/ASC targets are the coach's
// (read-only here) and cancelling the whole session stays coach-only.
// customExercises: the facility's own (0016) — searchable, no coefficient.
// onAddNewExercise (coach only): adds a typed name to that list and picks it.
export function FloorLogSession({ facilityId, athlete, program, edits = null, customExercises = [], onAddNewExercise = null, date, onDone, active = true, coach = true }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sessionId, setSessionId] = useState(null)
  const [projected, setProjected] = useState('')
  const [ascOverride, setAscOverride] = useState(null)
  const [ctx, setCtx] = useState(null) // { offday, week, wd, code }
  const [slots, setSlots] = useState([])
  // Exercises the program has taken off this day. Fixed when the session
  // loads, so un-ticking a set can't make a card vanish under your finger.
  const [hidden, setHidden] = useState(() => new Set())
  const [finishing, setFinishing] = useState(false)
  const [asking, setAsking] = useState(false) // Done is asking about unticked sets
  const [queue, setQueue] = useState({ state: 'saved', error: '' })
  const [busy, setBusy] = useState(0) // adds, swaps and removes in progress
  const editedIds = useRef(new Set()) // sets changed on this screen
  const weightBefore = useRef(new Map()) // set id -> weight before it was typed over
  const [touched, setTouched] = useState(false) // a person has changed this day
  const openKey = athlete.id + '|' + date
  const [open, setOpen] = useState(() => openMemory.get(openKey) || {})

  function setSection(name, value) {
    setOpen((cur) => {
      const next = { ...cur, [name]: value ?? !cur[name] }
      openMemory.set(openKey, next)
      return next
    })
  }

  const loadSession = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      // The session's program day is the one the coach picked for this
      // athlete (sess.day_index), else whatever the program has on this date.
      const sess = await api.ensureSession(facilityId, athlete.id, date)
      const scheduled = resolveDaySession(program, date, sess.day_index, edits, athlete.id)
      const saver = saverFor(sess.id)
      saver.listen((state, message) => setQueue({ state, error: message }))
      await saver.flush()
      let rows = await api.fetchLogs(sess.id)

      // First open: a program day gets its program exercises; a day with
      // no programmed session gets 5 blank boxes to build the athlete's own.
      // A program day opened before warm-up and speed rows existed gets them.
      const programRows = [...scheduled.prescribed, ...scheduled.sections]
      // (A day someone emptied on purpose stays empty.)
      if (!rows.length && !sess.edited_at) {
        if (!scheduled.offday && programRows.length) {
          rows = await api.seedExercises(facilityId, sess.id, athlete.id, programRows)
        } else if (scheduled.offday) {
          rows = await api.seedBlankExercises(facilityId, sess.id, athlete.id)
        }
      } else if (rows.length && !scheduled.offday && !sess.edited_at && !rows.every((r) => r.prescribed == null)) {
        if (scheduled.sections.length && !rows.some((r) => isSectionIndex(r.exercise_index))) {
          rows = await api.addSectionRows(facilityId, sess.id, athlete.id, scheduled.sections, rows)
        }
        // Today on: past days stay as they were.
        if (date >= todayISO() && !rows.some((r) => r.logged_at || isChangedRow(r))) {
          rows = await api.topUpSets(facilityId, sess.id, athlete.id, programRows, rows)
        }
      }

      // An "own session" is one where every exercise was added by hand —
      // none came from the program (program rows always carry `prescribed`).
      // That's the default on a non-program day, and what "+" makes on any
      // day. It's treated like an off-day for the PSC: an average training
      // day's share of the week, not a program day's.
      const custom = rows.length > 0 && rows.every((r) => r.prescribed == null)
      const day = custom ? { ...scheduled, offday: true, custom: true } : { ...scheduled, custom: false }

      // Assessment auto-fill — runs on any load of a session that still
      // has no PSC (sess.projected is the "auto-fill has happened"
      // marker), not just the first. That's what lets a day that was
      // opened BEFORE the athlete's Assessment existed pick up its PSC
      // and weights the next time it's opened; once projected is set it
      // never runs again, so it can't fight the coach's edits. Even
      // while it runs, planAutoFill only writes blank weight boxes.
      // This whole block is an optional assist on top of a session that
      // already works without it (that's exactly how Floor Log shipped
      // before Assessment existed) — a failure here (Assessment not set
      // up for this athlete yet, a transient fetch error, whatever)
      // must never block the coach from logging the session itself, so
      // it's isolated in its own try/catch rather than the outer one.
      let projectedValue = sess.projected
      if (sess.projected == null && athlete.height_feet != null) {
        try {
          const { psc, assessment } = await computeDayPSC(facilityId, athlete, program, date, day)
          if (psc != null) {
            projectedValue = psc
            await api.updateSession(sess.id, { projected: psc })

            if (rows.length) {
              const week = day.week || 1

              // Real entered data always wins, whenever it exists — the
              // athlete's own most recent prior week's actual logged
              // weight for that exact exercise, assessed or not. Only
              // fetched when it could possibly apply (week > 1); every
              // exercise's first-ever appearance (week 1, or a movement
              // that's new to the program later on) has no prior data by
              // definition and falls to the calibration/light branches
              // below instead.
              const priorWeights = week > 1
                ? priorWeekWeights(await api.fetchAthleteExerciseHistory(facilityId, athlete.id), program, week)
                : {}

              const liftRows = rows.filter((r) => !isSectionIndex(r.exercise_index))
              const updates = planAutoFill({ rows: liftRows, assessedWeights: assessment.weights, priorWeights })

              if (updates.length) {
                await Promise.all(updates.map((u) => api.updateSet(u.id, { weight: u.weight })))
                rows = await api.fetchLogs(sess.id)
              }
            }
          }
        } catch (assessErr) {
          console.error('Assessment auto-fill skipped:', assessErr)
        }
      }

      setSessionId(sess.id)
      setProjected(projectedValue ?? '')
      setAscOverride(sess.asc_override)
      setCtx(day)
      // Anything still waiting to save shows over what the database has.
      const loaded = groupLogs(rows.map((r) => ({ ...r, ...saver.pendingFor(r.id) })))
      setSlots(loaded)
      setHidden(arrange(loaded, day.plan).hidden)
      setTouched(!!sess.edited_at)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [facilityId, athlete.id, athlete.height_feet, program, edits, date])

  useEffect(() => { loadSession() }, [loadSession])

  // Floor Log stays mounted while other tabs are up, so a PSC/ASC changed
  // meanwhile (a re-test in Assessment updates this week's days) would sit
  // stale on screen — and Done would write the stale PSC back. Re-read
  // just those two when the tab comes back; sets stay as they are.
  const wasActive = useRef(active)
  useEffect(() => {
    const cameBack = active && !wasActive.current
    wasActive.current = active
    if (!cameBack || !sessionId) return
    let live = true
    api.ensureSession(facilityId, athlete.id, date)
      .then((sess) => {
        if (!live) return
        setProjected(sess.projected ?? '')
        setAscOverride(sess.asc_override)
      })
      .catch((err) => live && setError(err.message))
    return () => { live = false }
  }, [active, sessionId, facilityId, athlete.id, date])

  // Only lifts count toward ASC.
  const total = useMemo(() => {
    let t = 0
    slots.forEach((s) => {
      if (isSectionIndex(s.exercise_index)) return
      s.sets.forEach((set) => { if (set.value != null) t += Number(set.value) })
    })
    return Math.round(t * 100) / 100
  }, [slots])
  const ascDisp = ascOverride != null ? Number(ascOverride) : total
  const projectedNum = projected === '' || projected == null ? null : Number(projected)
  const over = projectedNum != null && !isNaN(projectedNum) && ascDisp > projectedNum

  // Shown in the program's order (read from the program each time, never
  // stored here), without the ones it has taken off.
  const visible = useMemo(() => arrange(slots, ctx?.plan || []).slots.filter((s) => !hidden.has(s.exercise_index)), [slots, ctx, hidden])
  const slotsIn = (block) => visible.filter((s) => blockOf(s.exercise_index) === block)
  // Suggestions from the program, shown under the finisher exercises.
  const ideas = ctx && !ctx.custom && !ctx.offday ? ctx.finisher || [] : []
  // Numbered in order, skipping any the day doesn't have. Data is always 1.
  const shown = BLOCKS.filter((b) => slotsIn(b).length || (b.key === 'finisher' && ideas.length))
  const missing = BLOCKS.filter((b) => !shown.includes(b))
  const countOf = (n) => `${n} exercise${n === 1 ? '' : 's'}`
  const anyLogged = (slot) => slot.sets.filter((set) => set.logged_at).length
  // Anything entered that replacing this session's exercises would clear.
  const hasEntries = touched || slots.some((s) => isChangedRow(s) || anyLogged(s))
  const unticked = visible.filter((s) => s.exercise).flatMap((slot) => slot.sets.filter((set) => !set.logged_at).map((set) => ({ slot, set })))
  const status = busy ? 'saving' : queue.state

  // Every set change goes through here: on screen at once, then saved.
  function patchSet(setId, patch) {
    editedIds.current.add(setId)
    setSlots((cur) => cur.map((s) => ({ ...s, sets: s.sets.map((set) => (set.id === setId ? { ...set, ...patch } : set)) })))
    saverFor(sessionId).push(setId, patch)
  }

  // A lift's score, only for a logged set. Other blocks never write one.
  function valueOf(slot, set, name = slot.exercise) {
    if (isSectionIndex(slot.exercise_index) || !name || !set.logged_at) return null
    return wkValue(name, athlete.height_feet, athlete.height_inches, set.set_index + 1, set.weight, countedReps(set), set.tempo)
  }

  const logPatch = (slot, set) => {
    const logged = { ...set, logged_at: api.now() }
    return { logged_at: logged.logged_at, value: valueOf(slot, logged) }
  }

  // Marks the day as theirs, so a later program change can't replace it.
  function protectDay() {
    if (touched) return
    saverFor(sessionId).push('session', { edited_at: api.now() })
    setTouched(true)
  }

  // Typing only saves. A set counts once it's ticked (or "Yes" at Done).
  function handleField(slot, set, field, raw) {
    const value = field === 'tempo' || field === 'distance_unit' ? (raw.trim() || null) : (raw === '' ? null : +raw)
    if (field === 'weight' && !weightBefore.current.has(set.id)) weightBefore.current.set(set.id, set.weight ?? null)
    patchSet(set.id, {
      [field]: value,
      ...(field === 'distance' ? { distance_unit: set.distance_unit || 'yd' } : {}),
      value: valueOf(slot, { ...set, [field]: value }),
    })
    protectDay()
  }

  // "Each side" is for the whole exercise: every set's reps are per side.
  function handleToggleEach(slot) {
    const each_side = !slot.sets.every((s) => s.each_side)
    slot.sets.forEach((set) => patchSet(set.id, { each_side, value: valueOf(slot, { ...set, each_side }) }))
    protectDay()
  }

  // Taking a tick off keeps the numbers.
  function unlog(sets) {
    sets.forEach((set) => patchSet(set.id, { logged_at: null, value: null }))
    protectDay()
  }

  function handleToggleSet(slot, set) {
    if (set.logged_at) return unlog([set])
    patchSet(set.id, logPatch(slot, set))
    if (set.weight == null) return
    // The weight carries down to the sets still waiting: empty boxes, and
    // ones still showing the number this set had before it was changed.
    const before = weightBefore.current.get(set.id)
    slot.sets.slice(slot.sets.indexOf(set) + 1).forEach((next) => {
      if (next.logged_at || next.weight === set.weight) return
      if (next.weight == null || (before != null && Number(next.weight) === Number(before))) patchSet(next.id, { weight: set.weight })
    })
  }

  function handleToggleAll(slot) {
    const open = slot.sets.filter((set) => !set.logged_at)
    if (!open.length) return unlog(slot.sets)
    open.forEach((set) => patchSet(set.id, logPatch(slot, set)))
  }

  // Adds, swaps and removes: finish any typing first, then re-read the rows.
  async function change(work) {
    setError('')
    setBusy((n) => n + 1)
    try {
      const saver = saverFor(sessionId)
      if (!(await saver.flush())) throw new Error('Your last change has not saved yet — check your connection, then try again.')
      await work()
      const rows = await api.fetchLogs(sessionId)
      setSlots(groupLogs(rows.map((r) => ({ ...r, ...saver.pendingFor(r.id) }))))
      setTouched(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy((n) => n - 1)
    }
  }

  // `isNew`: a coach's new name, which goes on the facility's list first.
  function handlePick(slot, typed, isNew = false) {
    if (typed.toLowerCase() === String(slot.exercise).toLowerCase()) return
    const logged = anyLogged(slot)
    if (logged && !window.confirm(`Change to ${exDisplay(typed)}? The ${logged} logged set${logged === 1 ? '' : 's'} will be kept under the new name.`)) return
    return change(async () => {
      const name = isNew ? await onAddNewExercise(typed) : typed
      await api.setSlotExercise(sessionId, slot.exercise_index, { exercise: name, ...(slot.prescribed ? { purpose: markChanged(slot.purpose) } : {}) })
      if (isSectionIndex(slot.exercise_index)) return
      // Logged sets are re-scored for the new name. Read fresh, so nothing
      // ticked a moment ago is missed.
      const sets = (await api.fetchLogs(sessionId)).filter((r) => r.exercise_index === slot.exercise_index)
      await Promise.all(sets.map((set) => api.updateSet(set.id, { value: valueOf(slot, set, name) })))
    })
  }

  function handleRemove(slot) {
    const logged = anyLogged(slot)
    if (logged && !window.confirm(`Remove ${exDisplay(slot.exercise) || 'this exercise'}? Its ${logged} logged set${logged === 1 ? '' : 's'} will be deleted.`)) return
    return change(() => api.removeExerciseSlot(sessionId, slot.exercise_index))
  }

  function handleAddSet(slot) {
    const last = slot.sets[slot.sets.length - 1]
    return change(() => api.addSet(facilityId, sessionId, athlete.id, slot, last.set_index + 1, last))
  }

  function handleRemoveSet(slot) {
    const last = slot.sets[slot.sets.length - 1]
    if (last.logged_at && !window.confirm(`Remove set ${slot.sets.length}? It has been logged.`)) return
    return change(() => api.removeSet(sessionId, last.id))
  }

  function handleAddExercise(block) {
    // Hidden ones still hold their numbers.
    const mine = slots.filter((s) => blockOf(s.exercise_index) === block)
    const index = mine.length ? Math.max(...mine.map((s) => s.exercise_index)) + 1 : block.base
    setSection(block.key, true)
    setSection('x' + index, true)
    return change(() => api.addExerciseSlot(facilityId, sessionId, athlete.id, index))
  }

  function handleAscClick() {
    const cur = ascOverride != null ? ascOverride : total
    const v = window.prompt('Override ASC (leave blank to use computed):', cur)
    if (v === null) return
    const next = v.trim() === '' ? null : (isNaN(+v) ? ascOverride : +v)
    setAscOverride(next)
    setTouched(true)
    saverFor(sessionId).push('session', { asc_override: next, edited_at: api.now() })
  }

  // ↻: re-calculate this day's PSC from the athlete's current Assessment
  // (e.g. after a re-test, or a day opened under older PSC math). Only the
  // PSC changes — logged sets, weights and the ASC are left alone.
  const [recalcing, setRecalcing] = useState(false)
  const [recalcNote, setRecalcNote] = useState('')
  async function handleRecalcPSC() {
    if (!sessionId || !ctx) return
    setRecalcing(true)
    setRecalcNote('')
    try {
      const { psc } = await computeDayPSC(facilityId, athlete, program, date, ctx)
      if (psc == null) { setRecalcNote('No assessment yet'); return }
      const before = projected === '' || projected == null ? null : Number(projected)
      setProjected(psc)
      await api.updateSession(sessionId, { projected: psc })
      setRecalcNote(before === psc ? 'Already current' : `Updated${before != null ? ` from ${before}` : ''}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setRecalcing(false)
      setTimeout(() => setRecalcNote(''), 4000)
    }
  }

  function handleProjectedChange(raw) {
    setProjected(raw)
    setTouched(true)
    saverFor(sessionId).push('session', { projected: raw === '' ? null : +raw, edited_at: api.now() })
  }

  // Done: make sure what's on screen is what's saved, then hand off so the
  // athlete is cleared from view. Sets nobody ticked are asked about first.
  // Every change already saves as it's typed; this sends anything still
  // waiting, reads the whole session back, and only reports done if every
  // block in the database matches the screen.
  function handleDone() {
    if (unticked.length) return setAsking(true)
    finish([])
  }

  async function finish(toLog) {
    setAsking(false)
    setFinishing(true)
    setError('')
    try {
      const saver = saverFor(sessionId)
      const logged = new Map(toLog.map(({ slot, set }) => [set.id, logPatch(slot, set)]))
      logged.forEach((patch, id) => patchSet(id, patch))
      // Done also marks the day as theirs, so a later program change
      // can't replace it.
      saver.push('session', { projected: projected === '' || projected == null ? null : +projected, edited_at: api.now() })
      if (!(await saver.flush())) throw new Error('Some changes did not save — check your connection and tap Done again.')
      const saved = await api.fetchLogs(sessionId)
      const byId = new Map(saved.map((r) => [r.id, r]))
      const screen = slots.flatMap((s) => s.sets).map((set) => ({ ...set, ...logged.get(set.id) }))
      const wrong = screen.filter((set) => !byId.has(set.id) || !sameSet(byId.get(set.id), set))
      if (wrong.length || saved.length !== screen.length) {
        // Send this screen's own changes again; show anything changed elsewhere.
        const mine = new Map(wrong.filter((set) => editedIds.current.has(set.id) && byId.has(set.id)).map((set) => [set.id, set]))
        mine.forEach((set, id) => saver.push(id, { ...Object.fromEntries(SET_FIELDS.map((f) => [f, set[f] ?? null])), logged_at: set.logged_at ?? null }))
        setSlots(groupLogs(saved.map((r) => mine.get(r.id) || r)))
        throw new Error('The saved session did not match the screen — check the numbers and tap Done again.')
      }
      setTouched(true)
      onDone?.()
    } catch (err) {
      setError(err.message)
      setFinishing(false)
    }
  }

  // Before the session's rows are replaced: let writes in progress finish and
  // drop anything still waiting for rows that are about to go.
  async function dropQueue() {
    await saverFor(sessionId).flush()
    saverFor(sessionId).clear()
  }

  // Put this athlete on a different program day for this session. The
  // day's exercises are re-seeded and its PSC/weights re-filled; if sets
  // have already been logged (Next Set pressed), ask first, since those
  // are cleared along with the old day's exercises.
  async function handleChooseDay(index) {
    if (!ctx.custom && index === ctx.dayIndex) return
    if (hasEntries && !window.confirm(`Switch ${athlete.name} to Day ${index + 1}? This replaces this session's exercises and clears what's been logged or changed in it.`)) return
    try {
      await dropQueue()
      await api.switchSessionDay(sessionId, index)
      await loadSession()
    } catch (err) {
      setError(err.message)
    }
  }

  // "+": the athlete's own session — swaps this session's exercises for 5
  // blank boxes the coach fills in. Asks first if sets were already logged.
  async function handleOwnSession() {
    if (ctx.custom) return
    if (hasEntries && !window.confirm(`Start ${athlete.name}'s own session? This replaces this session's exercises with ${api.BLANK_EXERCISE_COUNT} blank ones and clears what's been logged or changed in it.`)) return
    try {
      await dropQueue()
      await api.startOwnSession(facilityId, sessionId, athlete.id)
      await loadSession()
      setSection('lift', true)
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleCancel() {
    if (!window.confirm(`Cancel this session? Clears logged sets for ${athlete.name} on ${date} and reloads the program.`)) return
    try {
      await dropQueue()
      await api.deleteSession(sessionId)
      await loadSession()
    } catch (err) {
      setError(err.message)
    }
  }

  // Leaving the page with something unsaved asks first.
  useEffect(() => {
    if (status === 'saved') return
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [status])

  const saveStatus = (
    <span className={`fl-save fl-save-${status}`} role="status">
      {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : 'Not saved'}
      {status === 'error' && <button className="btn ghost" type="button" onClick={() => saverFor(sessionId).flush()}>Retry</button>}
    </span>
  )

  if (loading) return <p className="sub">Loading session…</p>
  if (!ctx) return <p className="error-text" role="alert">{error || 'Could not load this session.'}</p>

  return (
    <div>
      {error && <p className="error-text" role="alert">{error}</p>}

      {/* ASC/PSC and the Training day picker share one row (wrapping to two
          on a narrow screen), each in its own box. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 8px', alignItems: 'stretch' }}>
        <div className="panel" style={{ flex: '0 0 auto', display: 'flex', gap: 24, alignItems: 'flex-start' }}>
          <div>
            <p className="eyebrow" style={{ marginBottom: 2 }}>ASC</p>
            <b
              title={coach ? 'Athlete Strength Capacity — tap to override' : 'Your workload so far today'}
              onClick={coach ? handleAscClick : undefined}
              style={{ cursor: coach ? 'pointer' : 'default', fontSize: 20, color: over ? 'var(--gold)' : 'var(--white)' }}
            >
              {ascDisp.toFixed(2)}
            </b>
            <div>{saveStatus}</div>
          </div>
          {!coach ? (
            <div>
              <p className="eyebrow" style={{ marginBottom: 2 }}>PSC</p>
              <b title="Today's target workload, set from your assessment" style={{ fontSize: 20 }}>
                {projected === '' || projected == null ? '—' : Number(projected).toFixed(2)}
              </b>
            </div>
          ) : (
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="lab" htmlFor="floor-psc">PSC</label>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                id="floor-psc"
                type="number"
                step="any"
                placeholder="—"
                value={projected}
                onChange={(e) => handleProjectedChange(e.target.value)}
                style={{ width: 120, ...(over ? { borderColor: 'var(--gold)' } : {}) }}
              />
              <button
                className="btn ghost"
                type="button"
                onClick={handleRecalcPSC}
                disabled={recalcing || athlete.height_feet == null}
                title="Re-calculate this day's PSC from the current Assessment (logged sets aren't touched)"
                aria-label="Re-calculate PSC from the Assessment"
                style={{ padding: '6px 10px', fontSize: 16, lineHeight: 1 }}
              >
                {recalcing ? '…' : '↻'}
              </button>
            </div>
            {recalcNote && <small className="sub" role="status">{recalcNote}</small>}
          </div>
          )}
        </div>

        {programDays(program).length > 0 && ctx.week != null && (
          <div className="panel td-panel" style={{ flex: '1 1 380px', minWidth: 0 }}>
            {/* All the program's days + "+" on one row; scrolls sideways
                only if a long program can't fit. */}
            <div className="td-row">
            <span className="lab td-label">Training day</span>
            {programDays(program).map((d) => (
              <button
                key={d.index}
                className="btn"
                type="button"
                aria-pressed={!ctx.custom && !ctx.offday && ctx.dayIndex === d.index}
                title={`${d.weekday} in the program · Session ${d.code}${d.index === ctx.defaultDayIndex ? ' · scheduled for this date' : ''}`}
                onClick={() => handleChooseDay(d.index)}
              >
                <span>Day {d.index + 1}</span><span className="td-sep"> · </span><span className="td-wd">{d.weekday}</span>
              </button>
            ))}
            <button
              className="btn"
              type="button"
              aria-pressed={!!ctx.custom}
              aria-label="Own session"
              title={`Own session — ${api.BLANK_EXERCISE_COUNT} blank exercises to fill in`}
              style={{ fontWeight: 800 }}
              onClick={handleOwnSession}
            >
              +
            </button>
            </div>
            {!ctx.custom && !ctx.offday && ctx.defaultDayIndex !== ctx.dayIndex && (
              <span className="sub" style={{ display: 'block', margin: '6px 0 0', fontSize: 13 }}>
                {ctx.defaultDayIndex == null ? `Not a program day on ${date} — doing Day ${ctx.dayIndex + 1}` : `Scheduled: Day ${ctx.defaultDayIndex + 1} — doing Day ${ctx.dayIndex + 1}`}
              </span>
            )}
          </div>
        )}
      </div>

      {ctx.custom && <p className="sub">Own session — open <b>Lift</b> and search a movement in each box (add more with <b>+ Add exercise</b>). Pick a training day above to load the program instead.</p>}
      {ctx.offday && !ctx.custom && <p className="sub">Not a program training day — pick a training day above to load its exercises, or add your own below.</p>}
      {athlete.height_feet == null && (
        <p className="sub">
          {coach
            ? `Set ${athlete.name}'s height in the Roster (Tracker) — the Strength Capacity math needs it to compute workload.`
            : 'Your height isn\'t set yet — ask your coach to add it so your workload can be calculated.'}
        </p>
      )}

      <DataSection number={1} facilityId={facilityId} athlete={athlete} date={date} coach={coach} active={active} />

      {shown.map((block, i) => {
        const mine = slotsIn(block)
        return (
          <Section key={block.key} number={i + 2} title={block.title} note={mine.length ? countOf(mine.length) : undefined} open={!!open[block.key]} onToggle={() => setSection(block.key)}>
            {mine.map((slot) => (
              <ExerciseCard
                key={slot.exercise_index}
                slot={slot}
                block={block}
                custom={customExercises}
                open={!!open['x' + slot.exercise_index]}
                onToggleOpen={() => setSection('x' + slot.exercise_index)}
                onPick={(name) => handlePick(slot, name)}
                onAddNew={onAddNewExercise ? (name) => handlePick(slot, name, true) : null}
                onRemove={() => handleRemove(slot)}
                onAddSet={() => handleAddSet(slot)}
                onToggleEach={() => handleToggleEach(slot)}
                onRemoveSet={() => handleRemoveSet(slot)}
                onField={(set, field, raw) => handleField(slot, set, field, raw)}
                onToggleSet={(set) => handleToggleSet(slot, set)}
                onToggleAll={() => handleToggleAll(slot)}
              />
            ))}
            {block.key === 'finisher' && ideas.length > 0 && <p className="sub">Ideas: {ideas.join(' · ')}</p>}
            <button className="btn ghost fl-add" type="button" onClick={() => handleAddExercise(block)}>+ Add exercise</button>
          </Section>
        )
      })}

      {missing.length > 0 && (
        <div className="fl-blocks">
          {missing.map((block) => (
            <button key={block.key} className="btn ghost" type="button" onClick={() => handleAddExercise(block)}>+ {block.title}</button>
          ))}
        </div>
      )}

      {asking && (
        <div className="panel pe-unsaved" role="alertdialog" aria-label="Sets not ticked">
          <b>{unticked.length} set{unticked.length === 1 ? '' : 's'} not ticked. Did {coach ? athlete.name : 'you'} do {unticked.length === 1 ? 'it' : 'them'}?</b>
          <button className="btn primary" type="button" onClick={() => finish(unticked)}>Yes, count {unticked.length === 1 ? 'it' : 'them'}</button>
          <button className="btn" type="button" onClick={() => finish([])}>No, leave out</button>
          <button className="btn ghost" type="button" onClick={() => setAsking(false)}>Go back</button>
        </div>
      )}
      <div className="fl-actions">
        <button className="btn primary" type="button" onClick={handleDone} disabled={finishing || asking}>{finishing ? 'Saving…' : 'Done'}</button>
        {coach && <button className="btn ghost" type="button" onClick={handleCancel}>Cancel</button>}
        {saveStatus}
      </div>
    </div>
  )
}

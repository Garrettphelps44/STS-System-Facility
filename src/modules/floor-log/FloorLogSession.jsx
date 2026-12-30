import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as api from './floorLogApi'
import * as assessmentApi from '../assessment/assessmentApi'
import { programDays, resolveDaySession, isSectionIndex, isChangedRow, markChanged, SECTION_BASE } from './floorEngine'
import { Section, SectionRows } from './SectionList'
import { DataSection } from './DataSection'
import { planAutoFill, priorWeekWeights } from './progression'
import { computeDayPSC } from './dayPsc'
import { EXDB, EXNAMES, wkValue } from '../build-program/engine/workload'
import { mergeExerciseNames } from '../build-program/exercisesApi'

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
  const [search, setSearch] = useState(null) // { exerciseIndex, query } — one open dropdown at a time
  const [finishing, setFinishing] = useState(false)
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
      } else if (
        rows.length && !scheduled.offday && scheduled.sections.length
        && !rows.some((r) => isSectionIndex(r.exercise_index))
        && !rows.every((r) => r.prescribed == null)
      ) {
        rows = await api.addSectionRows(facilityId, sess.id, athlete.id, scheduled.sections, rows)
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
              const ft = athlete.height_feet
              const inch = athlete.height_inches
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
              const updates = planAutoFill({ rows: liftRows, assessedWeights: assessment.weights, priorWeights, ft, inch })

              if (updates.length) {
                await Promise.all(updates.map((u) => api.updateSet(u.id, { weight: u.weight, value: u.value })))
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
      setSlots(groupLogs(rows))
      setTouched(!!sess.edited_at)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [facilityId, athlete.id, athlete.height_feet, athlete.height_inches, program, edits, date])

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

  const total = useMemo(() => {
    let t = 0
    slots.forEach((s) => s.sets.forEach((set) => { if (set.value != null) t += Number(set.value) }))
    return Math.round(t * 100) / 100
  }, [slots])
  const ascDisp = ascOverride != null ? Number(ascOverride) : total
  const projectedNum = projected === '' || projected == null ? null : Number(projected)
  const over = projectedNum != null && !isNaN(projectedNum) && ascDisp > projectedNum

  // Lift exercises get set boxes; warm-up and speed rows are one line each.
  const liftSlots = slots.filter((s) => !isSectionIndex(s.exercise_index))
  const sectionRows = slots
    .filter((s) => isSectionIndex(s.exercise_index))
    .map((s) => ({ ...s, id: s.sets[0].id }))
  const warmupRows = sectionRows.filter((r) => r.exercise_index < SECTION_BASE.cond)
  const speedRows = sectionRows.filter((r) => r.exercise_index >= SECTION_BASE.cond && r.exercise_index < SECTION_BASE.finisher)
  const finisherRows = sectionRows.filter((r) => r.exercise_index >= SECTION_BASE.finisher)
  // Suggestions from the program, shown under the finisher exercises.
  const ideas = ctx && !ctx.custom && !ctx.offday ? ctx.finisher || [] : []
  const hasFinisher = finisherRows.length > 0 || ideas.length > 0
  // Numbered in order, skipping any the day doesn't have. Data is always 1.
  const order = [warmupRows.length && 'warmup', liftSlots.length && 'lift', speedRows.length && 'speed', hasFinisher && 'finisher'].filter(Boolean)
  const numberOf = (name) => order.indexOf(name) + 2
  const countOf = (n) => `${n} exercise${n === 1 ? '' : 's'}`
  // Anything entered that replacing this session's exercises would clear.
  const hasEntries = touched || sectionRows.some(isChangedRow) || slots.some((s) => s.sets.length > 1 || s.sets.some((set) => set.logged_at))

  async function handleChangeRow(row, next) {
    await api.updateSectionRow(row.id, { ...next, purpose: markChanged(row.purpose) })
    await refresh()
  }

  async function refresh() {
    const rows = await api.fetchLogs(sessionId)
    setSlots(groupLogs(rows))
  }

  function patchLocalSet(setId, patch) {
    setSlots((cur) => cur.map((s) => ({ ...s, sets: s.sets.map((set) => (set.id === setId ? { ...set, ...patch } : set)) })))
  }

  function handleFieldEdit(setRow, field, raw) {
    const value = field === 'tempo' ? (raw.trim() || null) : (raw === '' ? null : +raw)
    const patch = { [field]: value, logged_at: api.now() }
    patchLocalSet(setRow.id, patch)
    api.updateSet(setRow.id, patch).catch((err) => setError(err.message))
  }

  async function handleNextSet(slot, setRow) {
    // The search only opens on an empty box. An exercise with no workload
    // value logs like any other — its value just stays empty.
    if (!slot.exercise) {
      setSearch({ exerciseIndex: slot.exercise_index, query: '' })
      return
    }
    const value = wkValue(slot.exercise, athlete.height_feet, athlete.height_inches, setRow.set_index + 1, setRow.weight, setRow.reps, setRow.tempo)
    try {
      await api.updateSet(setRow.id, { value, logged_at: api.now() })
      const isLast = setRow.set_index === slot.sets[slot.sets.length - 1].set_index
      if (isLast) {
        await api.addSet(facilityId, sessionId, athlete.id, slot, setRow.set_index + 1, {
          weight: setRow.weight, reps: setRow.reps, tempo: setRow.tempo,
        })
      }
      await refresh()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handlePickExercise(slot, name) {
    setSearch(null)
    try {
      await api.setSlotExercise(sessionId, slot.exercise_index, name)
      setTouched(true)
      await refresh()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleAddNew(slot, name) {
    setSearch(null)
    try {
      const saved = await onAddNewExercise(name)
      await handlePickExercise(slot, saved)
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleRemoveExercise(slot) {
    try {
      await api.removeExerciseSlot(sessionId, slot.exercise_index)
      setTouched(true)
      await refresh()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleAddExercise() {
    const nextIndex = liftSlots.length ? Math.max(...liftSlots.map((s) => s.exercise_index)) + 1 : 0
    try {
      await api.addExerciseSlot(facilityId, sessionId, athlete.id, nextIndex)
      setTouched(true)
      await refresh()
      setSection('lift', true)
    } catch (err) {
      setError(err.message)
    }
  }

  function handleAscClick() {
    const cur = ascOverride != null ? ascOverride : total
    const v = window.prompt('Override ASC (leave blank to use computed):', cur)
    if (v === null) return
    const next = v.trim() === '' ? null : (isNaN(+v) ? ascOverride : +v)
    setAscOverride(next)
    setTouched(true)
    api.updateSession(sessionId, { asc_override: next, edited_at: api.now() }).catch((err) => setError(err.message))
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
    api.updateSession(sessionId, { projected: raw === '' ? null : +raw, edited_at: api.now() }).catch((err) => setError(err.message))
  }

  // Done: make sure what's on screen is what's saved, then hand off so the
  // athlete is cleared from view. Every keystroke already saves, but those
  // writes aren't awaited — so this re-writes every set's weight/reps/tempo
  // (and the PSC), reads the session back, and only reports done if the
  // database matches the screen exactly. Any mismatch or error keeps the
  // athlete on screen with the error shown, so nothing is lost silently.
  async function handleDone() {
    setFinishing(true)
    setError('')
    try {
      const sets = liftSlots.flatMap((s) => s.sets)
      await Promise.all([
        ...sets.map((set) => api.updateSet(set.id, { weight: set.weight ?? null, reps: set.reps ?? null, tempo: set.tempo ?? null })),
        // Done also marks the day as theirs, so a later program change
        // can't replace it.
        api.updateSession(sessionId, { projected: projected === '' || projected == null ? null : +projected, edited_at: api.now() }),
      ])
      const saved = await api.fetchLogs(sessionId)
      const byId = new Map(saved.map((r) => [r.id, r]))
      const same = (a, b) => (a ?? null) === (b ?? null) || Number(a) === Number(b)
      const mismatch = sets.find((set) => {
        const r = byId.get(set.id)
        return !r || !same(r.weight, set.weight) || !same(r.reps, set.reps) || (r.tempo ?? null) !== (set.tempo ?? null)
      })
      if (mismatch) throw new Error('Some sets did not save — check your connection and tap Done again.')
      setTouched(true)
      onDone?.()
    } catch (err) {
      setError(err.message)
      setFinishing(false)
    }
  }

  // Put this athlete on a different program day for this session. The
  // day's exercises are re-seeded and its PSC/weights re-filled; if sets
  // have already been logged (Next Set pressed), ask first, since those
  // are cleared along with the old day's exercises.
  async function handleChooseDay(index) {
    if (!ctx.custom && index === ctx.dayIndex) return
    if (hasEntries && !window.confirm(`Switch ${athlete.name} to Day ${index + 1}? This replaces this session's exercises and clears what's been logged or changed in it.`)) return
    try {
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
      await api.deleteSession(sessionId)
      await loadSession()
    } catch (err) {
      setError(err.message)
    }
  }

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

      {ctx.custom && <p className="sub">Own session — open <b>Lift</b> and search a movement in each box (add more with <b>+ Next Exercise</b>). Pick a training day above to load the program instead.</p>}
      {ctx.offday && !ctx.custom && <p className="sub">Not a program training day — pick a training day above to load its exercises, or add movements with <b>+ Next Exercise</b>.</p>}
      {athlete.height_feet == null && (
        <p className="sub">
          {coach
            ? `Set ${athlete.name}'s height in the Roster (Tracker) — the Strength Capacity math needs it to compute workload.`
            : 'Your height isn\'t set yet — ask your coach to add it so your workload can be calculated.'}
        </p>
      )}

      <DataSection number={1} facilityId={facilityId} athlete={athlete} date={date} coach={coach} active={active} />

      {warmupRows.length > 0 && (
        <Section number={numberOf('warmup')} title="Warm-Up" note={countOf(warmupRows.length)} open={!!open.warmup} onToggle={() => setSection('warmup')}>
          <SectionRows draftKey={openKey} rows={warmupRows} custom={customExercises} onAddNew={onAddNewExercise} onSave={handleChangeRow} />
        </Section>
      )}

      {liftSlots.length > 0 && (
        <Section number={numberOf('lift')} title="Lift" note={countOf(liftSlots.length)} open={!!open.lift} onToggle={() => setSection('lift')} bare>
        {liftSlots.map((slot) => {
          const hasCoeff = slot.exercise && EXDB[slot.exercise] != null
          const isCustom = slot.exercise && !hasCoeff && customExercises.some((n) => n.toLowerCase() === slot.exercise.toLowerCase())
          const disp = slot.exercise ? slot.exercise.charAt(0).toUpperCase() + slot.exercise.slice(1) : ''
          const searching = search && search.exerciseIndex === slot.exercise_index
          const q = searching ? search.query.trim() : ''
          const allNames = customExercises.length ? mergeExerciseNames(EXNAMES, customExercises) : EXNAMES
          const options = searching ? allNames.filter((n) => n.toLowerCase().includes(q.toLowerCase())).slice(0, 250) : []
          const canAddNew = searching && onAddNewExercise && q && !allNames.some((n) => n.toLowerCase() === q.toLowerCase())
          let sub = 0
          slot.sets.forEach((s) => { if (s.value != null) sub += Number(s.value) })

          return (
            <div key={slot.exercise_index} className="panel">
              <div style={{ position: 'relative', display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  style={{ flex: 1 }}
                  placeholder="Search exercise..."
                  autoComplete="off"
                  value={searching ? search.query : disp}
                  onFocus={() => setSearch({ exerciseIndex: slot.exercise_index, query: '' })}
                  onChange={(e) => setSearch({ exerciseIndex: slot.exercise_index, query: e.target.value })}
                  onBlur={() => setTimeout(() => setSearch((s) => (s && s.exerciseIndex === slot.exercise_index ? null : s)), 200)}
                />
                {searching && (
                  <div className="panel" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10, padding: 8, maxHeight: 220, overflowY: 'auto' }}>
                    {options.map((n) => (
                      <div key={n} onMouseDown={(e) => { e.preventDefault(); handlePickExercise(slot, n) }} style={{ padding: '8px 6px', cursor: 'pointer' }}>
                        {n.charAt(0).toUpperCase() + n.slice(1)}
                      </div>
                    ))}
                    {canAddNew && (
                      <div className="pe-option pe-add-new" onMouseDown={(e) => { e.preventDefault(); handleAddNew(slot, q) }}>
                        + Add “{q}” as a new exercise
                      </div>
                    )}
                  </div>
                )}
                <button className="btn ghost" type="button" onClick={() => handleRemoveExercise(slot)} title="Remove exercise" aria-label="Remove exercise">✕</button>
              </div>
              <p className="sub" style={{ margin: '4px 0' }}>
                {slot.prescribed ? <>target: <b style={{ color: 'var(--white)' }}>{slot.target || ''}</b> · {slot.prescribed}</> : 'added exercise'}
                {slot.exercise && !hasCoeff && <span className="sub"> · {isCustom ? 'your exercise — ' : ''}no workload value yet</span>}
              </p>

              <div style={{ overflowX: 'auto' }}>
                <table className="set-table">
                  <colgroup>
                    <col className="c-set" /><col /><col /><col /><col className="c-val" /><col className="c-next" />
                  </colgroup>
                  <thead>
                    <tr><th>#</th><th>Weight</th><th>Reps</th><th>Tempo</th><th>Value</th><th></th></tr>
                  </thead>
                  <tbody>
                    {slot.sets.map((s) => (
                      <tr key={s.id}>
                        <td>{s.set_index + 1}</td>
                        <td><input type="number" step="any" inputMode="decimal" placeholder="lbs" value={s.weight ?? ''} onChange={(e) => handleFieldEdit(s, 'weight', e.target.value)} /></td>
                        <td><input type="number" step="any" inputMode="numeric" placeholder="reps" value={s.reps ?? ''} onChange={(e) => handleFieldEdit(s, 'reps', e.target.value)} /></td>
                        <td><input type="text" inputMode="numeric" placeholder="tempo" value={s.tempo ?? ''} onChange={(e) => handleFieldEdit(s, 'tempo', e.target.value)} /></td>
                        <td>{s.value != null ? Number(s.value).toFixed(2) : '—'}</td>
                        <td><button className="btn" type="button" onClick={() => handleNextSet(slot, s)} aria-label="Next set">Next<span className="next-word"> Set</span></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="sub" style={{ margin: '4px 0 0' }}>exercise workload: <b style={{ color: 'var(--white)' }}>{(Math.round(sub * 100) / 100).toFixed(2)}</b></p>
            </div>
          )
        })}

          <button className="btn ghost" type="button" onClick={handleAddExercise} style={{ marginBottom: 16 }}>+ Next Exercise</button>
        </Section>
      )}

      {speedRows.length > 0 && (
        <Section number={numberOf('speed')} title="Speed/Agility" note={countOf(speedRows.length)} open={!!open.speed} onToggle={() => setSection('speed')}>
          <SectionRows draftKey={openKey} rows={speedRows} custom={customExercises} onAddNew={onAddNewExercise} onSave={handleChangeRow} />
        </Section>
      )}

      {hasFinisher && (
        <Section number={numberOf('finisher')} title="Finisher" note={finisherRows.length ? countOf(finisherRows.length) : undefined} open={!!open.finisher} onToggle={() => setSection('finisher')}>
          {finisherRows.length > 0 && <SectionRows draftKey={openKey} rows={finisherRows} custom={customExercises} onAddNew={onAddNewExercise} onSave={handleChangeRow} />}
          {ideas.length > 0 && <p className="sub" style={{ margin: finisherRows.length ? '8px 0 0' : 0 }}>Ideas: {ideas.join(' · ')}</p>}
        </Section>
      )}

      {liftSlots.length === 0 && (
        <button className="btn ghost" type="button" onClick={handleAddExercise}>+ Add lift exercise</button>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn primary" type="button" onClick={handleDone} disabled={finishing}>{finishing ? 'Saving…' : 'Done'}</button>
        {coach && <button className="btn ghost" type="button" onClick={handleCancel}>Cancel</button>}
      </div>
    </div>
  )
}

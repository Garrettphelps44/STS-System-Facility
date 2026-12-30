import { useCallback, useEffect, useMemo, useState } from 'react'
import { SYS } from './engine/systems'
import { resolveSession } from './engine/session'
import { addKey, applyEdits, editsAt, exDisplay, inOrder, orderKey, ordersAt } from './engine/edits'
import { formatAmount } from './engine/amount'
import * as api from './buildProgramApi'
import * as exercisesApi from './exercisesApi'
import * as trackerApi from '../tracker/trackerApi'
import * as floorLogApi from '../floor-log/floorLogApi'
import { buildCalMap, buildMonthGrid, CAL_WDL, MON3, DOW3 } from './calendar'
import { DAYS, SKILLS, isoToDate, mondayISO } from './constants'
import { SessionModal } from './SessionModal'

// Ported as-is from reference/52weekprogram.html (viewProgram, lines
// 960-1024) — pills, method-info panel, program switcher, calendar, and
// the day-click session modal.
const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
// Tempo has its own column on an edit; `vol` holds the rest of the amount.
const volOf = (a) => formatAmount({ ...a, tempo: '' })
const amountText = (a) => formatAmount(a) || 'no amount'

// What `next` ({ exercise, sets, reps, tempo, note }) changes about the plan
// underneath — only that is stored.
function changeFrom(below, next, removed) {
  return {
    exercise: sameName(next.exercise, below.wkKey || below.ex) || sameName(next.exercise, below.ex) ? null : next.exercise,
    vol: volOf(next) === volOf(below.amount) ? null : volOf(next),
    tempo: next.tempo === below.amount.tempo ? null : next.tempo,
    removed: !!removed === !!below.removed ? null : !!removed,
  }
}
const asShown = (row) => ({ exercise: row.wkKey || row.ex, ...row.amount })
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function ProgramOutputPage({ facilityId, draft, programs, onLoadProgram, onNewProgram, onSaveStartDate, onDelete, deleteConfirm }) {
  const [methodOpen, setMethodOpen] = useState(false)
  const [openDateKey, setOpenDateKey] = useState(null)

  // Coach edits (program_edits, 0015) — only for a saved program. "Viewing"
  // picks whose plan the calendar shows and edits: the whole program, or
  // one athlete on it (their edits sit on top of the team's).
  const [edits, setEdits] = useState([])
  const [editsError, setEditsError] = useState('')
  const [roster, setRoster] = useState([])
  const [viewAthleteId, setViewAthleteId] = useState('')
  const [editNotice, setEditNotice] = useState('')

  const refreshEdits = useCallback(async () => {
    if (!draft.id) { setEdits([]); return }
    try {
      setEdits(await api.fetchProgramEdits(draft.id))
      setEditsError('')
    } catch (err) {
      setEdits([])
      setEditsError(err.message)
    }
  }, [draft.id])
  useEffect(() => { refreshEdits(); setViewAthleteId(''); setEditNotice('') }, [refreshEdits])
  useEffect(() => {
    let live = true
    trackerApi.fetchAthletes(facilityId).then((a) => live && setRoster(a)).catch(() => {})
    return () => { live = false }
  }, [facilityId])

  // The facility's own exercises (0016), listed in every exercise search.
  const [customExercises, setCustomExercises] = useState([])
  useEffect(() => {
    let live = true
    exercisesApi.fetchCustomExercises(facilityId).then((n) => live && setCustomExercises(n)).catch(() => {})
    return () => { live = false }
  }, [facilityId])
  async function handleAddNewExercise(name) {
    const saved = await exercisesApi.addCustomExercise(facilityId, name)
    setCustomExercises(await exercisesApi.fetchCustomExercises(facilityId))
    return saved
  }

  // Athletes on this program: their own program, or the facility default
  // (newest) when they have none — the same rule Floor Log uses.
  const onProgram = useMemo(() => {
    const def = programs[0]?.id
    return roster.filter((a) => (a.program_id && programs.some((p) => p.id === a.program_id) ? a.program_id : def) === draft.id)
  }, [roster, programs, draft.id])
  const viewAthlete = onProgram.find((a) => a.id === viewAthleteId) || null

  const sys = SYS[draft.system] || SYS.sts
  const activeDays = DAYS.filter((d) => draft.days[d])
  const skillLabel = SKILLS.find((s) => s[0] === draft.skill)?.[1] || draft.skill

  const cx = {
    system: draft.system, sessionLength: draft.sessionLength,
    equipment: draft.equipment, skill: draft.skill, sport: draft.sport,
  }

  const calMap = useMemo(() => buildCalMap(draft.startDate, draft.days), [draft.startDate, draft.days])
  const monthGrid = useMemo(() => buildMonthGrid(draft.startDate, calMap), [draft.startDate, calMap])

  const openInfo = openDateKey ? calMap[openDateKey] : null
  const generated = openInfo ? resolveSession(openInfo.week, openInfo.di, openInfo.type, cx) : null
  const teamSession = generated ? applyEdits(generated, edits, { dayIndex: openInfo.di }) : null
  const openSession = generated && viewAthlete ? applyEdits(generated, edits, { dayIndex: openInfo.di, athleteId: viewAthlete.id }) : teamSession
  // What "back to plan" returns to at this level: the generated day for a
  // whole-program edit, the team plan for an athlete's.
  const belowSession = generated ? (viewAthlete ? teamSession : applyEdits(generated, [], { dayIndex: openInfo.di })) : null
  const openDt = openDateKey ? isoToDate(openDateKey) : null
  const openDayName = openDt ? DAYS[(openDt.getDay() + 6) % 7] : null
  const openDateLabel = openDt
    ? `${DOW3[openDt.getDay()]}, ${MON3[openDt.getMonth()]} ${openDt.getDate()} '${String(openDt.getFullYear()).slice(2)}`
    : null

  function spotFor(row) {
    return {
      programId: draft.id, athleteId: viewAthlete?.id || null, dayIndex: openInfo.di, week: openInfo.week,
      blockIndex: row.blockIndex, rowIndex: row.rowIndex, originalEx: row.original,
    }
  }

  // After an edit: refresh, then re-seed Floor Log days that were opened but
  // not logged yet so they pick it up (logged days are never touched).
  // The change is already saved by the time this runs, so a failure here is
  // reported in the notice rather than as "not saved". `added` is the new
  // edit when an exercise was added, `restored` the programKey of one put back:
  // those also go on days already started.
  async function afterEdit(scope, message, { created = false, added = null, restored = null } = {}) {
    await refreshEdits()
    const from = openDateKey > todayKey() ? openDateKey : todayKey()
    const ids = viewAthlete ? [viewAthlete.id] : onProgram.map((a) => a.id)
    let kept = []
    let appended = []
    let stale = ''
    try {
      if (!(scope === 'day' && openDateKey < todayKey())) {
        ;({ kept } = await floorLogApi.resetUnloggedSessions(ids, from, scope === 'day' ? openDateKey : null))
      }
      if (added) appended = await floorLogApi.appendAddedExercise(facilityId, ids, await api.fetchProgram(draft.id), added)
      if (restored) {
        const [program, latest] = await Promise.all([api.fetchProgram(draft.id), api.fetchProgramEdits(draft.id)])
        appended = await floorLogApi.appendRestoredExercise(facilityId, ids, program, latest, { programKey: restored, dayIndex: openInfo.di, week: openInfo.week, scope })
      }
    } catch (err) {
      stale = ` Saved, but Floor Log days already opened couldn't be refreshed (${err.message}).`
    }
    const namesOf = (list) => list.map((id) => roster.find((a) => a.id === id)?.name).filter(Boolean).join(', ')
    const floor = added || restored
      ? appended.length ? ` Also put on the days already started for ${namesOf(appended)} — nothing logged was changed.` : ''
      : kept.length ? ` Already logged or changed in Floor Log: ${namesOf(kept)} — what's there stays; the change shows on their next untouched day.` : ''
    setEditNotice(message + (created ? ' Also added to your exercise list.' : '') + stale + floor)
  }

  const scopeText = (scope) => (scope === 'day' ? 'this day only' : `week ${openInfo.week} on`)
  const whoText = () => (viewAthlete ? ` for ${viewAthlete.name}` : '')

  const dayLabel = () => `Week ${openInfo.week} · Session ${openSession.code}`

  async function handleResetRow(row, below, scope) {
    const spot = spotFor(row)
    // A one-day reset while a longer edit at this level still covers this
    // week pins the day back to the plan underneath.
    const stillCovered = scope === 'day' && editsAt(edits, { ...spot, athleteId: spot.athleteId })
      .some((e) => !(e.week_from === spot.week && e.week_to === spot.week))
    await api.resetProgramEdit(facilityId, spot, scope, stillCovered,
      { exercise: below.ex, vol: volOf(below.amount), tempo: below.amount.tempo, removed: !!below.removed })
    await afterEdit(scope, `${dayLabel()}: ${below.ex} back to plan${whoText()} (${scopeText(scope)}).`)
  }

  async function handleSaveRow(row, below, next, scope, created) {
    const change = changeFrom(below, next, row.removed)
    if (Object.values(change).every((v) => v == null)) return handleResetRow(row, below, scope)
    await api.saveProgramEdit(facilityId, spotFor(row), scope, change)
    const name = change.exercise ? exDisplay(change.exercise) : below.ex
    await afterEdit(scope, `${dayLabel()}: saved ${name} · ${amountText(next)}${whoText()} (${scopeText(scope)}).`, { created })
  }

  // Takes a generated exercise off the day. Any swap or amount already on it
  // at this level is kept with it.
  async function handleRemoveRow(row, below, scope) {
    await api.saveProgramEdit(facilityId, spotFor(row), scope, changeFrom(below, asShown(row), true))
    await afterEdit(scope, `${dayLabel()}: removed ${row.ex}${whoText()} (${scopeText(scope)}).`)
  }

  // Puts a removed exercise back as it was — for an athlete, also one the
  // whole program has removed.
  async function handleRestoreRow(row, below, scope) {
    const spot = spotFor(row)
    const change = changeFrom(below, asShown(row), false)
    // A longer removal still covers this week: this day has to say otherwise.
    if (scope === 'day' && editsAt(edits, spot).some((e) => e.removed && !(e.week_from === spot.week && e.week_to === spot.week))) change.removed = false
    await api.saveProgramEdit(facilityId, spot, scope, change)
    await afterEdit(scope, `${dayLabel()}: put back ${row.ex}${whoText()} (${scopeText(scope)}).`, { restored: row.programKey })
  }

  async function handleRestoreAdded(row, scope) {
    await api.setAddedRemoved(row.edit, openInfo.week, scope, false)
    await afterEdit(scope, `${dayLabel()}: put back ${row.ex}${whoText()} (${scopeText(scope)}).`, { restored: row.programKey })
  }

  // ---------- order ----------
  // Only the program's order changes: Floor Log reads it from there, so
  // nothing on a Floor Log day is rewritten.
  function orderSpot(block, blockIndex) {
    return { programId: draft.id, athleteId: viewAthlete?.id || null, dayIndex: openInfo.di, week: openInfo.week, blockIndex, key: orderKey(block) }
  }
  // The order underneath this level, as slot keys.
  const belowOrder = (blockIndex) => (belowSession.blocks[blockIndex].rows || []).map((r) => r.slotKey)

  async function handleResetOrder(block, blockIndex, scope) {
    const spot = orderSpot(block, blockIndex)
    // A longer order still covering this week: pin this one day to the plan's.
    const stillCovered = scope === 'day' && ordersAt(edits, spot).some((e) => !(e.week_from === spot.week && e.week_to === spot.week))
    await api.saveProgramOrder(facilityId, spot, scope, stillCovered ? belowOrder(blockIndex) : null)
    await refreshEdits()
    setEditNotice(`${dayLabel()}: ${block.label} back to the ${viewAthlete ? 'team' : 'plan'} order${whoText()} (${scopeText(scope)}).`)
  }

  // `keys` — every slot in the block, removed ones included, in the new order.
  async function handleSaveOrder(block, blockIndex, keys, scope) {
    // What the block would show without an order at this level. Added ones
    // aren't in the order underneath, so they start from where they were added.
    const planned = inOrder([...block.rows].sort((a, b) => a.natural - b.natural), belowOrder(blockIndex)).map((r) => r.slotKey)
    if (planned.join() === keys.join()) return handleResetOrder(block, blockIndex, scope)
    await api.saveProgramOrder(facilityId, orderSpot(block, blockIndex), scope, keys)
    await refreshEdits()
    setEditNotice(`${dayLabel()}: saved the ${block.label} order${whoText()} (${scopeText(scope)}).`)
  }

  async function handleAddExercise(block, blockIndex, next, scope, created) {
    const added = await api.addDayExercise(facilityId, {
      programId: draft.id, athleteId: viewAthlete?.id || null, dayIndex: openInfo.di, week: openInfo.week,
      blockIndex, key: addKey(block),
    }, scope, { exercise: next.exercise, vol: volOf(next), tempo: next.tempo || null })
    await afterEdit(scope, `${dayLabel()}: added ${exDisplay(next.exercise)} · ${amountText(next)} to ${block.label}${whoText()} (${scopeText(scope)}).`, { created, added })
  }

  async function handleSaveAdded(row, next, scope, created) {
    await api.changeDayExercise(row.edit, openInfo.week, scope, { exercise: next.exercise, vol: volOf(next), tempo: next.tempo || null })
    await afterEdit(scope, `${dayLabel()}: saved ${exDisplay(next.exercise)} · ${amountText(next)}${whoText()} (${scopeText(scope)}).`, { created })
  }

  async function handleRemoveAdded(row, scope) {
    await api.setAddedRemoved(row.edit, openInfo.week, scope, true)
    await afterEdit(scope, `${dayLabel()}: removed ${row.ex}${whoText()} (${scopeText(scope)}).`)
  }

  return (
    <div>
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <span className="sub">
          System <b style={{ color: 'var(--white)' }}>{sys.name}</b>
        </span>
        <span className="sub">
          <b style={{ color: 'var(--white)' }}>{draft.sessionLength}</b> min
        </span>
        <span className="sub">
          <b style={{ color: 'var(--white)' }}>{activeDays.length}</b> days/wk
        </span>
        <span className="sub">
          Skill <b style={{ color: 'var(--white)' }}>{skillLabel}</b>
        </span>
        <span className="sub">
          <b style={{ color: 'var(--white)' }}>{draft.sport}</b>
        </span>
        <span className="sub">
          <b style={{ color: 'var(--white)' }}>52</b> weeks
        </span>
      </div>

      <div className="panel">
        <button className="btn ghost" type="button" aria-expanded={methodOpen} onClick={() => setMethodOpen((o) => !o)}>
          {sys.name} <b>{sys.tag}</b> {methodOpen ? '–' : '+'}
        </button>
        {methodOpen && (
          <div style={{ marginTop: 12 }}>
            <p className="sub">{sys.intro}</p>
            <table>
              <tbody>
                <tr>
                  <td>Principle</td>
                  <td>{sys.layout.principle}</td>
                </tr>
                <tr>
                  <td>How load moves</td>
                  <td>{sys.layout.loading}</td>
                </tr>
                <tr>
                  <td>Exercise rotation</td>
                  <td>{sys.layout.rotation}</td>
                </tr>
                <tr>
                  <td>Best for</td>
                  <td>{sys.layout.bestFor}</td>
                </tr>
                <tr>
                  <td>Common mistake</td>
                  <td>{sys.layout.mistake}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <label className="field" style={{ flex: 1, minWidth: 'min(320px, 100%)', marginBottom: 0 }}>
          <span className="lab">Program</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <select value={draft.id || ''} onChange={(e) => onLoadProgram(e.target.value)}>
              {!draft.id && <option value="">{draft.name} (unsaved)</option>}
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button className="btn ghost" type="button" onClick={onNewProgram} style={{ whiteSpace: 'nowrap' }}>
              ＋ New
            </button>
            {draft.id && (
              <button className="btn ghost" type="button" onClick={() => onDelete(draft.id)}>
                Delete
              </button>
            )}
          </div>
        </label>
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="lab">Start</span>
          <input type="date" value={draft.startDate || ''} onChange={(e) => onSaveStartDate(e.target.value || mondayISO())} />
        </label>
        {draft.id && (
          <label className="field" style={{ flex: 1, minWidth: 200, marginBottom: 0 }}>
            <span className="lab">Viewing</span>
            <select value={viewAthlete?.id || ''} onChange={(e) => { setViewAthleteId(e.target.value); setEditNotice('') }}>
              <option value="">Whole program (everyone on it)</option>
              {onProgram.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {deleteConfirm}
      {editsError ? null : draft.id ? (
        <p className="sub pe-hint">
          {viewAthlete
            ? <>Showing <b>{viewAthlete.name}</b>'s plan — edits you make apply to them only.</>
            : <>Tap a day, then ✎ on an exercise to change it, its sets, reps or tempo, or remove it.{onProgram.length ? ' Pick an athlete under Viewing to change just their plan.' : ''}</>}
        </p>
      ) : (
        <p className="sub pe-hint">Save the program to edit its days.</p>
      )}
      {editsError && <p className="error-text" role="alert">Edits unavailable: {editsError}</p>}
      {editNotice && (
        <p className="att-notice" role="status">
          ✓ {editNotice}
          <button className="tdb-collapse" type="button" onClick={() => setEditNotice('')} aria-label="Dismiss">✕</button>
        </p>
      )}

      <div className="sub" style={{ display: 'flex', gap: 12, margin: '0 0 4px' }}>
        <span style={{ color: '#3b82f6', fontWeight: 700 }}>● Lifting</span>
        <span style={{ color: '#f59e0b', fontWeight: 700 }}>● Speed/Agility</span>
        <span style={{ color: '#a855f7', fontWeight: 700 }}>● Both</span>
      </div>

      {!draft.startDate ? (
        <p className="sub">Pick a start date to build the calendar.</p>
      ) : (
        <div className="panel" style={{ overflowX: 'auto' }}>
          <table className="cal-table">
            <colgroup>
              <col />
              <col span={37} />
            </colgroup>
            <thead>
              <tr>
                <th>{monthGrid[0]?.year}</th>
                {Array.from({ length: 37 }, (_, i) => CAL_WDL[i % 7]).map((d, i) => (
                  <th key={i}>{d}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {monthGrid.map((row, ri) => (
                <tr key={ri}>
                  <td>
                    {row.label}
                    {row.showYr ? " '" + String(row.year).slice(2) : ''}
                  </td>
                  {row.cells.map((cell, ci) =>
                    !cell ? (
                      <td key={ci} />
                    ) : (
                      <td key={ci}>
                        {cell.hit ? (
                          <button className="btn" type="button" aria-pressed={cell.key === openDateKey} data-type={cell.hit.type} onClick={() => { setEditNotice(''); setOpenDateKey(cell.key) }}>
                            <span>{cell.day}</span>
                            <span>{cell.hit.code}</span>
                          </button>
                        ) : (
                          <span>{cell.day}</span>
                        )}
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <button className="btn primary" type="button" style={{ marginTop: 12 }} onClick={() => window.print()}>
        Print program
      </button>

      {openSession && (
        <SessionModal
          session={openSession}
          belowSession={belowSession}
          canEdit={!!draft.id && !editsError}
          level={viewAthlete?.id || null}
          viewingName={viewAthlete?.name || ''}
          onSaveRow={handleSaveRow}
          onResetRow={handleResetRow}
          onRemoveRow={handleRemoveRow}
          onRestoreRow={handleRestoreRow}
          onRestoreAdded={handleRestoreAdded}
          onSaveOrder={handleSaveOrder}
          onResetOrder={handleResetOrder}
          onAddExercise={handleAddExercise}
          onSaveAdded={handleSaveAdded}
          onRemoveAdded={handleRemoveAdded}
          custom={customExercises}
          onAddNew={handleAddNewExercise}
          notice={editNotice}
          dayName={openDayName}
          dateLabel={openDateLabel}
          weekNumber={openInfo.week}
          onClose={() => setOpenDateKey(null)}
        />
      )}
    </div>
  )
}

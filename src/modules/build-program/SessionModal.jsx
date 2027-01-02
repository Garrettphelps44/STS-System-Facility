import { useEffect, useState } from 'react'
import { typeLabel } from './engine/session'
import { EDITABLE_KINDS } from './engine/edits'
import { NO_AMOUNT, formatAmount, parseAmount } from './engine/amount'
import { PICKER_NAMES } from './engine/pickerNames'
import { CORE4 } from './engine/pool'
import { ExercisePicker } from './ExercisePicker'
import { checkExercise } from './exercisesApi'
import { UnsavedBar } from './UnsavedBar'

// What an added exercise starts with in each block, and where it lands on
// Floor Log.
const ADDING = {
  lift: { start: {}, floor: '' },
  warmup: { start: { sets: '1–2' }, floor: ' (under Warm-Up)' },
  coord: { start: { sets: '2', reps: '5' }, floor: ' (under Warm-Up)' },
  cond: { start: { sets: '3' }, floor: ' (under Speed/Agility)' },
  finisher: { start: { sets: '1' }, floor: ' (under Finisher)' },
}
const CORE4_LABEL = Object.fromEntries(CORE4.map((c) => [c.anchor, c.label]))
const SETS = /^\d+(\.\d+)?(\s*[–-]\s*\d+)?\+?$/

// The four boxes as they'll be saved, or what's wrong with them.
function readAmount(boxes, kind, adding) {
  const sets = boxes.sets.trim()
  const reps = boxes.reps.trim()
  const tempo = boxes.tempo.replace(/[\s-]/g, '').toUpperCase()
  const note = boxes.note.trim().replace(/^·\s*/, '')
  if (sets && !SETS.test(sets)) return { error: 'Sets is a number, like 3 (or a range like 1–2).' }
  if (tempo && !/^[0-9X]{3,4}$/.test(tempo)) return { error: 'Tempo is 3 or 4 digits, like 3010 (X = explode).' }
  // A lift needs both, unless it's one of the plan's written ones
  // ("Work up to 1–3RM") left that way.
  if (kind === 'lift' && !(sets && reps) && (adding || sets || reps || !note)) return { error: 'Enter the sets and the reps.' }
  if (!sets && !reps && !note) return { error: 'Enter how much — sets, or reps like 30 sec or 20 yd.' }
  const amount = { sets, reps, tempo, note }
  const back = parseAmount(formatAmount({ ...amount, tempo: '' }))
  if ((sets || reps) && (back.sets !== sets || back.reps !== reps)) {
    return { error: sets ? 'Reps is a number, a time or a distance — like 8, 5 each, 30 sec or 20 yd.' : 'Add the number of sets, or write the reps with a unit, like 30 sec.' }
  }
  return { amount }
}

// Ported from reference/52weekprogram.html (modalHTML/sessionHTML,
// lines 944-1024) — renders one resolved day's full session. When the program
// is saved, every block can be changed: swap an exercise (same picker as Floor
// Log), set its sets, reps and tempo, remove it (and put it back), move it
// within its block, or add one
// — for this day only or this day and every week after. The finisher starts
// with ideas only; tapping one adds it. `level` is who the edit is for: null =
// whole program, else an athlete (viewingName).
//
// session      — the day as shown (edits applied at this level)
// belowSession — the same day without this level's edits (what "back to
//                plan" returns to; for an athlete, that's the team plan)
export function SessionModal({
  session, belowSession, dayName, dateLabel, weekNumber, onClose,
  canEdit = false, level = null, viewingName = '', onSaveRow, onResetRow,
  onRemoveRow, onRestoreRow, onAddExercise, onSaveAdded, onRemoveAdded,
  onRestoreAdded, onSaveOrder, onResetOrder,
  custom = [], onAddNew, notice = '',
}) {
  const [editing, setEditing] = useState(null) // "block|slotKey" or "block|add"
  const [idea, setIdea] = useState('') // the finisher idea being added
  const [dirty, setDirty] = useState(false) // the open editor has unsaved changes
  const [leaving, setLeaving] = useState(null) // what was asked for while dirty
  const [moving, setMoving] = useState(null) // { block, keys }: an order not saved yet
  const [showRemoved, setShowRemoved] = useState({}) // block -> true
  if (!session) return null

  // Closing, or opening another row, would drop what was typed or moved: ask
  // first.
  const leave = (go) => (dirty || moving ? setLeaving({ go }) : go())

  // Up (-1) / down (+1) past the next exercise still on the day. Removed ones
  // keep their places.
  function move(i, rows, slotKey, step) {
    const keys = moving?.block === i ? [...moving.keys] : rows.map((r) => r.slotKey)
    const on = keys.filter((k) => !rows.find((r) => r.slotKey === k)?.removed)
    const other = on[on.indexOf(slotKey) + step]
    if (other == null) return
    const a = keys.indexOf(slotKey)
    const b = keys.indexOf(other)
    ;[keys[a], keys[b]] = [keys[b], keys[a]]
    const saved = rows.every((r, n) => r.slotKey === keys[n])
    setMoving(saved ? null : { block: i, keys })
  }
  // Moving in another block, or with a half-typed row open, asks first.
  function tapMove(i, rows, slotKey, step) {
    if (dirty || (moving && moving.block !== i)) return setLeaving({ go: () => move(i, rows, slotKey, step) })
    setEditing(null)
    move(i, rows, slotKey, step)
  }

  // A row pinned back to exactly the plan underneath (a one-day "back to
  // plan" inside a longer edit) isn't shown as edited.
  const lvNow = level ? 'athlete' : 'program'
  const tagFor = (r, below) => {
    if (r.added === 'athlete') return <span className="pe-tag pe-tag-athlete">{viewingName ? `added for ${viewingName}` : 'added'}</span>
    if (r.added) return <span className="pe-tag pe-tag-add">{level ? 'team add' : 'added'}</span>
    const marks = [r.exEdit, r.volEdit, r.removedEdit]
    const lv = marks.includes('athlete') ? 'athlete' : marks.find(Boolean)
    if (!lv) return null
    if (lv === (level ? 'athlete' : 'program') && below && r.ex === below.ex && r.vol === below.vol) return null
    if (lv === 'athlete') return <span className="pe-tag pe-tag-athlete">{viewingName ? `for ${viewingName}` : 'athlete edit'}</span>
    return <span className="pe-tag">{level ? 'team edit' : 'edited'}</span>
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
          <div>
            <p className="eyebrow" style={{ marginBottom: 2 }}>{dateLabel}</p>
            <h2 style={{ fontSize: 16 }}>
              Week {weekNumber} · Session {session.code} · {typeLabel(session.type)}
            </h2>
          </div>
          <button className="btn ghost" type="button" onClick={() => leave(onClose)}>
            Close
          </button>
        </div>

        <div style={{ display: 'flex', gap: 16, marginBottom: 16 }} className="sub">
          <span>{session.code}</span>
          <span>
            {dayName} · {typeLabel(session.type)}
          </span>
          <span>{session.total} min</span>
        </div>

        {canEdit && (
          <p className="sub pe-viewing">
            {level
              ? <>Editing for <b>{viewingName}</b> only — the rest of the team keeps the plan.</>
              : <>Editing the whole program. Tap ✎ to change or remove an exercise.</>}
          </p>
        )}

        {session.blocks.map((b, i) => {
          const editableBlock = canEdit && EDITABLE_KINDS.includes(b.kind)
          const rows = b.rows || []
          const pending = moving?.block === i
          const ordered = pending ? moving.keys.map((k) => rows.find((r) => r.slotKey === k)).filter(Boolean) : rows
          // Removed exercises are off the list; they wait under "Show removed".
          const shown = ordered.filter((r) => !r.removed)
          // (A team add taken off the team plan isn't an athlete's to restore.)
          const removed = editableBlock ? rows.filter((r) => r.removed && !(r.added && r.added !== lvNow)) : []
          const addOpen = editing === `${i}|add`
          const openAdd = (name) => leave(() => { setIdea(name); setEditing(`${i}|add`) })
          // The same exercise in the day underneath this level.
          const belowOf = (r) => (!r.added && belowSession?.blocks[i]?.rows?.find((x) => x.slotKey === r.slotKey)) || r
          return (
            <div key={i} style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, marginBottom: 6 }}>
                <span>{b.label}</span>
                <span className="sub">{b.time} min</span>
              </div>
              {b.ideas && (editableBlock ? (
                <div className="pe-ideas">
                  <span className="sub">Ideas — tap to add:</span>
                  {b.ideas.map((name) => (
                    <button key={name} className="btn ghost pe-add-btn" type="button" onClick={() => openAdd(name)}>+ {name}</button>
                  ))}
                </div>
              ) : <p className="sub">Ideas: {b.ideas.join(' · ')}</p>)}
              {(shown.length > 0 || editableBlock) && (
                <table className="pe-table">
                  <tbody>
                    {shown.map((r, j) => {
                      const key = `${i}|${r.slotKey}`
                      // An added exercise can be changed at its own level only
                      // (a team add shows for an athlete, but isn't theirs).
                      // Its place in the order is anyone's to change.
                      const editable = editableBlock && (!r.added || r.added === lvNow)
                      const below = belowOf(r)
                      return [
                        <tr key={key}>
                          <td>{(b.kind === 'warmup' && CORE4_LABEL[r.purpose]) || r.purpose}</td>
                          <td>{r.ex} {tagFor(r, below)}</td>
                          <td style={r.prog ? { color: 'var(--green)' } : undefined}>{r.vol}</td>
                          {canEdit && (
                            <td className="pe-edit-cell">
                              {editableBlock && shown.length > 1 && (
                                <span className="pe-move">
                                  <button type="button" aria-label={`Move ${r.ex} up`} disabled={j === 0} onClick={() => tapMove(i, rows, r.slotKey, -1)}>▲</button>
                                  <button type="button" aria-label={`Move ${r.ex} down`} disabled={j === shown.length - 1} onClick={() => tapMove(i, rows, r.slotKey, 1)}>▼</button>
                                </span>
                              )}
                              {editable && (
                                <button
                                  className="btn ghost pe-edit-btn"
                                  type="button"
                                  aria-label={`Edit ${r.ex}`}
                                  aria-expanded={editing === key}
                                  onClick={() => leave(() => setEditing(editing === key ? null : key))}
                                >✎</button>
                              )}
                            </td>
                          )}
                        </tr>,
                        editing === key && (
                          <tr key={key + '-edit'}>
                            <td colSpan={4}>
                              <RowEditor
                                mode={r.added ? 'added' : 'edit'}
                                row={r}
                                below={below}
                                level={level}
                                custom={custom}
                                onAddNew={onAddNew}
                                onDirty={setDirty}
                                onCancel={() => setEditing(null)}
                                onSave={async (next, scope, created) => {
                                  if (r.added) await onSaveAdded(r, next, scope, created)
                                  else await onSaveRow(r, below, next, scope, created)
                                  setEditing(null)
                                }}
                                onReset={async (scope) => { await onResetRow(r, below, scope); setEditing(null) }}
                                onRemove={async (scope) => {
                                  if (r.added) await onRemoveAdded(r, scope)
                                  else await onRemoveRow(r, below, scope)
                                  setEditing(null)
                                }}
                              />
                            </td>
                          </tr>
                        ),
                      ]
                    })}
                    {editableBlock && (
                      addOpen ? (
                        <tr>
                          <td colSpan={4}>
                            <RowEditor
                              key={idea}
                              mode="add"
                              row={{ kind: b.kind, ex: idea, amount: { ...NO_AMOUNT, ...ADDING[b.kind].start } }}
                              level={level}
                              custom={custom}
                              onAddNew={onAddNew}
                              onDirty={setDirty}
                              onCancel={() => setEditing(null)}
                              onSave={async (next, scope, created) => { await onAddExercise(b, i, next, scope, created); setEditing(null) }}
                            />
                          </td>
                        </tr>
                      ) : (
                        <tr>
                          <td colSpan={4} className="pe-add-cell">
                            <button className="btn ghost pe-add-btn" type="button" onClick={() => openAdd('')}>
                              + Add exercise{level ? ` for ${viewingName}` : ''}
                            </button>
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              )}
              {pending && (
                <SaveOrder
                  onSave={async (scope) => { await onSaveOrder(b, i, moving.keys, scope); setMoving(null) }}
                  onCancel={() => setMoving(null)}
                />
              )}
              {editableBlock && !pending && b.orderEdit === lvNow && shown.length > 1 && (
                <ResetOrder level={level} onReset={(scope) => onResetOrder(b, i, scope)} />
              )}
              {removed.length > 0 && (
                <>
                  <button className="pe-link" type="button" aria-expanded={!!showRemoved[i]} onClick={() => setShowRemoved((cur) => ({ ...cur, [i]: !cur[i] }))}>
                    {showRemoved[i] ? 'Hide' : 'Show'} removed ({removed.length})
                  </button>
                  {showRemoved[i] && removed.map((r) => (
                    <Removed
                      key={r.slotKey}
                      row={r}
                      onRestore={(scope) => (r.added ? onRestoreAdded(r, scope) : onRestoreRow(r, belowOf(r), scope))}
                    />
                  ))}
                </>
              )}
            </div>
          )
        })}

        {/* Pinned to the bottom of the screen, so it's seen wherever the
            pop-up is scrolled to. */}
        {leaving ? (
          <UnsavedBar
            onKeep={() => setLeaving(null)}
            onDiscard={() => { const { go } = leaving; setLeaving(null); setDirty(false); setEditing(null); setMoving(null); go() }}
          />
        ) : notice && (
          <p className="att-notice pe-sticky" role="status">✓ {notice}</p>
        )}
      </div>
    </div>
  )
}

// Runs a save/remove, showing what went wrong.
function useRun() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(fn) {
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(err.message); setBusy(false) }
  }
  return { busy, setBusy, error, setError, run }
}

function ScopeButtons({ label, busy, onPick }) {
  return (
    <div className="pe-actions">
      <span className="sub">{label}</span>
      <button className="btn ghost" type="button" disabled={busy} onClick={() => onPick('day')}>This day</button>
      <button className="btn ghost" type="button" disabled={busy} onClick={() => onPick('forward')}>This day + every week after</button>
    </div>
  )
}

// The new order of a block, saved the way any other change is.
function SaveOrder({ onSave, onCancel }) {
  const { busy, error, run } = useRun()
  return (
    <div className="pe-order">
      {error && <p className="error-text" role="alert">{error}</p>}
      <ScopeButtons label="Save new order:" busy={busy} onPick={(scope) => run(() => onSave(scope))} />
      <div className="pe-actions">
        <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

function ResetOrder({ level, onReset }) {
  const [open, setOpen] = useState(false)
  const { busy, error, setBusy, run } = useRun()
  return (
    <div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="pe-link" type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Reset order</button>
      {open && <ScopeButtons label={`Back to the ${level ? 'team' : 'plan'} order:`} busy={busy} onPick={(scope) => run(async () => { await onReset(scope); setOpen(false); setBusy(false) })} />}
    </div>
  )
}

// One line under "Show removed": Restore asks which days, like removing did.
function Removed({ row, onRestore }) {
  const [asking, setAsking] = useState(false)
  const { busy, error, run } = useRun()
  return (
    <div className="pe-removed">
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="pe-removed-line">
        <span>{row.ex} <span className="sub">{row.vol}</span></span>
        <button className="btn ghost pe-add-btn" type="button" aria-expanded={asking} onClick={() => setAsking((a) => !a)}>Restore</button>
      </div>
      {asking && <ScopeButtons label={`Restore ${row.ex}:`} busy={busy} onPick={(scope) => run(() => onRestore(scope))} />}
    </div>
  )
}

// mode 'edit' (✎ on a plan exercise), 'added' (✎ on one that was added) or
// 'add' (+ Add exercise at the end of a block).
function RowEditor({ mode, row, below, level, custom, onAddNew, onDirty, onCancel, onSave, onReset, onRemove }) {
  const adding = mode === 'add'
  const rotating = row.kind === 'warmup' || row.kind === 'coord'
  const [start] = useState(() => ({
    exercise: (mode === 'added' ? row.edit.exercise : row.wkKey || row.ex),
    amount: { ...NO_AMOUNT, ...row.amount },
  }))
  const [exercise, setExercise] = useState(start.exercise)
  const [confirmedNew, setConfirmedNew] = useState(false)
  const [boxes, setBoxes] = useState(start.amount)
  const { busy, error, setError, run } = useRun()
  const lv = level ? 'athlete' : 'program'
  const editedHere = mode === 'edit' && [row.exEdit, row.volEdit, row.removedEdit].includes(lv)
  const exerciseChanged = exercise.trim().toLowerCase() !== start.exercise.toLowerCase()
  const dirty = exerciseChanged || Object.keys(NO_AMOUNT).some((k) => boxes[k] !== start.amount[k])
  useEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  function save(scope) {
    if (adding && !String(exercise || '').trim()) return setError('Pick an exercise (or add a new one).')
    const read = readAmount(boxes, row.kind, adding)
    if (read.error) return setError(read.error)
    const pick = exerciseChanged ? checkExercise(exercise, PICKER_NAMES[row.kind], custom) : { name: exercise, isNew: false }
    if (pick.isNew && pick.maybe && !confirmedNew) return setError(`“${pick.name}” isn't on your list. Tap a match, or tap “+ Add ${pick.name} as a new exercise”.`)
    // One tap: a new name goes on the facility's list and onto the day.
    run(async () => {
      const name = pick.isNew ? await onAddNew(pick.name) : pick.name
      await onSave({ exercise: name, ...read.amount }, scope, pick.isNew)
    })
  }

  const box = (field, label, placeholder, className = 'pe-num') => (
    <label className={`field ${className}`}>
      <span className="lab">{label}</span>
      <input
        value={boxes[field]}
        onChange={(e) => { setBoxes((b) => ({ ...b, [field]: e.target.value })); setError('') }}
        placeholder={placeholder}
        autoComplete="off"
      />
    </label>
  )

  return (
    <div className="pe-editor">
      <div className="pe-fields">
        <label className="field pe-ex">
          <span className="lab">Exercise</span>
          <ExercisePicker
            value={exercise}
            onChange={(name, confirmed) => { setExercise(name); setConfirmedNew(!!confirmed); setError('') }}
            names={PICKER_NAMES[row.kind]}
            custom={custom}
            allowNew={!!onAddNew}
            confirmed={confirmedNew}
          />
        </label>
        {box('sets', 'Sets', '3')}
        {box('reps', 'Reps', '5, 5 each, 30 sec')}
        {box('tempo', 'Tempo', '3010')}
        {box('note', 'Load note', '70%', 'pe-load')}
      </div>
      <p className="sub pe-note">
        {adding ? (
          <>Added at the end of this block{level ? ' for this athlete only' : ''}, and to Floor Log{ADDING[row.kind].floor}. Not in the list? Type its name — it's saved to your list when you add it.</>
        ) : mode === 'added' ? (
          <>An exercise you added. Changes show on Floor Log days nobody has logged or changed.</>
        ) : rotating ? (
          <>Plan: {below.ex} · {below.vol}. “Every week after” puts this in the {row.original} {row.kind === 'warmup' ? 'warm-up' : 'coordination'} slot every week (the plan rotates this drill weekly).</>
        ) : (
          <>Plan: {below.ex} · {below.vol}. “Every week after” carries this wherever the program still has {row.original} here.
          {row.kind === 'lift' && ' Holding sets × reps for every week stops the program’s week-to-week progression for this exercise.'}</>
        )}
      </p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="pe-actions">
        <button className="btn primary" type="button" disabled={busy} onClick={() => save('day')}>{adding ? 'Add' : 'Save'} — this day only</button>
        <button className="btn primary" type="button" disabled={busy} onClick={() => save('forward')}>{adding ? 'Add' : 'Save'} — this day + every week after</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      {!adding && <ScopeButtons label={`Remove ${row.ex}:`} busy={busy} onPick={(scope) => run(() => onRemove(scope))} />}
      {editedHere && <ScopeButtons label={`Back to ${level ? 'the team plan' : 'the plan'}:`} busy={busy} onPick={(scope) => run(() => onReset(scope))} />}
    </div>
  )
}

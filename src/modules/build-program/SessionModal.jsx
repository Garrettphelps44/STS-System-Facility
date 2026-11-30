import { useState } from 'react'
import { typeLabel } from './engine/session'
import { EDITABLE_KINDS, normalizeVol } from './engine/edits'
import { CONDITIONING, CORE4 } from './engine/pool'
import { EXNAMES } from './engine/workload'
import { ExercisePicker } from './ExercisePicker'

// The block's own movements first, then the exercise database
// (case-insensitive de-dupe).
function leadWith(first) {
  const seen = new Set()
  return [...first, ...EXNAMES].filter((n) => {
    const k = n.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
const PICKER_NAMES = {
  warmup: leadWith(CORE4.flatMap((c) => [c.anchor, ...c.sub])),
  cond: leadWith(CONDITIONING.map((c) => c.n)),
}
// Warm-up and conditioning doses are free text ("1–2 rounds", "6 x 20 yd");
// lift rows must be sets x reps.
const AMOUNT = {
  warmup: { start: '1–2 rounds', placeholder: '1–2 rounds', floor: ' (as a warm-up exercise)' },
  cond: { start: '', placeholder: 'e.g. 6 x 20 yd, 8 min', floor: ' (as a conditioning exercise)' },
}

// Ported from reference/52weekprogram.html (modalHTML/sessionHTML,
// lines 944-1024) — renders one resolved day's full session. Lift,
// warm-up and conditioning rows can be edited (✎) when the program is saved: swap the
// exercise (same picker as Floor Log) and/or change sets x reps (a warm-up or
// conditioning dose is free text, e.g. "1–2 rounds"), for this day only or this day and
// every week after. `level` is who the edit is for: null = whole
// program, else an athlete (viewingName).
//
// session      — the day as shown (edits applied at this level)
// belowSession — the same day without this level's edits (what "back to
//                plan" returns to; for an athlete, that's the team plan)
export function SessionModal({
  session, belowSession, dayName, dateLabel, weekNumber, onClose,
  canEdit = false, level = null, viewingName = '', onSaveRow, onResetRow,
  onAddExercise, onRemoveAdded, custom = [], onAddNew,
}) {
  const [editing, setEditing] = useState(null) // "block|row"
  if (!session) return null

  // A row pinned back to exactly the plan underneath (a one-day "back to
  // plan" inside a longer edit) isn't shown as edited.
  const lvNow = level ? 'athlete' : 'program'
  const tagFor = (r, below) => {
    if (r.added === 'athlete') return <span className="pe-tag pe-tag-athlete">{viewingName ? `added for ${viewingName}` : 'added'}</span>
    if (r.added) return <span className="pe-tag pe-tag-add">{level ? 'team add' : 'added'}</span>
    const lv = r.exEdit === 'athlete' || r.volEdit === 'athlete' ? 'athlete' : r.exEdit || r.volEdit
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
          <button className="btn ghost" type="button" onClick={onClose}>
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
              : <>Editing the whole program. Tap ✎ to change an exercise or its sets × reps.</>}
          </p>
        )}

        {session.blocks.map((b, i) => (
          <div key={i} style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, marginBottom: 6 }}>
              <span>{b.label}</span>
              <span className="sub">{b.time} min</span>
            </div>
            {b.ideas ? (
              <p className="sub">{b.ideas.join(' · ')}</p>
            ) : (
              <table className="pe-table">
                <tbody>
                  {b.rows.map((r, j) => {
                    const key = `${i}|${j}`
                    // An added exercise can be removed at its own level only
                    // (a team add shows for an athlete, but isn't theirs).
                    const editable = canEdit && EDITABLE_KINDS.includes(b.kind) && (!r.added || r.added === lvNow)
                    const below = (!r.added && belowSession?.blocks[i]?.rows[j]) || r
                    return [
                      <tr key={key}>
                        <td>{r.purpose}</td>
                        <td>{r.ex} {tagFor(r, below)}</td>
                        <td style={r.prog ? { color: 'var(--green)' } : undefined}>{r.vol}</td>
                        {canEdit && (
                          <td className="pe-edit-cell">
                            {editable && (
                              <button
                                className="btn ghost pe-edit-btn"
                                type="button"
                                aria-label={`Edit ${r.ex}`}
                                aria-expanded={editing === key}
                                onClick={() => setEditing(editing === key ? null : key)}
                              >✎</button>
                            )}
                          </td>
                        )}
                      </tr>,
                      editing === key && (
                        <tr key={key + '-edit'}>
                          <td colSpan={4}>
                            {r.added ? (
                              <RemoveAdded
                                row={r}
                                onCancel={() => setEditing(null)}
                                onRemove={async (scope) => { await onRemoveAdded(r, scope); setEditing(null) }}
                              />
                            ) : (
                              <RowEditor
                                row={r}
                                below={below}
                                level={level}
                                custom={custom}
                                onAddNew={onAddNew}
                                onCancel={() => setEditing(null)}
                                onSave={async (next, scope) => { await onSaveRow(r, below, next, scope); setEditing(null) }}
                                onReset={async (scope) => { await onResetRow(r, below, scope); setEditing(null) }}
                              />
                            )}
                          </td>
                        </tr>
                      ),
                    ]
                  })}
                  {canEdit && EDITABLE_KINDS.includes(b.kind) && (
                    editing === `${i}|add` ? (
                      <tr>
                        <td colSpan={4}>
                          <RowEditor
                            mode="add"
                            row={{ kind: b.kind, ex: '', vol: AMOUNT[b.kind]?.start ?? '' }}
                            level={level}
                            custom={custom}
                            onAddNew={onAddNew}
                            onCancel={() => setEditing(null)}
                            onSave={async (next, scope) => { await onAddExercise(b, i, next, scope); setEditing(null) }}
                          />
                        </td>
                      </tr>
                    ) : (
                      <tr>
                        <td colSpan={4} className="pe-add-cell">
                          <button className="btn ghost pe-add-btn" type="button" onClick={() => setEditing(`${i}|add`)}>
                            + Add exercise{level ? ` for ${viewingName}` : ''}
                          </button>
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// A removal can cover this day only or this day on; an add that runs past
// this week keeps the other weeks.
function RemoveAdded({ row, onCancel, onRemove }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(scope) {
    setBusy(true)
    setError('')
    try { await onRemove(scope) } catch (err) { setError(err.message); setBusy(false) }
  }
  const forward = row.edit?.week_to == null
  return (
    <div className="pe-editor">
      <p className="sub pe-note">
        Added {forward ? `from week ${row.edit?.week_from} on` : row.edit?.week_from === row.edit?.week_to ? `for week ${row.edit?.week_from} only` : `weeks ${row.edit?.week_from}–${row.edit?.week_to}`}. Removing it also takes it off Floor Log days not logged yet.
      </p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="pe-actions">
        <span className="sub">Remove {row.ex}:</span>
        <button className="btn ghost" type="button" disabled={busy} onClick={() => run('day')}>This day</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={() => run('forward')}>This day + every week after</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

// mode 'edit' (✎ on a row) or 'add' (+ Add exercise at the end of a block).
function RowEditor({ mode = 'edit', row, below, level, custom, onAddNew, onCancel, onSave, onReset }) {
  const adding = mode === 'add'
  const warmup = row.kind === 'warmup'
  const amount = AMOUNT[row.kind] // warm-up / conditioning: free-text dose
  const [exercise, setExercise] = useState(row.wkKey || row.ex)
  const [vol, setVol] = useState(row.vol)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lv = level ? 'athlete' : 'program'
  const editedHere = !adding && (row.exEdit === lv || row.volEdit === lv)

  async function run(fn) {
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(err.message); setBusy(false) }
  }
  function save(scope) {
    if (adding && !String(exercise || '').trim()) return setError('Pick an exercise (or add a new one).')
    const v = amount ? String(vol || '').trim() : normalizeVol(vol)
    if (!v) return setError(amount ? `Enter how much — e.g. "${amount.placeholder.replace(/^e\.g\. /, '')}".` : 'Sets × reps must start like 3x5 (anything after it, e.g. "3x5 · 70%", is kept).')
    run(() => onSave({ exercise, vol: v }, scope))
  }

  return (
    <div className="pe-editor">
      <div className="pe-fields">
        <label className="field">
          <span className="lab">Exercise</span>
          <ExercisePicker value={exercise} onChange={setExercise} names={PICKER_NAMES[row.kind]} custom={custom} onAddNew={onAddNew} />
        </label>
        <label className="field pe-vol">
          <span className="lab">{amount ? 'Amount' : 'Sets × reps'}</span>
          <input value={vol} onChange={(e) => setVol(e.target.value)} placeholder={amount ? amount.placeholder : '3x5'} autoComplete="off" />
        </label>
      </div>
      <p className="sub pe-note">
        {adding ? (
          <>Added at the end of this block{level ? ' for this athlete only' : ''}, and to Floor Log{amount ? amount.floor : ''} — days not logged yet pick it up. Not in the list? Type it and tap “+ Add … as a new exercise”.</>
        ) : warmup ? (
          <>Plan: {below.ex} · {below.vol}. “Every week after” puts this in the {row.original} warm-up slot every week (the plan rotates this movement weekly).</>
        ) : (
          <>Plan: {below.ex} · {below.vol}. “Every week after” carries this wherever the program still has {row.original} here.
          {!amount && ' Holding sets × reps for every week stops the program’s week-to-week progression for this exercise.'}</>
        )}
      </p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="pe-actions">
        <button className="btn primary" type="button" disabled={busy} onClick={() => save('day')}>{adding ? 'Add' : 'Save'} — this day only</button>
        <button className="btn primary" type="button" disabled={busy} onClick={() => save('forward')}>{adding ? 'Add' : 'Save'} — this day + every week after</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      {editedHere && (
        <div className="pe-actions">
          <span className="sub">Back to {level ? 'the team plan' : 'the plan'}:</span>
          <button className="btn ghost" type="button" disabled={busy} onClick={() => run(() => onReset('day'))}>This day</button>
          <button className="btn ghost" type="button" disabled={busy} onClick={() => run(() => onReset('forward'))}>This day + every week after</button>
        </div>
      )}
    </div>
  )
}

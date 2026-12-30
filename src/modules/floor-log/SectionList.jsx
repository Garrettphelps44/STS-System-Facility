import { useState } from 'react'
import { ExercisePicker } from '../build-program/ExercisePicker'
import { checkExercise } from '../build-program/exercisesApi'
import { UnsavedBar } from '../build-program/UnsavedBar'
import { PICKER_NAMES } from '../build-program/engine/pickerNames'
import { exDisplay } from '../build-program/engine/edits'
import { SECTION_BASE, isChangedRow, purposeLabel } from './floorEngine'

// One numbered, collapsible block of a Floor Log session. Starts closed.
// `bare` puts the contents under the header instead of inside its box (the
// lift exercises already have a box each).
export function Section({ number, title, note, open, onToggle, bare = false, children }) {
  return (
    <>
      <div className="panel fl-section">
        <button className="fl-head fl-toggle" type="button" aria-expanded={open} onClick={onToggle}>
          <span className="fl-num">{number}</span>
          <span className="fl-title">{title}</span>
          {note && <span className="sub fl-note">{note}</span>}
          <span className="fl-chevron" aria-hidden="true">{open ? '–' : '+'}</span>
        </button>
        {/* Hidden, not removed, so closing a section keeps what's half-typed. */}
        {!bare && <div className="fl-body" hidden={!open}>{children}</div>}
      </div>
      {open && bare && children}
    </>
  )
}

function namesFor(row) {
  if (row.exercise_index >= SECTION_BASE.finisher) return PICKER_NAMES.finisher
  if (row.exercise_index >= SECTION_BASE.cond) return PICKER_NAMES.cond
  return row.exercise_index >= SECTION_BASE.coord ? PICKER_NAMES.coord : PICKER_NAMES.warmup
}

// A change being typed, kept per athlete + date + row so switching to another
// athlete and back doesn't lose it.
const drafts = new Map()

// Warm-up / speed exercises: the same three columns as the Build Program day
// popup (no set boxes), with ✎ to change one for this day.
export function SectionRows({ draftKey, rows, custom, onAddNew, onSave }) {
  const keyOf = (r) => `${draftKey}|${r.id}`
  const [editing, setEditing] = useState(() => rows.find((r) => drafts.has(keyOf(r)))?.id ?? null) // row id
  const [asking, setAsking] = useState(undefined) // row to open once confirmed
  const close = () => {
    const row = rows.find((r) => r.id === editing)
    if (row) drafts.delete(keyOf(row))
    setAsking(undefined)
  }
  // Closing the editor, or opening another, would drop the change: ask first.
  function open(next) {
    const row = rows.find((r) => r.id === editing)
    if (row && drafts.has(keyOf(row))) return setAsking(next)
    setEditing(next)
  }
  return (
    <table className="pe-table">
      <tbody>
        {rows.map((r) => {
          const name = exDisplay(r.exercise || r.prescribed)
          return [
            <tr key={r.exercise_index}>
              <td>{purposeLabel(r.purpose)}</td>
              <td>{name} {isChangedRow(r) && <span className="pe-tag pe-tag-athlete">changed</span>}</td>
              <td>{r.target}{r.sets?.[0]?.tempo ? ` ${r.sets[0].tempo}` : ''}</td>
              <td className="pe-edit-cell">
                <button
                  className="btn ghost pe-edit-btn"
                  type="button"
                  aria-label={`Change ${name}`}
                  aria-expanded={editing === r.id}
                  onClick={() => open(editing === r.id ? null : r.id)}
                >✎</button>
              </td>
            </tr>,
            editing === r.id && (
              <tr key={r.exercise_index + '-edit'}>
                <td colSpan={4}>
                  <ChangeRow
                    row={r}
                    draftKey={keyOf(r)}
                    custom={custom}
                    onAddNew={onAddNew}
                    onCancel={() => { close(); setEditing(null) }}
                    onSave={async (next) => { await onSave(r, next); close(); setEditing(null) }}
                  />
                  {asking !== undefined && (
                    <UnsavedBar onKeep={() => setAsking(undefined)} onDiscard={() => { close(); setEditing(asking) }} />
                  )}
                </td>
              </tr>
            ),
          ]
        })}
      </tbody>
    </table>
  )
}

function ChangeRow({ row, draftKey, custom, onAddNew, onCancel, onSave }) {
  const start = { exercise: row.exercise || row.prescribed, target: row.target || '' }
  const [draft, setDraft] = useState(() => drafts.get(draftKey) || { ...start, confirmed: false })
  const { exercise, target, confirmed } = draft
  // Remembered only while it differs from what's saved.
  function change(patch) {
    const next = { ...draft, ...patch }
    setDraft(next)
    setError('')
    if (next.exercise.trim().toLowerCase() === start.exercise.toLowerCase() && next.target === start.target) drafts.delete(draftKey)
    else drafts.set(draftKey, next)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!String(exercise || '').trim()) return setError('Pick an exercise.')
    if (!target.trim()) return setError('Enter how much.')
    const changed = exercise.trim().toLowerCase() !== start.exercise.toLowerCase()
    if (!changed && target.trim() === start.target) return onCancel()
    const pick = changed ? checkExercise(exercise, namesFor(row), custom) : { name: exercise, isNew: false }
    if (pick.isNew && !onAddNew) return setError('Pick an exercise from the list.')
    if (pick.isNew && pick.maybe && !confirmed) return setError(`“${pick.name}” isn't on your list. Tap a match, or tap “+ Add ${pick.name} as a new exercise”.`)
    setBusy(true)
    setError('')
    try {
      // One tap: a new name goes on the facility's list and onto the day.
      const name = pick.isNew ? await onAddNew(pick.name) : pick.name
      await onSave({ exercise: exDisplay(name), target: target.trim() })
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="pe-editor">
      <div className="pe-fields">
        <label className="field">
          <span className="lab">Exercise</span>
          <ExercisePicker
            value={exercise}
            onChange={(name, isConfirmed) => change({ exercise: name, confirmed: !!isConfirmed })}
            names={namesFor(row)}
            custom={custom}
            allowNew={!!onAddNew}
            confirmed={confirmed}
          />
        </label>
        <label className="field pe-vol">
          <span className="lab">Amount</span>
          <input value={target} onChange={(e) => change({ target: e.target.value })} autoComplete="off" />
        </label>
      </div>
      <p className="sub pe-note">Changes this day only.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="pe-actions">
        <button className="btn primary" type="button" disabled={busy} onClick={save}>Save</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

import { useState } from 'react'
import { ExercisePicker } from '../build-program/ExercisePicker'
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
        {open && !bare && <div className="fl-body">{children}</div>}
      </div>
      {open && bare && children}
    </>
  )
}

function namesFor(row) {
  if (row.exercise_index >= SECTION_BASE.cond) return PICKER_NAMES.cond
  return row.exercise_index >= SECTION_BASE.coord ? PICKER_NAMES.coord : PICKER_NAMES.warmup
}

// Warm-up / speed exercises: the same three columns as the Build Program day
// popup (no set boxes), with ✎ to change one for this day.
export function SectionRows({ rows, custom, onAddNew, onSave }) {
  const [editing, setEditing] = useState(null) // exercise_index
  return (
    <table className="pe-table">
      <tbody>
        {rows.map((r) => {
          const name = exDisplay(r.exercise || r.prescribed)
          return [
            <tr key={r.exercise_index}>
              <td>{purposeLabel(r.purpose)}</td>
              <td>{name} {isChangedRow(r) && <span className="pe-tag pe-tag-athlete">changed</span>}</td>
              <td>{r.target}</td>
              <td className="pe-edit-cell">
                <button
                  className="btn ghost pe-edit-btn"
                  type="button"
                  aria-label={`Change ${name}`}
                  aria-expanded={editing === r.exercise_index}
                  onClick={() => setEditing(editing === r.exercise_index ? null : r.exercise_index)}
                >✎</button>
              </td>
            </tr>,
            editing === r.exercise_index && (
              <tr key={r.exercise_index + '-edit'}>
                <td colSpan={4}>
                  <ChangeRow
                    row={r}
                    custom={custom}
                    onAddNew={onAddNew}
                    onCancel={() => setEditing(null)}
                    onSave={async (next) => { await onSave(r, next); setEditing(null) }}
                  />
                </td>
              </tr>
            ),
          ]
        })}
      </tbody>
    </table>
  )
}

function ChangeRow({ row, custom, onAddNew, onCancel, onSave }) {
  const [exercise, setExercise] = useState(row.exercise || row.prescribed)
  const [target, setTarget] = useState(row.target || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!String(exercise || '').trim()) return setError('Pick an exercise.')
    if (!target.trim()) return setError('Enter how much.')
    const next = { exercise: exDisplay(exercise.trim()), target: target.trim() }
    if (next.exercise === exDisplay(row.exercise) && next.target === (row.target || '')) return onCancel()
    setBusy(true)
    setError('')
    try {
      await onSave(next)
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
          <ExercisePicker value={exercise} onChange={setExercise} names={namesFor(row)} custom={custom} onAddNew={onAddNew} />
        </label>
        <label className="field pe-vol">
          <span className="lab">Amount</span>
          <input value={target} onChange={(e) => setTarget(e.target.value)} autoComplete="off" />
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

import { useRef, useState } from 'react'
import { EXNAMES } from './engine/workload'
import { exDisplay } from './engine/edits'
import { checkExercise, mergeExerciseNames } from './exercisesApi'

// Same search-and-pick as Floor Log's exercise box: focus to search the
// exercise database, tap a name to pick it. Database picks keep Floor
// Log's ASC math working.
//
// `names` swaps the base list (the warm-up picker leads with the Core-4
// movements). `custom` is the facility's own exercises (0016), listed too.
//
// With `allowNew`, what's typed stays in the box and a name that isn't on
// the list can be used: onChange(text, confirmed), where confirmed means
// "+ Add … as a new exercise" was tapped. Nothing is saved here — the form
// creates the exercise when it saves, so a name can't end up on the list
// without reaching the workout.
export function ExercisePicker({ value, onChange, label = 'Exercise', names = EXNAMES, custom = [], allowNew = false, confirmed = false }) {
  const [query, setQuery] = useState(null) // null = not searching
  const before = useRef(value)
  const all = custom.length ? mergeExerciseNames(names, custom) : names
  const customSet = new Set(custom.map((n) => n.toLowerCase()))
  const q = (query || '').trim()
  const options = query != null ? all.filter((n) => n.toLowerCase().includes(q.toLowerCase())).slice(0, 250) : []
  const exact = q && all.some((n) => n.toLowerCase() === q.toLowerCase())
  // Only something typed in this form counts as new — a program exercise
  // already in the box isn't, listed or not.
  const state = checkExercise(value, names, custom)
  const [typed, setTyped] = useState(confirmed)
  const isNew = allowNew && typed && state.isNew

  function focus() {
    before.current = value
    setQuery(isNew ? value : '')
  }
  function type(text) {
    setQuery(text)
    if (!allowNew) return
    setTyped(!!text.trim())
    onChange(text.trim() ? text : before.current, false)
  }
  function pick(name, isConfirmed = false) {
    setTyped(isConfirmed)
    onChange(name, isConfirmed)
    setQuery(null)
  }

  return (
    <div className="pe-picker">
      <input
        aria-label={label}
        placeholder="Search exercise..."
        autoComplete="off"
        value={query ?? exDisplay(value)}
        onFocus={focus}
        onChange={(e) => type(e.target.value)}
        onBlur={() => setTimeout(() => setQuery(null), 200)}
      />
      {query != null && (
        <div className="panel pe-options" role="listbox">
          {options.map((n) => (
            <div
              key={n}
              role="option"
              aria-selected={false}
              className="pe-option"
              onMouseDown={(e) => { e.preventDefault(); pick(n) }}
            >
              {exDisplay(n)}{customSet.has(n.toLowerCase()) && <small className="sub"> · yours</small>}
            </div>
          ))}
          {!options.length && !(allowNew && q) && <div className="sub" style={{ padding: 6 }}>No exercise matches.</div>}
          {/* Last, so a near match above is the easy tap. */}
          {allowNew && q && !exact && (
            <div role="option" aria-selected={false} className="pe-option pe-add-new" onMouseDown={(e) => { e.preventDefault(); pick(q, true) }}>
              + Add “{q}” as a new exercise
            </div>
          )}
        </div>
      )}
      {isNew && query == null && (
        <small className="sub pe-new-note" role="status">
          {state.maybe && !confirmed
            ? <>Not picked yet — tap the box to choose a match, or add it as new.</>
            : <>New exercise — saved to your list when you save this.</>}
        </small>
      )}
    </div>
  )
}

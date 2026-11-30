import { useState } from 'react'
import { EXNAMES } from './engine/workload'
import { exDisplay } from './engine/edits'
import { mergeExerciseNames } from './exercisesApi'

// Same search-and-pick as Floor Log's exercise box: focus to search the
// exercise database, tap a name to pick it. Database picks keep Floor
// Log's ASC math working.
//
// `names` swaps the base list (the warm-up picker leads with the Core-4
// movements). `custom` is the facility's own exercises (0016), listed too.
// With `onAddNew`, a search that matches nothing exactly offers
// "+ Add … as a new exercise" — it's saved to the facility's list (no
// workload coefficient) and picked.
export function ExercisePicker({ value, onChange, label = 'Exercise', names = EXNAMES, custom = [], onAddNew }) {
  const [query, setQuery] = useState(null) // null = not searching
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const all = custom.length ? mergeExerciseNames(names, custom) : names
  const customSet = new Set(custom.map((n) => n.toLowerCase()))
  const q = (query || '').trim()
  const options = query != null ? all.filter((n) => n.toLowerCase().includes(q.toLowerCase())).slice(0, 250) : []
  const exact = q && all.some((n) => n.toLowerCase() === q.toLowerCase())

  async function addNew(e) {
    e.preventDefault()
    setAdding(true)
    setError('')
    try {
      const name = await onAddNew(q)
      onChange(name)
      setQuery(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setAdding(false)
    }
  }

  return (
    <div className="pe-picker">
      <input
        aria-label={label}
        placeholder="Search exercise..."
        autoComplete="off"
        value={query ?? exDisplay(value)}
        onFocus={() => { setQuery(''); setError('') }}
        onChange={(e) => setQuery(e.target.value)}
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
              onMouseDown={(e) => { e.preventDefault(); onChange(n); setQuery(null) }}
            >
              {exDisplay(n)}{customSet.has(n.toLowerCase()) && <small className="sub"> · yours</small>}
            </div>
          ))}
          {!options.length && !(onAddNew && q) && <div className="sub" style={{ padding: 6 }}>No exercise matches.</div>}
          {/* Last, so a near match above is the easy tap. */}
          {onAddNew && q && !exact && (
            <div role="option" aria-selected={false} className="pe-option pe-add-new" onMouseDown={addNew}>
              {adding ? 'Adding…' : <>+ Add “{q}” as a new exercise</>}
            </div>
          )}
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  )
}

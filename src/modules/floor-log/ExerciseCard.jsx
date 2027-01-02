import { useState } from 'react'
import { EXDB } from '../build-program/engine/workload'
import { mergeExerciseNames } from '../build-program/exercisesApi'
import { exDisplay } from '../build-program/engine/edits'
import { isChangedRow } from './floorEngine'
import { DISTANCE_UNITS } from './blocks'

const HEADS = { weight: 'Weight', reps: 'Reps', time_sec: 'Sec', distance: 'Distance', tempo: 'Tempo' }
const INPUTS = {
  weight: { type: 'number', step: 'any', inputMode: 'decimal', placeholder: 'lbs' },
  reps: { type: 'number', step: 'any', inputMode: 'numeric', placeholder: 'reps' },
  time_sec: { type: 'number', step: 'any', inputMode: 'decimal', placeholder: 'sec' },
  distance: { type: 'number', step: 'any', inputMode: 'decimal', placeholder: 'dist' },
  tempo: { type: 'text', inputMode: 'numeric', placeholder: 'tempo' },
}

// The name box: type to search the block's list. Coaches can add a new name
// to the facility's list; an athlete's own name goes on their log only.
function NameSearch({ value, names, custom, onPick, onAddNew }) {
  const [query, setQuery] = useState(null) // text while the list is open
  const open = query !== null
  const q = open ? query.trim() : ''
  const all = !open ? [] : custom.length ? mergeExerciseNames(names, custom) : names
  const options = all.filter((n) => n.toLowerCase().includes(q.toLowerCase())).slice(0, 250)
  const isNew = q && !all.some((n) => n.toLowerCase() === q.toLowerCase())
  const pick = (fn) => (e) => { e.preventDefault(); setQuery(null); e.currentTarget.closest('.ex-search').querySelector('input').blur(); fn() }

  return (
    <div className="ex-search">
      <input
        placeholder="Search exercise..."
        aria-label="Exercise"
        autoComplete="off"
        value={open ? query : value}
        onFocus={() => setQuery('')}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => setTimeout(() => setQuery(null), 200)}
      />
      {open && (
        <div className="panel pe-options">
          {options.map((n) => (
            <div key={n} className="pe-option" onMouseDown={pick(() => onPick(n))}>{exDisplay(n)}</div>
          ))}
          {isNew && (
            <div className="pe-option pe-add-new" onMouseDown={pick(() => (onAddNew ? onAddNew(q) : onPick(q)))}>
              {onAddNew ? `+ Add “${q}” as a new exercise` : `+ Use “${q}” (my log only)`}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function SetCell({ field, set, onField }) {
  const input = (
    <input
      {...INPUTS[field]}
      className={field === 'distance' ? undefined : `ex-f-${field}`}
      aria-label={HEADS[field]}
      value={set[field] ?? ''}
      onChange={(e) => onField(field, e.target.value)}
    />
  )
  if (field !== 'distance') return input
  return (
    <span className="ex-dist ex-f-distance">
      {input}
      <select aria-label="Distance unit" value={set.distance_unit || 'yd'} onChange={(e) => onField('distance_unit', e.target.value)}>
        {DISTANCE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
      </select>
    </span>
  )
}

// One exercise, the same in every block. Warm-up, coordination and finisher
// cards are one line with a Done check until tapped open.
export function ExerciseCard({ slot, block, custom, open, onToggleOpen, onPick, onAddNew, onRemove, onAddSet, onRemoveSet, onField, onToggleSet, onToggleAll, onToggleEach }) {
  const lift = block.key === 'lift'
  const name = slot.exercise ? exDisplay(slot.exercise) : ''
  const done = slot.sets.every((s) => s.logged_at)
  const each = slot.sets.every((s) => s.each_side)
  const changed = isChangedRow(slot)
  const showBody = !block.compact || open || !slot.exercise
  const hasCoeff = slot.exercise && EXDB[slot.exercise] != null
  const isCustom = slot.exercise && custom.some((n) => n.toLowerCase() === slot.exercise.toLowerCase())
  const tempo = slot.sets[0]?.tempo
  const plan = [slot.target, !lift && tempo].filter(Boolean).join(' ')
  let workload = 0
  slot.sets.forEach((s) => { if (s.value != null) workload += Number(s.value) })
  const cols = `ex-fields ex-fields-${block.fields.length + (lift ? 1 : 0)}`

  return (
    <div className="panel ex-card">
      {block.compact && slot.exercise && (
        <div className="ex-line">
          <button className="ex-open" type="button" aria-expanded={open} onClick={onToggleOpen}>
            <span className="ex-chevron" aria-hidden="true">{open ? '–' : '+'}</span>
            <span className="ex-text">
              <b>{name}</b> {changed && <span className="pe-tag pe-tag-athlete">changed</span>}
              {plan && <span className="sub ex-plan">{plan}</span>}
            </span>
          </button>
          <button className="ex-check ex-done" type="button" aria-pressed={done} aria-label={`${name} done`} onClick={onToggleAll}>
            {done ? '✓ Done' : 'Done'}
          </button>
        </div>
      )}

      {showBody && (
        <>
          <div className="ex-top">
            <NameSearch value={name} names={block.names} custom={custom} onPick={onPick} onAddNew={onAddNew} />
            <button className="btn ghost" type="button" onClick={onRemove} title="Remove exercise" aria-label={`Remove ${name || 'exercise'}`}>✕</button>
          </div>
          <p className="sub ex-sub">
            {slot.prescribed ? <>target: <b>{slot.target || ''}</b> · {slot.prescribed}</> : 'added exercise'}
            {changed && !block.compact && <> <span className="pe-tag pe-tag-athlete">changed</span></>}
            {lift && slot.exercise && !hasCoeff && <> · {isCustom ? 'your exercise — ' : ''}no workload value yet</>}
          </p>

          <div className="ex-set ex-head" aria-hidden="true">
            <span>#</span>
            <div className={cols}>
              {block.fields.map((f) => <span key={f} className={`ex-f-${f}`}>{f === 'reps' && each ? 'Reps each' : HEADS[f]}</span>)}
              {lift && <span>Value</span>}
            </div>
            <span>Log</span>
          </div>
          {slot.sets.map((s, i) => (
            <div className="ex-set" key={s.id}>
              <span>{i + 1}</span>
              <div className={cols}>
                {block.fields.map((f) => <SetCell key={f} field={f} set={s} onField={(field, raw) => onField(s, field, raw)} />)}
                {lift && <span className="ex-value">{s.value != null ? Number(s.value).toFixed(2) : '—'}</span>}
              </div>
              <button className="ex-check" type="button" aria-pressed={!!s.logged_at} aria-label={`Set ${i + 1} done`} onClick={() => onToggleSet(s)}>✓</button>
            </div>
          ))}

          <div className="ex-foot">
            <button className="btn ghost" type="button" onClick={onAddSet}>+ Set</button>
            <button className="btn ghost" type="button" onClick={onRemoveSet} disabled={slot.sets.length < 2}>– Set</button>
            <button className="ex-check ex-each" type="button" aria-pressed={each} title="The reps are for each side" onClick={onToggleEach}>Each side</button>
            {lift && <span className="sub">exercise workload: <b>{(Math.round(workload * 100) / 100).toFixed(2)}</b></span>}
          </div>
        </>
      )}
    </div>
  )
}

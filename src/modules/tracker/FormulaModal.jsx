import { useMemo, useState } from 'react'
import { compileFormula, DATA_USED, showFormulaResult } from './formulas'

// "+ ƒ" popup: build (or edit) a calculated column off one test. New
// formulas start with the test's variable already typed, so the coach only
// adds the rest (" * 0.9"). In-page overlay; errors are inline text.
//
// sampleFor(dataUsed) → { name, x } | null — a real row from the grid to
// preview against; falls back to 100 when nobody has a value yet.
export function FormulaModal({ metric, variable, otherVars, initial, sampleFor, onSave, onCancel }) {
  const [label, setLabel] = useState(initial?.label ?? '')
  const [expr, setExpr] = useState(initial?.expr ?? variable)
  const [dataUsed, setDataUsed] = useState(initial?.data_used ?? 'today')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [tried, setTried] = useState(false)

  const compiled = useMemo(() => compileFormula(expr, variable, otherVars), [expr, variable, otherVars])
  const sample = sampleFor(dataUsed)
  const x = sample ? sample.x : 100
  const preview = compiled.ok ? showFormulaResult(compiled.run(x)) : null
  const labelMissing = !label.trim()

  async function handleSubmit(e) {
    e.preventDefault()
    setTried(true)
    if (labelMissing || !compiled.ok) return
    setSaving(true)
    setSaveError('')
    try {
      await onSave({ label, expr, dataUsed })
    } catch (err) {
      setSaveError(err.message)
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={initial ? 'Edit formula column' : 'New formula column'}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel() }}
    >
      <form className="modal-panel formula-modal" onSubmit={handleSubmit} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
        <h3 style={{ margin: '0 0 4px' }}>{initial ? 'Edit formula column' : 'New formula column'}</h3>
        <p className="sub" style={{ margin: '0 0 12px' }}>From <strong>{metric.label}</strong>{metric.unit ? ` (${metric.unit})` : ''}</p>

        <label className="field">
          <span className="lab">Label</span>
          <input autoFocus placeholder='e.g. "90% of Max"' value={label} onChange={(e) => setLabel(e.target.value)} />
          {tried && labelMissing && <span className="fm-error" role="alert">Give the column a name.</span>}
        </label>

        <label className="field">
          <span className="lab">Formula</span>
          <input
            className="fm-expr"
            spellCheck={false}
            autoComplete="off"
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            aria-invalid={!compiled.ok}
          />
          <span className="fm-help">
            Variable: <code>{variable}</code> ({metric.label}) — this formula can only use “{variable}”.
            Allowed: numbers, + − * / % ( ), abs, round, floor, ceil, sqrt, pow, min, max.
          </span>
          {!compiled.ok && <span className="fm-error" role="alert">{compiled.error}</span>}
        </label>

        <fieldset className="fm-data">
          <legend className="lab">Data used</legend>
          {DATA_USED.map((d) => (
            <label key={d.value} className="fm-radio">
              <input type="radio" name="dataUsed" value={d.value} checked={dataUsed === d.value} onChange={() => setDataUsed(d.value)} />
              <span><strong>{d.label}</strong> <span className="sub">— {d.hint}</span></span>
            </label>
          ))}
        </fieldset>

        <p className="fm-preview" aria-live="polite">
          Preview{sample ? ` — ${sample.name}` : ''}: <code>{variable} = {sample ? x : '100 (example)'}</code> →{' '}
          <strong>{preview ?? '—'}</strong>
        </p>

        {saveError && <p className="fm-error" role="alert">{saveError}</p>}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn ghost" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  )
}

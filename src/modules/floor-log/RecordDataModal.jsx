import { useState } from 'react'
import { flyMPH } from '../tracker/metrics'

// Floor Log's Data row: pick one of the facility's Tracker metrics
// and type today's number. Saved as a daily number under the Floor Log date:
// it shows on Reports' Daily Tracking, not in the Test Database.
//
// `entries` are this athlete's numbers already recorded for the date —
// picking one of those metrics fills it in, and saving replaces it, unless
// it is a test (those are changed in the Test Database). `onRemove`
// (coaches) takes a mistaken daily number back.
export function RecordDataModal({ athleteName, date, metrics, entries, onSave, onRemove, onClose }) {
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const metric = metrics.find((m) => m.key === key)
  const existing = entries.find((e) => e.metric_key === key)
  const isTest = existing?.source === 'test'

  async function handleRemove() {
    setBusy(true)
    setError('')
    try {
      await onRemove(key)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  function pick(next) {
    setKey(next)
    setError('')
    const e = entries.find((x) => x.metric_key === next)
    setValue(e ? String(Number(e.value)) : '')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!metric) return setError('Pick what you’re recording.')
    if (isTest) return
    if (String(value).trim() === '' || isNaN(+value) || +value < 0) return setError('Enter a number.')
    setBusy(true)
    setError('')
    try {
      await onSave(metric.key, +value)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const mph = key === 'fly' ? flyMPH(value) : null

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Record data">
      <form className="modal-panel fl-data-modal" onSubmit={handleSubmit}>
        <p className="eyebrow" style={{ marginBottom: 2 }}>{date}</p>
        <h2 style={{ fontSize: 16, marginBottom: 12 }}>Record data — {athleteName}</h2>

        {!metrics.length ? (
          <p className="sub">No metrics set up yet — a coach adds them in the Tracker’s Test Database.</p>
        ) : (
          <>
            <label className="field">
              <span className="lab">What</span>
              <select value={key} onChange={(e) => pick(e.target.value)} autoFocus>
                <option value="">Pick one…</option>
                {metrics.map((m) => (
                  <option key={m.key} value={m.key}>{m.label}{m.unit ? ` (${m.unit})` : ''}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="lab">{metric?.unit ? `Value (${metric.unit})` : 'Value'}</span>
              <input type="number" step="any" min="0" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} disabled={!metric || isTest} />
            </label>
            {mph != null && <p className="sub">{mph.toFixed(2)} mph</p>}
            {existing && (
              <p className="sub">
                {isTest
                  ? `A test was recorded for this date: ${Number(existing.value)}. Daily numbers don’t replace tests.`
                  : `Already recorded for this date: ${Number(existing.value)}. Saving replaces it.`}
              </p>
            )}
          </>
        )}

        {error && <p className="error-text" role="alert">{error}</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          {metrics.length > 0 && <button className="btn primary" type="submit" disabled={busy || isTest}>{busy ? 'Saving…' : 'Save'}</button>}
          <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancel</button>
          {onRemove && existing && !isTest && (
            <button className="btn ghost" type="button" onClick={handleRemove} disabled={busy} style={{ marginLeft: 'auto' }}>Remove</button>
          )}
        </div>
      </form>
    </div>
  )
}

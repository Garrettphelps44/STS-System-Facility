import { useMemo, useState } from 'react'
import { parseNames, sortNames } from './nameList'

// Mass upload: paste or choose a list of names, see exactly who will be
// added and who is skipped, then add them all at once. Only a name is
// needed; sport and team are optional and apply to the whole list.
export function UploadNamesModal({ existingNames, sports, teams, onUpload, onClose }) {
  const [text, setText] = useState('')
  const [sport, setSport] = useState('')
  const [teamId, setTeamId] = useState('')
  const [anyway, setAnyway] = useState(() => new Set()) // skipped rows to add regardless
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const { add, skipped } = useMemo(() => sortNames(parseNames(text), existingNames), [text, existingNames])
  const names = [...add, ...skipped.filter((_, i) => anyway.has(i)).map((s) => s.name)]

  function changeText(next) {
    setText(next)
    setAnyway(new Set())
    setError('')
  }

  async function handleFile(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // so choosing the same file again re-reads it
    if (!file) return
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) {
      setError('That file type can\'t be read. Save it as CSV, or copy the name column and paste it here.')
      return
    }
    try {
      changeText(await file.text())
    } catch {
      setError('Could not read that file.')
    }
  }

  function toggle(i) {
    setAnyway((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!names.length) return
    setBusy(true)
    setError('')
    try {
      await onUpload(names, { sport, teamId })
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    // A tap outside only closes an empty box, so a pasted list isn't lost.
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Upload athletes" onMouseDown={(e) => { if (e.target === e.currentTarget && !text) onClose() }}>
      <form className="modal-panel roster-add-modal upload-modal" onSubmit={handleSubmit} onKeyDown={(e) => e.key === 'Escape' && !busy && onClose()}>
        <h3 style={{ margin: '0 0 6px' }}>Upload athletes</h3>
        <p className="sub" style={{ marginTop: 0 }}>One name per line. You can copy a name column from Excel or Google Sheets and paste it.</p>
        <label className="field">
          <span className="lab">Names</span>
          <textarea autoFocus rows={7} placeholder={'John Smith\nMaria Lopez'} value={text} onChange={(e) => changeText(e.target.value)} />
        </label>
        <label className="field">
          <span className="lab">Or choose a CSV or text file</span>
          <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" onChange={handleFile} />
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <span className="lab">Sport (optional)</span>
            <input list="upload-sports" placeholder="e.g. Football" value={sport} onChange={(e) => setSport(e.target.value)} />
            <datalist id="upload-sports">{sports.map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          {teams.length > 0 && (
            <label className="field" style={{ flex: 1, minWidth: 0 }}>
              <span className="lab">Team (optional)</span>
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
        </div>

        {(add.length > 0 || skipped.length > 0) && (
          <div className="upload-preview">
            <p className="sub" role="status"><b>{names.length} to add</b>{skipped.length > 0 && ` · ${skipped.length - anyway.size} skipped`}</p>
            <ul>
              {skipped.map((s, i) => (
                <li key={'s' + i} className="upload-skipped">
                  <label>
                    <input type="checkbox" checked={anyway.has(i)} onChange={() => toggle(i)} />
                    <span>{s.name} <small className="sub">{s.reason}{anyway.has(i) ? ' — adding anyway' : ' — tick to add anyway'}</small></span>
                  </label>
                </li>
              ))}
              {add.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </div>
        )}
        {text.trim() && !add.length && !skipped.length && <p className="sub">No names found yet.</p>}
        {error && <p className="error-text" role="alert">{error}</p>}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
          <button className="btn ghost" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn primary" type="submit" disabled={busy || !names.length}>
            {busy ? 'Adding…' : names.length ? `Add ${names.length} athlete${names.length !== 1 ? 's' : ''}` : 'Add athletes'}
          </button>
        </div>
      </form>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { UploadNamesModal } from './UploadNamesModal'
import { TeamProgramFields } from './TeamProgramFields'
import { NO_ASSIGNMENT, needsTeamName } from './teamChoice'

const blankForm = { name: '', sport: '', sex: '', feet: '', inches: '' }

function sexLabel(s) {
  return s === 'M' ? 'Male' : s === 'F' ? 'Female' : '—'
}

function heightLabel(a) {
  return a.height_feet != null || a.height_inches != null
    ? `${a.height_feet || 0}'${a.height_inches || 0}"`
    : '—'
}

export function Roster({ athletes, totalCount, filterFields, onAdd, onUpdate, onDelete, existingNames, sports, teams, programs, onUpload, onInvite }) {
  // Type part of a name and only matching athletes show (on top of the
  // View/Sex filters). Case-insensitive, anywhere in the name.
  const [search, setSearch] = useState('')
  const shown = useMemo(() => {
    const t = search.trim().toLowerCase()
    return t ? athletes.filter((a) => a.name.toLowerCase().includes(t)) : athletes
  }, [athletes, search])
  const filtered = shown.length !== totalCount
  const [form, setForm] = useState(blankForm)
  const [assign, setAssign] = useState(NO_ASSIGNMENT) // program + team for the new athlete
  const [addError, setAddError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [showAdd, setShowAdd] = useState(false) // the Add athlete pop-up
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState(null)
  const [showUpload, setShowUpload] = useState(false) // the mass-upload pop-up
  const [notice, setNotice] = useState('')

  async function handleUpload(names, options) {
    const message = await onUpload(names, options)
    setShowUpload(false)
    setSearch('')
    setNotice(message)
  }

  async function handleAdd(e) {
    e.preventDefault()
    if (!form.name.trim() || needsTeamName(assign)) return
    setSubmitting(true)
    setAddError('')
    try {
      const message = await onAdd({
        name: form.name,
        sport: form.sport,
        sex: form.sex,
        heightFeet: form.feet === '' ? null : +form.feet,
        heightInches: form.inches === '' ? null : +form.inches,
      }, assign)
      closeAdd()
      setSearch('')
      setNotice(message)
    } catch (err) {
      setAddError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  function closeAdd() {
    setForm(blankForm)
    setAssign(NO_ASSIGNMENT)
    setAddError('')
    setShowAdd(false)
  }

  function startEdit(a) {
    setEditingId(a.id)
    setEditForm({
      name: a.name,
      sport: a.sport || '',
      sex: a.sex || '',
      feet: a.height_feet ?? '',
      inches: a.height_inches ?? '',
      gradYear: a.grad_year ?? '',
    })
  }

  async function saveEdit(id) {
    const patch = {
      // Empty trimmed name keeps the old name rather than blanking it,
      // matching the old app's tRenderRoster save handler.
      name: editForm.name.trim() || athletes.find((a) => a.id === id).name,
      sport: editForm.sport.trim() || null,
      sex: editForm.sex || null,
      grad_year: editForm.gradYear === '' ? null : +editForm.gradYear,
      height_feet: editForm.feet === '' ? null : +editForm.feet,
      height_inches: editForm.inches === '' ? null : +editForm.inches,
    }
    await onUpdate(id, patch)
    setEditingId(null)
    setEditForm(null)
  }

  async function handleDelete(a) {
    // Not in the old app (its delete had no confirm), but added here
    // deliberately: in the old blob store this only edited an in-memory
    // array, where in the new schema it cascades a real, permanent delete
    // across that athlete's test_entries/floor_logs/attendance too.
    if (!window.confirm(`Delete ${a.name}? This also deletes all of their recorded tests.`)) return
    await onDelete(a.id)
  }

  return (
    <div className="roster-compact">
      {/* Toolbar: search · View · Sex · count — one line. */}
      <div className="panel roster-bar">
        <label className="field rb-search" style={{ marginBottom: 0 }}>
          <span className="lab">Search athlete</span>
          <span style={{ position: 'relative', display: 'block' }}>
            <input
              type="search"
              placeholder="Type a name…"
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
            />
          </span>
        </label>
        {filterFields}
        <button className="btn primary rb-add" type="button" onClick={() => setShowAdd(true)}>+ Add</button>
        <button className="btn ghost rb-add" type="button" onClick={() => { setNotice(''); setShowUpload(true) }}>Upload list</button>
        <button className="btn ghost rb-add" type="button" onClick={onInvite} disabled={!totalCount}>Invite athletes</button>
        <span className="sub rb-count" role="status">
          {filtered ? `Showing ${shown.length} of ${totalCount}` : `${totalCount} athlete${totalCount !== 1 ? 's' : ''}`}
        </span>
      </div>


      {notice && (
        <p className="att-notice" role="status">
          ✓ {notice}
          <button className="tdb-collapse" type="button" onClick={() => setNotice('')} aria-label="Dismiss">✕</button>
        </p>
      )}

      {showUpload && (
        <UploadNamesModal
          existingNames={existingNames}
          sports={sports}
          teams={teams}
          programs={programs}
          onUpload={handleUpload}
          onClose={() => setShowUpload(false)}
        />
      )}

      {/* Add athlete pop-up — the same fields the old Add row had. */}
      {showAdd && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Add athlete" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowAdd(false) }}>
          <form className="modal-panel roster-add-modal" onSubmit={handleAdd} onKeyDown={(e) => e.key === 'Escape' && setShowAdd(false)}>
            <h3 style={{ margin: '0 0 12px' }}>Add athlete</h3>
            <label className="field">
              <span className="lab">Name</span>
              <input
                autoFocus
                placeholder="Athlete name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </label>
            <label className="field">
              <span className="lab">Sport</span>
              <input
                placeholder="e.g. Football"
                value={form.sport}
                onChange={(e) => setForm((f) => ({ ...f, sport: e.target.value }))}
              />
            </label>
            <div style={{ display: 'flex', gap: 10 }}>
              <label className="field" style={{ flex: 1 }}>
                <span className="lab">Sex</span>
                <select value={form.sex} onChange={(e) => setForm((f) => ({ ...f, sex: e.target.value }))}>
                  <option value="">—</option>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
              </label>
              <label className="field" style={{ flex: '0 0 76px' }} title="Height feeds the Strength Capacity math">
                <span className="lab">Height ft</span>
                <input type="number" min="0" max="8" inputMode="numeric" placeholder="ft" value={form.feet} onChange={(e) => setForm((f) => ({ ...f, feet: e.target.value }))} />
              </label>
              <label className="field" style={{ flex: '0 0 76px' }} title="Height feeds the Strength Capacity math">
                <span className="lab">in</span>
                <input type="number" min="0" max="11" inputMode="numeric" placeholder="in" value={form.inches} onChange={(e) => setForm((f) => ({ ...f, inches: e.target.value }))} />
              </label>
            </div>
            <TeamProgramFields teams={teams} programs={programs} value={assign} onChange={setAssign} />
            {addError && <p className="error-text" role="alert">{addError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
              <button className="btn ghost" type="button" onClick={closeAdd}>Cancel</button>
              <button className="btn primary" type="submit" disabled={submitting || !form.name.trim() || needsTeamName(assign)}>{submitting ? 'Adding…' : '+ Add athlete'}</button>
            </div>
          </form>
        </div>
      )}

      <div className="panel" style={{ overflowX: 'auto' }}>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Sport</th>
            <th>Sex</th>
            <th>Height</th>
            <th>Grad Year</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {totalCount === 0 && (
            <tr>
              <td className="sub" colSpan={6}>No athletes yet — tap + Add above.</td>
            </tr>
          )}
          {totalCount > 0 && shown.length === 0 && (
            <tr>
              <td className="sub" colSpan={6}>{search.trim() ? `No athlete matches "${search.trim()}".` : 'No athletes match these filters.'}</td>
            </tr>
          )}
          {shown.map((a) =>
            editingId === a.id ? (
              <tr key={a.id}>
                <td>
                  <input
                    style={{ width: '110px' }}
                    value={editForm.name}
                    onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </td>
                <td>
                  <input
                    style={{ width: '90px' }}
                    placeholder="Sport"
                    value={editForm.sport}
                    onChange={(e) => setEditForm((f) => ({ ...f, sport: e.target.value }))}
                  />
                </td>
                <td>
                  <select value={editForm.sex} onChange={(e) => setEditForm((f) => ({ ...f, sex: e.target.value }))}>
                    <option value="">—</option>
                    <option value="M">Male</option>
                    <option value="F">Female</option>
                  </select>
                </td>
                <td>
                  <input
                    type="number"
                    style={{ width: '42px' }}
                    placeholder="ft"
                    value={editForm.feet}
                    onChange={(e) => setEditForm((f) => ({ ...f, feet: e.target.value }))}
                  />
                  <input
                    type="number"
                    style={{ width: '42px' }}
                    placeholder="in"
                    value={editForm.inches}
                    onChange={(e) => setEditForm((f) => ({ ...f, inches: e.target.value }))}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    style={{ width: '70px' }}
                    value={editForm.gradYear}
                    onChange={(e) => setEditForm((f) => ({ ...f, gradYear: e.target.value }))}
                  />
                </td>
                <td>
                  <button className="btn ghost" style={{ padding: '4px 8px' }} type="button" onClick={() => saveEdit(a.id)} aria-label="Save">
                    ✓
                  </button>
                </td>
              </tr>
            ) : (
              <tr key={a.id}>
                <td>{a.name}</td>
                <td>{a.sport || '—'}</td>
                <td>{sexLabel(a.sex)}</td>
                <td>{heightLabel(a)}</td>
                <td>{a.grad_year ?? '—'}</td>
                <td>
                  <button className="btn ghost" style={{ padding: '4px 8px' }} type="button" onClick={() => startEdit(a)} aria-label="Edit" title="Edit">
                    ✎
                  </button>
                  <button className="btn ghost" style={{ padding: '4px 8px' }} type="button" onClick={() => handleDelete(a)} aria-label="Delete" title="Delete">
                    ✕
                  </button>
                </td>
              </tr>
            )
          )}
        </tbody>
      </table>
      </div>
    </div>
  )
}

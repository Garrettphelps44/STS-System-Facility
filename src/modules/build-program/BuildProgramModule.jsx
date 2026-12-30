import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as api from './buildProgramApi'
import * as trackerApi from '../tracker/trackerApi'
import * as floorLogApi from '../floor-log/floorLogApi'
import { DEFAULT_CONSTRAINTS, fmtISO, mondayISO } from './constants'
import { ConstraintsPage } from './ConstraintsPage'
import { ProgramOutputPage } from './ProgramOutputPage'

function nextFreeName(names) {
  let n = 1
  while (names.includes('Program ' + n)) n++
  return 'Program ' + n
}

// Only for the very first mount, before any program has been loaded —
// this is the one place hardcoded defaults belong.
function freshDraft(names) {
  return { id: null, name: nextFreeName(names), ...DEFAULT_CONSTRAINTS, startDate: mondayISO() }
}

export function BuildProgramModule() {
  const { membership } = useAuth()
  const facilityId = membership.facilityId

  const [page, setPage] = useState('constraints') // 'constraints' | 'output'
  const [programs, setPrograms] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState(() => freshDraft([]))
  const [pendingDelete, setPendingDelete] = useState(null) // { id, name, athleteIds, nextName, error }
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')

  const refreshPrograms = useCallback(async () => {
    const list = await api.fetchPrograms(facilityId)
    setPrograms(list)
    return list
  }, [facilityId])

  useEffect(() => {
    let active = true
    refreshPrograms()
      .catch((err) => active && setError(err.message))
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [refreshPrograms])

  function patchDraft(patch) {
    setDraft((d) => ({ ...d, ...patch }))
  }

  async function handleLoadProgram(id, targetPage) {
    setError('')
    try {
      const row = await api.fetchProgram(id)
      setDraft({
        id: row.id,
        name: row.name,
        system: row.system,
        startDate: row.start_date || mondayISO(),
        ...row.constraints,
      })
      if (targetPage) setPage(targetPage)
    } catch (err) {
      setError(err.message)
    }
  }

  // Matches the reference's newProgram(): keeps every current constraint
  // value, only resets id (so Save & build creates a new row instead of
  // updating the one just built) and the name. Duplicate-and-rename, not
  // a blank restart.
  function handleNewProgram() {
    setDraft((d) => ({ ...d, id: null, name: nextFreeName(programs.map((p) => p.name)) }))
    setPage('constraints')
  }

  async function handleSaveAndBuild() {
    setSaving(true)
    setError('')
    try {
      const name = (draft.name || '').trim() || 'Program ' + (programs.length + 1)
      const constraints = {
        sessionLength: draft.sessionLength,
        equipment: draft.equipment,
        days: draft.days,
        skill: draft.skill,
        sport: draft.sport,
      }
      const payload = { name, system: draft.system, constraints, startDate: draft.startDate }
      const row = draft.id ? await api.updateProgram(draft.id, payload) : await api.createProgram(facilityId, payload)
      setDraft((d) => ({ ...d, id: row.id, name: row.name }))
      await refreshPrograms()
      setPage('output')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  // Before deleting: work out who is on the program (their own program, or
  // the default = newest when they have none) to say so.
  async function askDelete(programId) {
    const target = programs.find((p) => p.id === programId)
    if (!target) return
    setError('')
    setNotice('')
    try {
      const roster = await trackerApi.fetchAthletes(facilityId)
      const def = programs[0]?.id
      const athleteIds = roster
        .filter((a) => (a.program_id && programs.some((p) => p.id === a.program_id) ? a.program_id : def) === target.id)
        .map((a) => a.id)
      setPendingDelete({ id: target.id, name: target.name, athleteIds, nextName: programs.find((p) => p.id !== target.id)?.name || '' })
    } catch (err) {
      setError(err.message)
    }
  }

  async function confirmDelete() {
    const { id, name, athleteIds } = pendingDelete
    setDeleting(true)
    try {
      await api.deleteProgram(id)
    } catch (err) {
      setPendingDelete((p) => ({ ...p, error: err.message }))
      setDeleting(false)
      return
    }
    setPendingDelete(null)
    try {
      const list = await refreshPrograms()
      // Deleting some other program leaves what's being set up alone.
      if (draft.id === id) setDraft(freshDraft(list.map((p) => p.name)))
      setPage('constraints')
      setNotice(`Deleted ${name}.`)
      window.scrollTo(0, 0)
      // Floor Log days opened but not logged reload from the new program.
      await floorLogApi.resetUnloggedSessions(athleteIds, fmtISO(new Date()))
    } catch (err) {
      setError(err.message)
    } finally {
      setDeleting(false)
    }
  }

  if (loading) return <p className="sub">Loading programs…</p>

  const count = pendingDelete?.athleteIds.length || 0
  // Shown only beside the program it asks about.
  const deleteConfirmFor = (programId) => pendingDelete && pendingDelete.id === programId && (
    <div className="att-confirm" role="alertdialog" aria-label="Delete program">
      <span>
        Delete <b>{pendingDelete.name}</b>? Its calendar edits are removed
        {count > 0 && pendingDelete.nextName && <> and {count} athlete{count !== 1 ? 's move' : ' moves'} to <b>{pendingDelete.nextName}</b></>}.
        {!pendingDelete.nextName && ' It is your only program, so Floor Log will have none until you build another.'}
        {' '}Logged workouts are kept. This can't be undone.
      </span>
      <span style={{ display: 'flex', gap: 8 }}>
        <button className="btn ghost" type="button" disabled={deleting} onClick={() => setPendingDelete(null)}>Cancel</button>
        <button className="btn primary" type="button" disabled={deleting} onClick={confirmDelete}>{deleting ? 'Deleting…' : 'Delete program'}</button>
      </span>
      {pendingDelete.error && <span className="error-text" role="alert">{pendingDelete.error}</span>}
    </div>
  )

  return (
    <div className="bp-compact">
      {error && <p className="error-text" role="alert">{error}</p>}
      {notice && <p className="att-notice" role="status">✓ {notice}</p>}
      {page === 'output' && (
        <button className="btn ghost" type="button" onClick={() => setPage('constraints')} style={{ marginBottom: 6 }}>
          Edit constraints
        </button>
      )}
      {page === 'constraints' ? (
        <ConstraintsPage
          key={draft.id || 'new'}
          draft={draft}
          onPatch={patchDraft}
          programs={programs}
          onOpenProgram={(id) => handleLoadProgram(id, 'output')}
          onEditProgram={(id) => handleLoadProgram(id, 'constraints')}
          onSaveAndBuild={handleSaveAndBuild}
          saving={saving}
          onDelete={askDelete}
          deleteConfirmFor={deleteConfirmFor}
        />
      ) : (
        <ProgramOutputPage
          facilityId={facilityId}
          draft={draft}
          onPatch={patchDraft}
          programs={programs}
          onLoadProgram={(id) => handleLoadProgram(id, 'output')}
          onNewProgram={handleNewProgram}
          onDelete={askDelete}
          deleteConfirm={deleteConfirmFor(draft.id)}
          onSaveStartDate={async (startDate) => {
            patchDraft({ startDate })
            if (draft.id) {
              await api.updateProgram(draft.id, {
                name: draft.name, system: draft.system,
                constraints: { sessionLength: draft.sessionLength, equipment: draft.equipment, days: draft.days, skill: draft.skill, sport: draft.sport },
                startDate,
              })
            }
          }}
        />
      )}
    </div>
  )
}

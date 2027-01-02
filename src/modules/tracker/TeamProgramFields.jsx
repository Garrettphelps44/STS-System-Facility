import { NEW_TEAM } from './teamChoice'

// Optional program and Attendance team for athletes being added.
export function TeamProgramFields({ teams, programs, value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch })
  return (
    <>
      <div style={{ display: 'flex', gap: 10 }}>
        {programs.length > 0 && (
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <span className="lab">Program (optional)</span>
            <select value={value.programId} onChange={(e) => set({ programId: e.target.value })}>
              <option value="">Set later</option>
              {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <label className="field" style={{ flex: 1, minWidth: 0 }}>
          <span className="lab">Team (optional)</span>
          <select value={value.teamId} onChange={(e) => set({ teamId: e.target.value })}>
            <option value="">No team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value={NEW_TEAM}>+ New team…</option>
          </select>
        </label>
      </div>
      {value.teamId === NEW_TEAM && (
        <label className="field">
          <span className="lab">New team name</span>
          <input placeholder="e.g. Varsity Football" value={value.newTeam} onChange={(e) => set({ newTeam: e.target.value })} />
        </label>
      )}
    </>
  )
}

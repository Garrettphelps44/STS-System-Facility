export const NEW_TEAM = '__new'
export const NO_ASSIGNMENT = { programId: '', teamId: '', newTeam: '' }

// "+ New team…" picked but not named yet.
export const needsTeamName = (v) => v.teamId === NEW_TEAM && !v.newTeam.trim()

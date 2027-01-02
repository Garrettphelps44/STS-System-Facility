// An athlete's program is the one the coach set (athletes.program_id).
// There is no default: '' until someone picks one, or if it was deleted.
export function athleteProgramId(athlete, programs) {
  const id = athlete?.program_id
  return id && programs.some((p) => p.id === id) ? id : ''
}

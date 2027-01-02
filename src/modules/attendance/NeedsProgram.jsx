// Athletes nobody has put on a program yet — new sign-ups included, even
// before they're on a team. Picking one takes them off the list.
export function NeedsProgram({ athletes, programs, teams, programOf, onSetProgram, onAddToTeam }) {
  const waiting = athletes.filter((a) => !programOf(a))
  if (!programs.length || !waiting.length) return null
  return (
    <section className="panel att-needs" aria-label="Athletes with no program">
      <p className="eyebrow">Needs a program · {waiting.length}</p>
      <ul>
        {waiting.map((a) => {
          const on = teams.filter((t) => t.members.includes(a.id))
          return (
            <li key={a.id}>
              <span className="att-needs-name">{a.name}</span>
              {on.length > 0 ? <span className="sub">{on.map((t) => t.name).join(', ')}</span> : teams.length > 0 && (
                <select className="att-program" aria-label={`Add ${a.name} to a team`} value="" onChange={(e) => e.target.value && onAddToTeam(a, e.target.value)}>
                  <option value="">Add to team…</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
              <select className="att-program" aria-label={`${a.name}'s program`} value="" onChange={(e) => e.target.value && onSetProgram(a, e.target.value)}>
                <option value="">Choose program…</option>
                {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

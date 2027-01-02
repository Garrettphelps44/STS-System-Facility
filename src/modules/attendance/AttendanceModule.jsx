import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as trackerApi from '../tracker/trackerApi'
import * as buildProgramApi from '../build-program/buildProgramApi'
import * as floorLogApi from '../floor-log/floorLogApi'
import * as api from './attendanceApi'
import {
  addDaysISO, dateTotal, dispDate, findAthleteByName,
  forTeam, presentCount, todayISO, weekLabel, weekStart,
} from './attendanceStats'
import { RollCallModal } from './RollCallModal'
import { ReportModal } from './ReportModal'
import { NeedsProgram } from './NeedsProgram'
import { athleteProgramId } from '../build-program/athleteProgram'

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
function parseDay(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).getDay()
}

export function AttendanceModule() {
  const { membership } = useAuth()
  const facilityId = membership.facilityId

  const [athletes, setAthletes] = useState([])
  const [teams, setTeams] = useState([])
  const [programs, setPrograms] = useState([]) // newest first
  const [teamProgram, setTeamProgram] = useState(null) // { teamId, programId } waiting on Apply
  const [notice, setNotice] = useState('')
  const [records, setRecords] = useState([])
  // The grid shows one whole week at a time — all 7 days, Sunday to
  // Saturday — starting on the current week, so roll can be taken on any
  // day with one tap (no "+ Date" first). Older weeks aren't deleted or
  // hidden from any stats — only from the grid; ◀ ▶ step a week at a time
  // and "Go to date" jumps to any week.
  const [viewWeek, setViewWeek] = useState(() => weekStart(todayISO()))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [rollCall, setRollCall] = useState(null) // { teamId, date }
  const [reportTeamId, setReportTeamId] = useState(null)
  const [showDatePicker, setShowDatePicker] = useState(false)
  const [datePickerValue, setDatePickerValue] = useState('')

  const refreshTeams = useCallback(async () => setTeams(await api.fetchTeams(facilityId)), [facilityId])
  const refreshAthletes = useCallback(async () => setAthletes(await trackerApi.fetchAthletes(facilityId)), [facilityId])
  const refreshRecords = useCallback(async () => setRecords(await api.fetchAttendance(facilityId)), [facilityId])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const [a, t, r, p] = await Promise.all([
          trackerApi.fetchAthletes(facilityId),
          api.fetchTeams(facilityId),
          api.fetchAttendance(facilityId),
          buildProgramApi.fetchPrograms(facilityId),
        ])
        if (!active) return
        setAthletes(a)
        setPrograms(p)
        setTeams(t)
        setRecords(r)
      } catch (err) {
        if (active) setError(err.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [facilityId])

  const cols = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysISO(viewWeek, i)), [viewWeek])
  const markedDates = useMemo(() => new Set(records.map((r) => r.date)), [records])
  const today = todayISO()
  const thisWeek = weekStart(today)

  // ---------- status mutations (optimistic — a coach is standing there waiting) ----------

  // A mark belongs to one team, so an athlete on two teams has separate
  // marks per team for the same day — every status write carries the team.
  function applyLocalStatus(teamId, athleteId, date, status) {
    setRecords((cur) => {
      const rest = cur.filter((r) => !(r.team_id === teamId && r.athlete_id === athleteId && r.date === date))
      return status ? [...rest, { athlete_id: athleteId, team_id: teamId, date, status }] : rest
    })
  }

  async function handleSetStatus(teamId, athleteId, date, status) {
    applyLocalStatus(teamId, athleteId, date, status)
    try {
      await api.setStatus(facilityId, teamId, athleteId, date, status)
    } catch (err) {
      setError(err.message)
      refreshRecords()
    }
  }

  async function handleBulkSetStatus(teamId, athleteIds, date, status) {
    setRecords((cur) => {
      const rest = cur.filter((r) => !(r.team_id === teamId && r.date === date && athleteIds.includes(r.athlete_id)))
      return [...rest, ...athleteIds.map((athlete_id) => ({ athlete_id, team_id: teamId, date, status }))]
    })
    try {
      await api.bulkSetStatus(facilityId, teamId, athleteIds, date, status)
    } catch (err) {
      setError(err.message)
      refreshRecords()
    }
  }

  async function handleClearCell(teamId, athleteIds, date) {
    setRecords((cur) => cur.filter((r) => !(r.team_id === teamId && r.date === date && athleteIds.includes(r.athlete_id))))
    try {
      await api.clearCell(teamId, athleteIds, date)
    } catch (err) {
      setError(err.message)
      refreshRecords()
    }
  }

  // ---------- programs ----------

  // Same rule as Floor Log: the program a coach set, else '' (not set).
  const programOf = useCallback((a) => athleteProgramId(a, programs), [programs])
  const programName = (id) => programs.find((p) => p.id === id)?.name || 'that program'

  // The team's program when every member is on the same one, else ''.
  // `label` says why it's '' — empty team, nobody set, or mixed.
  function teamProgramOf(team) {
    const ids = [...new Set(team.members.map((id) => athletes.find((a) => a.id === id)).filter(Boolean).map(programOf))]
    if (!ids.length) return { id: '', label: 'No athletes yet' }
    if (ids.length > 1) return { id: '', label: 'Mixed programs — set all…' }
    return { id: ids[0], label: 'Program not set — choose…' }
  }

  // Writes program_id. Upcoming Floor Log sessions not logged yet re-seed
  // from the new program; logged ones are kept as logged.
  async function assignProgram(athleteIds, programId, who) {
    const targets = athleteIds.filter((id) => athletes.find((a) => a.id === id)?.program_id !== programId)
    setError('')
    setNotice('')
    try {
      await trackerApi.setAthletesProgram(targets, programId)
      const { kept } = await floorLogApi.resetUnloggedSessions(targets, todayISO())
      await refreshAthletes()
      const keptNames = kept.map((id) => athletes.find((a) => a.id === id)?.name).filter(Boolean)
      setNotice(`${who} → ${programName(programId)}.` + (keptNames.length
        ? ` Already logged today: ${keptNames.join(', ')} — that session stays as logged; the new program starts with their next one.`
        : ''))
    } catch (err) {
      setError(err.message)
      refreshAthletes()
      throw err
    }
  }

  async function applyTeamProgram() {
    const team = teams.find((t) => t.id === teamProgram?.teamId)
    if (!team) return setTeamProgram(null)
    const ids = team.members.filter((id) => athletes.some((a) => a.id === id))
    try {
      await assignProgram(ids, teamProgram.programId, `${team.name} (${ids.length} athlete${ids.length !== 1 ? 's' : ''})`)
    } catch { /* shown above */ }
    setTeamProgram(null)
  }

  // ---------- team / roster mutations ----------

  async function handleAddTeam() {
    const name = window.prompt('New team name:')
    if (!name || !name.trim()) return
    try {
      await api.addTeam(facilityId, name.trim())
      await refreshTeams()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleRenameTeam(team) {
    const name = window.prompt('Team name:', team.name)
    if (name === null || !name.trim()) return
    try {
      await api.renameTeam(team.id, name.trim())
      await refreshTeams()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleDeleteTeam(team) {
    if (!window.confirm(`Delete the "${team.name}" team grouping? Athletes and their attendance history are kept.`)) return
    try {
      await api.deleteTeam(team.id)
      await refreshTeams()
    } catch (err) {
      setError(err.message)
    }
  }

  // `height` ({ heightFeet, heightInches } or null) is only ever passed for a
  // single player. A brand-new athlete is created with it; a name matching an
  // existing roster athlete gets their roster height updated instead — but
  // only if something was actually entered, so leaving the boxes blank never
  // wipes a height that's already saved.
  async function handleAddPlayers(team, names, height) {
    for (const name of names) {
      let a = findAthleteByName(athletes, name)
      if (!a) {
        a = await trackerApi.addAthlete(facilityId, { name, heightFeet: height?.heightFeet, heightInches: height?.heightInches })
        await api.addTeamMember(facilityId, team.id, a.id)
      } else {
        await api.addTeamMember(facilityId, team.id, a.id)
        const entered = height && (height.heightFeet != null || height.heightInches != null)
        if (entered && (a.height_feet !== height.heightFeet || a.height_inches !== height.heightInches)) {
          await trackerApi.updateAthlete(a.id, { height_feet: height.heightFeet, height_inches: height.heightInches })
        }
      }
    }
    await Promise.all([refreshAthletes(), refreshTeams()])
  }

  async function handleAddToTeam(athlete, teamId) {
    setError('')
    try {
      await api.addTeamMember(facilityId, teamId, athlete.id)
      await refreshTeams()
    } catch (err) {
      setError(err.message)
    }
  }

  // Edits the athlete's Roster height straight from the roll call — blank
  // boxes (null) clear it, same as editing in Roster.
  async function handleUpdateHeight(athleteId, { heightFeet, heightInches }) {
    await trackerApi.updateAthlete(athleteId, { height_feet: heightFeet, height_inches: heightInches })
    await refreshAthletes()
  }

  async function handleRemoveMember(team, athleteId) {
    try {
      await api.removeTeamMember(team.id, athleteId)
      await refreshTeams()
    } catch (err) {
      setError(err.message)
    }
  }

  // ---------- dates ----------

  function handleOpenGoToDate() {
    setDatePickerValue(viewWeek === thisWeek ? today : viewWeek)
    setShowDatePicker(true)
  }

  function handleConfirmGoToDate() {
    if (datePickerValue) setViewWeek(weekStart(datePickerValue))
    setShowDatePicker(false)
  }

  async function handleDeleteDate(date) {
    if (!window.confirm(`Delete date ${dispDate(date)} for every team?`)) return
    try {
      await api.deleteDate(facilityId, date)
      await refreshRecords()
    } catch (err) {
      setError(err.message)
    }
  }

  if (loading) return <p className="sub">Loading attendance…</p>

  const rollCallTeam = rollCall ? teams.find((t) => t.id === rollCall.teamId) : null
  const reportTeam = reportTeamId ? teams.find((t) => t.id === reportTeamId) : null

  return (
    <div>
      <h2>Attendance</h2>
      <p className="sub">Tap a cell to take roll for that team and day.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
      {notice && (
        <p className="att-notice" role="status">
          ✓ {notice}
          <button className="tdb-collapse" type="button" onClick={() => setNotice('')} aria-label="Dismiss">✕</button>
        </p>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
        <button className="btn ghost" type="button" onClick={handleAddTeam}>+ Team</button>
        <button className="btn ghost" type="button" onClick={handleOpenGoToDate}>Go to date</button>
      </div>

      {showDatePicker && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-panel" style={{ maxWidth: 340, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input type="date" value={datePickerValue} onChange={(e) => setDatePickerValue(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn ghost" type="button" onClick={() => setShowDatePicker(false)}>Cancel</button>
              <button className="btn primary" type="button" onClick={handleConfirmGoToDate}>Go to week</button>
            </div>
          </div>
        </div>
      )}

      {teams.length === 0 && <p className="sub">No teams yet — add one to start taking roll.</p>}

      {teams.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <button className="btn ghost" type="button" style={{ padding: '6px 12px' }} onClick={() => setViewWeek(addDaysISO(viewWeek, -7))} aria-label="Previous week" title="Previous week">◀</button>
          <strong style={{ minWidth: 150, textAlign: 'center' }}>Week of {weekLabel(viewWeek)}</strong>
          <button className="btn ghost" type="button" style={{ padding: '6px 12px' }} onClick={() => setViewWeek(addDaysISO(viewWeek, 7))} aria-label="Next week" title="Next week">▶</button>
          {viewWeek === thisWeek
            ? <span className="sub" style={{ margin: 0 }}>This week</span>
            : <button className="btn ghost" type="button" style={{ padding: '6px 12px' }} onClick={() => setViewWeek(thisWeek)}>This week</button>}
        </div>
      )}

      <NeedsProgram
        athletes={athletes}
        programs={programs}
        teams={teams}
        programOf={programOf}
        onSetProgram={(a, programId) => assignProgram([a.id], programId, a.name).catch(() => {})}
        onAddToTeam={handleAddToTeam}
      />

      {teamProgram && (() => {
        const team = teams.find((t) => t.id === teamProgram.teamId)
        const n = team ? team.members.filter((id) => athletes.some((a) => a.id === id)).length : 0
        return (
          <div className="att-confirm" role="alertdialog" aria-label="Change team program">
            <span>Put all <b>{n}</b> {team?.name} athlete{n !== 1 ? 's' : ''} on <b>{programName(teamProgram.programId)}</b>?</span>
            <span style={{ display: 'flex', gap: 8 }}>
              <button className="btn ghost" type="button" onClick={() => setTeamProgram(null)}>Cancel</button>
              <button className="btn primary" type="button" onClick={applyTeamProgram}>Apply to team</button>
            </span>
          </div>
        )
      })()}

      {teams.length > 0 && (
        <div className="panel" style={{ overflowX: 'auto' }}>
          <table className="table-compact">
            <thead>
              <tr>
                <th>Team</th>
                {cols.map((d) => (
                  <th key={d} style={d === today ? { color: 'var(--green)' } : undefined} aria-current={d === today ? 'date' : undefined}>
                    <span style={{ display: 'block', fontSize: 11, letterSpacing: '.06em' }}>{WEEKDAYS[parseDay(d)]}{d === today ? ' · TODAY' : ''}</span>
                    {dispDate(d)}
                    {/* Deleting a day only means something once it has marks. */}
                    {markedDates.has(d) && (
                      <button className="btn ghost" style={{ padding: '2px 5px', marginLeft: 4 }} type="button" onClick={() => handleDeleteDate(d)} aria-label={`Delete ${d}`} title="Delete this day's marks for every team">✕</button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {teams.map((team) => {
                const teamRecords = forTeam(records, team.id)
                return (
                <tr key={team.id}>
                  <th>
                    <button className="btn ghost" type="button" onClick={() => handleRenameTeam(team)}>{team.name}</button>
                    <button className="btn ghost" style={{ padding: '4px 6px' }} type="button" onClick={() => setReportTeamId(team.id)} aria-label={`${team.name} report`}>📊</button>
                    <button className="btn ghost" style={{ padding: '4px 6px' }} type="button" onClick={() => handleDeleteTeam(team)} aria-label={`Delete ${team.name}`}>✕</button>
                    {programs.length > 0 && (
                      <select
                        className="att-program"
                        aria-label={`${team.name} program`}
                        title="Assign one program to everyone on this team"
                        disabled={!team.members.length}
                        value={teamProgram?.teamId === team.id ? teamProgram.programId : teamProgramOf(team).id}
                        onChange={(e) => e.target.value && setTeamProgram({ teamId: team.id, programId: e.target.value })}
                      >
                        {!teamProgramOf(team).id && <option value="">{teamProgramOf(team).label}</option>}
                        {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    )}
                  </th>
                  {cols.map((d) => {
                    const cnt = presentCount(teamRecords, team.members, d)
                    return (
                      <td key={d}>
                        <button className="btn" type="button" onClick={() => setRollCall({ teamId: team.id, date: d })}>
                          {cnt === null ? '+' : cnt}
                        </button>
                      </td>
                    )
                  })}
                </tr>
                )
              })}
              <tr>
                <th>Total</th>
                {cols.map((d) => (
                  <td key={d}>{dateTotal(records, teams, d)}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {rollCallTeam && (
        <RollCallModal
          team={rollCallTeam}
          date={rollCall.date}
          athletes={athletes}
          records={forTeam(records, rollCallTeam.id)}
          onClose={() => setRollCall(null)}
          onSetStatus={(athleteId, date, status) => handleSetStatus(rollCallTeam.id, athleteId, date, status)}
          onBulkSetStatus={(athleteIds, date, status) => handleBulkSetStatus(rollCallTeam.id, athleteIds, date, status)}
          onClearCell={(athleteIds, date) => handleClearCell(rollCallTeam.id, athleteIds, date)}
          onAddPlayers={(names, height) => handleAddPlayers(rollCallTeam, names, height)}
          onRemoveMember={(athleteId) => handleRemoveMember(rollCallTeam, athleteId)}
          onUpdateHeight={handleUpdateHeight}
          programs={programs}
          programOf={programOf}
          onSetProgram={(a, programId) => assignProgram([a.id], programId, a.name)}
        />
      )}

      {reportTeam && (
        <ReportModal team={reportTeam} athletes={athletes} records={forTeam(records, reportTeam.id)} onClose={() => setReportTeamId(null)} />
      )}
    </div>
  )
}

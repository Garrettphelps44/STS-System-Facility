import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import * as api from './trackerApi'
import * as attendanceApi from '../attendance/attendanceApi'
import { Roster } from './Roster'
import { TestDatabase } from './TestDatabase'
import { Leaderboards } from './Leaderboards'
import { BulkInviteModal } from './BulkInviteModal'

const SUBTABS = [
  { key: 'roster', label: 'Roster' },
  { key: 'db', label: 'Test Database' },
  { key: 'dash', label: 'Leaderboards' },
]

// The Sport/Sex filter bar sits above all three subtabs (same structural
// placement as the old #trackFilterBar) and scopes all three, including
// Roster — a coach filtered to one sport only sees/adds/edits that sport's
// athletes; switching back to "All sports" shows everyone again.
export function TrackerModule() {
  const { membership } = useAuth()
  const facilityId = membership.facilityId

  const [subtab, setSubtab] = useState('roster')
  const [athletes, setAthletes] = useState([])
  const [metrics, setMetrics] = useState([])
  const [entries, setEntries] = useState([])
  const [filter, setFilter] = useState({ sport: '', sex: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [teams, setTeams] = useState([]) // for mass upload and bulk invite
  const [inviting, setInviting] = useState(false)

  // Not part of the main load: the roster works without teams.
  useEffect(() => {
    let active = true
    attendanceApi.fetchTeams(facilityId).then((t) => active && setTeams(t)).catch(() => {})
    return () => { active = false }
  }, [facilityId])

  const refreshAthletes = useCallback(async () => setAthletes(await api.fetchAthletes(facilityId)), [facilityId])
  const refreshMetrics = useCallback(async () => setMetrics(await api.fetchMetrics(facilityId)), [facilityId])
  const refreshEntries = useCallback(async () => setEntries(await api.fetchEntries(facilityId)), [facilityId])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      try {
        const [a, m, e] = await Promise.all([
          api.fetchAthletes(facilityId),
          api.ensureDefaultMetrics(facilityId),
          api.fetchEntries(facilityId),
        ])
        if (!active) return
        setAthletes(a)
        setMetrics(m)
        setEntries(e)
      } catch (err) {
        if (active) setError(err.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => {
      active = false
    }
  }, [facilityId])

  const sports = useMemo(
    () => [...new Set(athletes.map((a) => (a.sport || '').trim()).filter(Boolean))].sort(),
    [athletes]
  )

  const filteredAthletes = useMemo(
    () =>
      athletes.filter(
        (a) => (!filter.sport || a.sport === filter.sport) && (!filter.sex || a.sex === filter.sex)
      ),
    [athletes, filter]
  )

  // Returns the message the Roster shows afterwards. Once the athletes are
  // saved nothing here throws — a retry would add them twice.
  async function handleUpload(names, { sport, teamId }) {
    const added = await api.addAthletes(facilityId, names, { sport })
    let message = `Added ${added.length} athlete${added.length !== 1 ? 's' : ''}.`
    if (teamId) {
      const team = teams.find((t) => t.id === teamId)?.name || 'the team'
      try {
        await attendanceApi.addTeamMembers(facilityId, teamId, added.map((a) => a.id))
        message = `Added ${added.length} athlete${added.length !== 1 ? 's' : ''} to the roster and ${team}.`
      } catch (err) {
        message += ` They could not be put on ${team} (${err.message}) — add them from Attendance.`
      }
    }
    setFilter({ sport: '', sex: '' }) // so the new names aren't filtered out of view
    try {
      await refreshAthletes()
    } catch {
      message += ' Reload the page to see them.'
    }
    return message
  }

  if (loading) return <p className="sub">Loading roster…</p>
  if (error) return <p className="error-text" role="alert">{error}</p>

  return (
    <div>
      <p className="eyebrow">Tracker</p>
      <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        {SUBTABS.map((t) => (
          <button className="btn" key={t.key} type="button" aria-current={t.key === subtab} onClick={() => setSubtab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {(() => {
        const filterFields = (sportLabel = 'View') => (
          <>
            <label className="field" style={{ marginBottom: 0 }}>
              <span className="lab">{sportLabel}</span>
              <select value={filter.sport} onChange={(e) => setFilter((f) => ({ ...f, sport: e.target.value }))}>
                <option value="">All sports</option>
                {sports.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              <span className="lab">Sex</span>
              <select value={filter.sex} onChange={(e) => setFilter((f) => ({ ...f, sex: e.target.value }))}>
                <option value="">All athletes</option>
                <option value="M">Male</option>
                <option value="F">Female</option>
              </select>
            </label>
          </>
        )

        // Test Database has no separate View container: its Sport/Sex
        // pickers (load a whole group into the grid) sit in its own
        // athlete-search row instead.
        if (subtab === 'db') return null

        if (subtab !== 'roster') {
          return (
            <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 16 }}>
              {filterFields()}
              <span className="sub">
                {filter.sport || filter.sex
                  ? `Showing ${filteredAthletes.length} of ${athletes.length}`
                  : `${athletes.length} athlete${athletes.length !== 1 ? 's' : ''}`}
              </span>
            </div>
          )
        }

        // Roster: the Sport/Sex filters sit in Roster's own one-line toolbar,
        // next to the athlete search.
        return (
          <Roster
            athletes={filteredAthletes}
            totalCount={athletes.length}
            filterFields={filterFields()}
            existingNames={athletes.map((a) => a.name)}
            sports={sports}
            teams={teams}
            onUpload={handleUpload}
            onInvite={() => setInviting(true)}
            onAdd={async (input) => {
              await api.addAthlete(facilityId, input)
              await refreshAthletes()
            }}
            onUpdate={async (id, patch) => {
              await api.updateAthlete(id, patch)
              await refreshAthletes()
            }}
            onDelete={async (id) => {
              await api.deleteAthlete(id)
              await Promise.all([refreshAthletes(), refreshEntries()])
            }}
          />
        )
      })()}

      {inviting && (
        <BulkInviteModal
          facilityId={facilityId}
          facilityName={membership.facilityName}
          athletes={athletes}
          teams={teams}
          onClose={() => setInviting(false)}
        />
      )}

      {subtab === 'db' && (
        <TestDatabase
          groupFields={(
            <>
              <label className="field" style={{ marginBottom: 0 }}>
                <span className="lab">Sport</span>
                <select value={filter.sport} onChange={(e) => setFilter((f) => ({ ...f, sport: e.target.value }))}>
                  <option value="">—</option>
                  {sports.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="field" style={{ marginBottom: 0 }}>
                <span className="lab">Sex</span>
                <select value={filter.sex} onChange={(e) => setFilter((f) => ({ ...f, sex: e.target.value }))}>
                  <option value="">—</option>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
              </label>
            </>
          )}
          athletes={filteredAthletes}
          allAthletes={athletes}
          filterActive={!!(filter.sport || filter.sex)}
          filterKey={`${filter.sport}|${filter.sex}`}
          metrics={metrics}
          entries={entries}
          onUpsertEntry={async (input) => {
            await api.upsertEntry(facilityId, input)
            await refreshEntries()
          }}
          onAddMetric={async (input) => {
            await api.addMetric(facilityId, input)
            await refreshMetrics()
          }}
          onDeactivateMetric={async (id) => {
            await api.deactivateMetric(id)
            await refreshMetrics()
          }}
        />
      )}

      {subtab === 'dash' && <Leaderboards athletes={filteredAthletes} metrics={metrics} entries={entries} />}
    </div>
  )
}

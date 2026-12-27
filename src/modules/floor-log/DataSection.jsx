import { useEffect, useState } from 'react'
import * as trackerApi from '../tracker/trackerApi'
import { flyMPH } from '../tracker/metrics'
import { RecordDataModal } from './RecordDataModal'

// Section 1 of a Floor Log session: tapping anywhere on the row (like the
// other sections) opens "Record data"; what this athlete has recorded for
// the date shows underneath. `active` is false
// while another tab is up — numbers may change there, so re-read on return.
export function DataSection({ number, facilityId, athlete, date, coach, active }) {
  const [metrics, setMetrics] = useState([])
  const [entries, setEntries] = useState([])
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!active) return
    let live = true
    async function load() {
      let list = await trackerApi.fetchMetrics(facilityId)
      // A brand-new facility has none until the Tracker seeds them.
      if (!list.length && coach) list = await trackerApi.ensureDefaultMetrics(facilityId)
      const rows = await trackerApi.fetchDayEntries(athlete.id, date)
      if (!live) return
      setMetrics(list.filter((m) => m.active !== false))
      setEntries(rows)
      setError('')
    }
    load().catch((err) => live && setError(err.message))
    return () => { live = false }
  }, [facilityId, athlete.id, date, coach, active])

  async function save(metricKey, value) {
    await trackerApi.saveDailyEntry(facilityId, { athleteId: athlete.id, metricKey, date, value })
    setEntries((cur) => [...cur.filter((e) => e.metric_key !== metricKey), { metric_key: metricKey, value, source: 'daily' }])
    setOpen(false)
  }

  async function remove(metricKey) {
    await trackerApi.deleteDailyEntry({ athleteId: athlete.id, metricKey, date })
    setEntries((cur) => cur.filter((e) => e.metric_key !== metricKey))
    setOpen(false)
  }

  const recorded = metrics
    .map((m) => ({ m, e: entries.find((x) => x.metric_key === m.key) }))
    .filter((x) => x.e)

  return (
    <div className="panel fl-section">
      <button className="fl-head fl-toggle" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="fl-num">{number}</span>
        <span className="fl-title">Data</span>
        <span className="sub fl-note">{recorded.length ? `${recorded.length} recorded` : 'Tap to record'}</span>
        <span className="fl-chevron" aria-hidden="true">+</span>
      </button>
      {error && <p className="error-text" role="alert">{error}</p>}
      {recorded.length > 0 && (
        <ul className="fl-data-list">
          {recorded.map(({ m, e }) => {
            const mph = m.key === 'fly' ? flyMPH(e.value) : null
            return (
              <li key={m.key}>
                <span className="sub">{m.label}</span>{' '}
                <b>{Number(e.value)}{m.unit ? ` ${m.unit}` : ''}</b>
                {mph != null && <span className="sub"> · {mph.toFixed(2)} mph</span>}
                {e.source === 'test' && <span className="sub"> · test</span>}
              </li>
            )
          })}
        </ul>
      )}
      {open && (
        <RecordDataModal
          athleteName={athlete.name}
          date={date}
          metrics={metrics}
          entries={entries}
          onSave={save}
          onRemove={coach ? remove : undefined}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

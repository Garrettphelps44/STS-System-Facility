import { TrainingLoadChart } from './TrainingLoadChart'
import { DailyTracking } from './DailyTracking'

function StatCard({ label, value }) {
  return (
    <div className="stat-card" style={{ minWidth: '130px' }}>
      <div className="eyebrow stat-card-label" style={{ fontSize: '10.5px', marginBottom: 4 }}>{label}</div>
      <div className="stat-card-value" style={{ fontSize: '24px', fontWeight: 900 }}>{value}</div>
    </div>
  )
}

const DIR_COLOR = { up: 'var(--green)', down: 'var(--gold)', flat: 'var(--muted)' }

// '2026-11-03' → '11/3/2026', read as a calendar date (no timezone shift).
const fmtDay = (iso) => { const [y, m, d] = iso.split('-'); return `${Number(m)}/${Number(d)}/${y}` }
export function rangeLabel(range) {
  if (!range) return ''
  if (range.from && range.to) return `${fmtDay(range.from)} – ${fmtDay(range.to)}`
  return range.from ? `From ${fmtDay(range.from)}` : `Through ${fmtDay(range.to)}`
}

// Single continuous page, written for a parent reading it — plain
// language over coach jargon, except the training-load chart, which names
// PSC (planned) / ASC (actual) at Garrett's call. Reused as-is by both the
// authenticated in-app view and the anonymous share-link view.
export function ReportCard({ report, onPrint, onShare, shareUrl }) {
  const { name, sport, sex, generated, tests, attendance, program, trainingLoad, range, history, daily, assessment, branding } = report
  const rangeText = rangeLabel(range)
  // Step 4: the facility's own name/logo, not STS's — this is what a
  // parent or sport coach opening a share link should see. Falls back to
  // STS only if a facility somehow has no branding row (shouldn't happen,
  // create_facility() seeds one — see 0008_facility_branding.sql).
  const displayName = branding?.displayName || 'Strength Through Systems'
  const logoUrl = branding?.logoUrl || '/logo-s.png'

  const athleteInfo = [sport, sex === 'M' ? 'Male' : sex === 'F' ? 'Female' : ''].filter(Boolean).join(', ')

  return (
    <div style={{ maxWidth: 860 }}>
      {/* Print/PDF only: facility + player + info + date, one line —
          replaces the two screen blocks below, which print hides. */}
      <div
        className="print-only"
        style={{ borderBottom: '2px solid var(--green)', paddingBottom: 10, marginBottom: 14, alignItems: 'baseline', gap: 8, flexWrap: 'nowrap', whiteSpace: 'nowrap' }}
      >
        <strong>{displayName}</strong>
        <span className="sub" style={{ margin: 0 }}>&nbsp;·&nbsp;</span>
        <strong>{name}</strong>
        {athleteInfo && <span className="sub" style={{ margin: 0 }}>&nbsp;·&nbsp;{athleteInfo}</span>}
        {rangeText && <span className="sub" style={{ margin: 0 }}>&nbsp;·&nbsp;{rangeText}</span>}
        <span className="sub" style={{ margin: 0 }}>&nbsp;·&nbsp;Generated {new Date(generated).toLocaleDateString()}</span>
      </div>

      <div className="brandbar no-print" style={{ borderBottom: `2px solid var(--green)`, paddingBottom: 14, marginBottom: 18 }}>
        <div className="brandbar-left">
          <img className="logo-s" src={logoUrl} alt={`${displayName} logo`} />
          <div>
            <div className="name">{displayName}</div>
            <div className="sub" style={{ margin: 0 }}>Athlete Report</div>
          </div>
        </div>
      </div>

      <div className="panel no-print">
        <p className="eyebrow">{athleteInfo || 'Athlete'}</p>
        <h2>{name}</h2>
        <p className="sub">{rangeText ? `${rangeText} · ` : ''}Generated {new Date(generated).toLocaleDateString()}</p>
      </div>

      <div className="panel">
        <p className="eyebrow">Summary</p>
        <div className="report-summary-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '24px' }}>
          <StatCard label="Tests logged" value={tests ? tests.count : 0} />
          <StatCard label="Attendance" value={attendance ? `${attendance.pct}%` : '—'} />
          <StatCard label="Training consistency" value={program?.adherence != null ? `${program.adherence}%` : '—'} />
          <StatCard label="Workouts completed" value={program ? program.sessions : '—'} />
          <StatCard label="Current strength benchmark" value={assessment ? assessment.psc.toFixed(1) : '—'} />
        </div>
      </div>

      <div className="panel">
        <p className="eyebrow">Testing — Personal Bests &amp; Trend</p>
        {tests ? (
          <>
            <table>
              <thead>
                <tr><th>Test</th><th>Latest</th><th>Best</th><th>Change</th></tr>
              </thead>
              <tbody>
                {tests.rows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.label}</td>
                    <td>{r.latest}</td>
                    <td>{r.best}</td>
                    <td style={{ color: DIR_COLOR[r.dir], fontWeight: 800 }}>{r.change}{r.unit && r.change !== '—' ? ' ' + r.unit : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="sub" style={{ marginTop: 10, marginBottom: 0 }}>{tests.count} test date{tests.count !== 1 ? 's' : ''} · {tests.first} → {tests.last}</p>
          </>
        ) : (
          <p className="sub">{range ? 'No tests in this date range.' : 'No test data recorded yet.'}</p>
        )}
      </div>

      {daily?.length > 0 && <DailyTracking rows={daily} />}

      <div className="panel">
        <p className="eyebrow">Training Load — {rangeText || 'Last 30 Days'}</p>
        {trainingLoad.length ? (
          <TrainingLoadChart data={trainingLoad} />
        ) : (
          <p className="sub">{range ? 'No training sessions in this date range.' : 'No training sessions in the last 30 days.'}</p>
        )}
      </div>

      <div className="panel no-print">
        <p className="eyebrow">Attendance</p>
        {attendance ? (
          <div style={{ display: 'flex', gap: '24px' }}>
            <StatCard label="Rate" value={`${attendance.pct}%`} />
            <StatCard label="Attended" value={attendance.attended} />
            <StatCard label="Sessions" value={attendance.sessions} />
          </div>
        ) : (
          <p className="sub">{range ? 'No attendance marks in this date range.' : 'Not on any attendance roster yet.'}</p>
        )}
      </div>

      {history && (
        <div className="panel">
          <p className="eyebrow">Full Test History</p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Date</th>{history.cols.map((c) => <th key={c}>{c}</th>)}</tr>
              </thead>
              <tbody>
                {history.rows.map((r) => (
                  <tr key={r.date}>
                    <td>{r.date}</td>
                    {r.cells.map((c, i) => <td key={i}>{c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="no-print" style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
        {onPrint && <button className="btn ghost" type="button" onClick={onPrint}>Print / Save PDF</button>}
        {onShare && <button className="btn primary" type="button" onClick={onShare}>Share link</button>}
      </div>
      {shareUrl && (
        <div className="no-print" style={{ marginTop: '8px' }}>
          <input readOnly value={shareUrl} onClick={(e) => e.target.select()} style={{ width: '100%' }} />
        </div>
      )}
    </div>
  )
}

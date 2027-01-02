// Daily numbers on the report: one small chart per metric of its weekly
// averages (computeDailySection). One series each, so no legend — the
// card's title names it, and the first and latest weeks are written out.
const W = 260
const H = 80
const PAD = 8

const shortDay = (iso) => { const [, m, d] = iso.split('-'); return `${Number(m)}/${Number(d)}` }
const COLOR = { up: 'var(--green)', down: 'var(--gold)', flat: 'var(--muted)' }

export function Chart({ row, pointTitle }) {
  const { weeks, digits, unit, label } = row
  const times = weeks.map((w) => Date.parse(w.week))
  const values = weeks.map((w) => w.avg)
  const t0 = times[0]
  const span = times[times.length - 1] - t0
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  // Spaced by date, so a skipped week reads as a gap in time.
  const x = (i) => (span ? PAD + ((times[i] - t0) / span) * (W - PAD * 2) : W / 2)
  const y = (v) => (hi === lo ? H / 2 : PAD + (1 - (v - lo) / (hi - lo)) * (H - PAD * 2))
  return (
    <svg className="dt-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}, weekly averages`}>
      <line x1={0} y1={H - 1} x2={W} y2={H - 1} className="dt-axis" />
      {weeks.length > 1 && (
        <polyline className="dt-line" points={weeks.map((w, i) => `${x(i)},${y(w.avg)}`).join(' ')} />
      )}
      {weeks.map((w, i) => (
        <g key={w.week} className="dt-point">
          <circle className="dt-hit" cx={x(i)} cy={y(w.avg)} r={11} />
          <circle className="dt-dot" cx={x(i)} cy={y(w.avg)} r={weeks.length > 20 ? 2.5 : 4} />
          <title>{pointTitle ? pointTitle(w) : `Week of ${shortDay(w.week)}: ${w.avg.toFixed(digits)}${unit ? ` ${unit}` : ''} (${w.n} entr${w.n === 1 ? 'y' : 'ies'})`}</title>
        </g>
      ))}
    </svg>
  )
}

export function DailyTracking({ rows }) {
  const allWeeks = [...new Set(rows.flatMap((r) => r.weeks.map((w) => w.week)))].sort().reverse()
  return (
    <div className="panel">
      <p className="eyebrow">Daily Tracking — Weekly Averages</p>
      <div className="dt-grid">
        {rows.map((r) => {
          const first = r.weeks[0]
          const last = r.weeks[r.weeks.length - 1]
          const unit = r.unit ? ` ${r.unit}` : ''
          return (
            <div key={r.key} className="dt-card">
              <div className="dt-label">{r.label}</div>
              <div className="dt-value">{last.avg.toFixed(r.digits)}<span className="dt-unit">{unit}</span></div>
              <div className="dt-change">
                {r.change == null ? (
                  <span className="sub">1 week so far</span>
                ) : (
                  <>
                    <b style={{ color: COLOR[r.dir] }}>{r.change > 0 ? '+' : ''}{r.change}{unit}</b>
                    <span className="sub"> since week of {shortDay(first.week)}</span>
                  </>
                )}
              </div>
              <Chart row={r} />
              <div className="dt-ends">
                <span>{shortDay(first.week)} · {first.avg.toFixed(r.digits)}</span>
                {r.weeks.length > 1 && <span>{shortDay(last.week)} · {last.avg.toFixed(r.digits)}</span>}
              </div>
            </div>
          )
        })}
      </div>
      <details className="dt-table no-print">
        <summary>Weekly averages table</summary>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr><th>Week of</th>{rows.map((r) => <th key={r.key}>{r.label}</th>)}</tr>
            </thead>
            <tbody>
              {allWeeks.map((week) => (
                <tr key={week}>
                  <td>{shortDay(week)}/{week.slice(0, 4)}</td>
                  {rows.map((r) => {
                    const w = r.weeks.find((x) => x.week === week)
                    return <td key={r.key}>{w ? w.avg.toFixed(r.digits) : '—'}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

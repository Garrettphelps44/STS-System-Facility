// Paired bar chart, planned (PSC) vs actual (ASC) training load per
// session — the last 30 days, or the report's date range. Validated
// categorical pair (blue/orange, slots 1-2 of the dataviz skill's default
// palette) — passes CVD + normal-vision separation in both light and dark
// via scripts/validate_palette.js.
// Bars are wide enough to carry their own number above them; LABEL_PAD
// keeps the tallest bar's number inside the SVG. Under each date is that
// session's ASC − PSC (above or below what was projected), and a dashed
// trend line runs through each series.
const BAR_W = 26
const GAP = 3
const PAIR_GAP = 14
const LABEL_PAD = 14
const CHART_H = 160
const AXIS_PAD = 40

// 113.2 → "113", 54.46 → "54.5" — fits a 26px bar at 9px.
const fmt = (v) => (v >= 100 ? Math.round(v).toString() : (Math.round(v * 10) / 10).toString())
const signed = (v, digits = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`

// A session counts as logged once it has an ASC; one opened but not logged
// yet (ASC 0) would drag the trend and the comparison down, so it's left out.
const logged = (d) => d.actual > 0

// Least-squares line through one series, by bar position — the bars are
// evenly spaced per session, so the line matches what the eye sees. Needs
// two points.
function trendOf(data, key, include) {
  const pts = data.map((d, i) => [i, d[key]]).filter(([i, y]) => y > 0 && include(data[i]))
  if (pts.length < 2) return null
  const n = pts.length
  const mx = pts.reduce((a, [x]) => a + x, 0) / n
  const my = pts.reduce((a, [, y]) => a + y, 0) / n
  const sxx = pts.reduce((a, [x]) => a + (x - mx) ** 2, 0)
  const slope = pts.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0) / sxx
  const at = (x) => my + slope * (x - mx)
  return { x0: pts[0][0], x1: pts[n - 1][0], y0: at(pts[0][0]), y1: at(pts[n - 1][0]), slope }
}

// Above or below projected, over the logged sessions that had a PSC:
// average ASC − PSC per session, and total ASC vs total PSC as a percent.
function comparison(data) {
  const rows = data.filter((d) => logged(d) && d.planned > 0)
  if (!rows.length) return null
  const sumA = rows.reduce((a, d) => a + d.actual, 0)
  const sumP = rows.reduce((a, d) => a + d.planned, 0)
  const avg = (sumA - sumP) / rows.length
  const pct = ((sumA - sumP) / sumP) * 100
  const status = Math.abs(pct) < 1 ? 'on' : pct > 0 ? 'above' : 'below'
  return { n: rows.length, avg, pct, status }
}

const arrow = (t) => (t.slope > 0.05 ? '↑' : t.slope < -0.05 ? '↓' : '→')

export function TrainingLoadChart({ data }) {
  if (!data.length) return null

  const max = Math.max(1, ...data.map((d) => Math.max(d.planned, d.actual)))
  const pairW = BAR_W * 2 + GAP
  const width = data.length * (pairW + PAIR_GAP) + 28
  const scaleY = (v) => (v / max) * (CHART_H - 8)
  const base = LABEL_PAD + CHART_H
  const left = (i) => i * (pairW + PAIR_GAP)
  const trendY = (v) => base - scaleY(Math.min(max, Math.max(0, v)))

  // PSC trend over the same logged sessions as ASC, so the two lines span
  // the same sessions and the gap between them is a fair comparison.
  const pscTrend = trendOf(data, 'planned', logged)
  const ascTrend = trendOf(data, 'actual', logged)
  const cmp = comparison(data)

  const trendLine = (t, center, cls, label) => (
    <g>
      <line className="tlc-trend-halo" x1={center(t.x0)} y1={trendY(t.y0)} x2={center(t.x1)} y2={trendY(t.y1)} strokeWidth={5} strokeLinecap="round" />
      <line
        className={`tlc-trend ${cls}`}
        x1={center(t.x0)} y1={trendY(t.y0)}
        x2={center(t.x1)} y2={trendY(t.y1)}
        strokeWidth={2.5} strokeDasharray="6 4" strokeLinecap="round"
      >
        <title>{`${label} trend: ${signed(t.slope)} per session`}</title>
      </line>
    </g>
  )

  return (
    <div className="tlc-root">
      <style>{`
        .tlc-root {
          color-scheme: dark;
          --tlc-planned: #3987e5;
          --tlc-actual: #d95926;
          --tlc-above: var(--green);
          --tlc-below: var(--gold);
          --tlc-axis: var(--muted-2);
          --tlc-text-secondary: var(--muted);
          --tlc-text-muted: var(--muted-2);
        }
        .tlc-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 12px; color: var(--tlc-text-secondary); margin-bottom: 6px; }
        .tlc-legend-item { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
        .tlc-swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
        .tlc-trend-swatch { width: 16px; border-top: 2.5px dashed; display: inline-block; }
        .tlc-summary { font-size: 13px; margin: 2px 0 8px; color: var(--tlc-text-secondary); }
        .tlc-summary strong { font-weight: 800; }
        .tlc-scroll { overflow-x: auto; }
        .tlc-date { font-size: 9px; fill: var(--tlc-text-muted); }
        .tlc-diff { font-size: 9px; font-weight: 700; font-variant-numeric: tabular-nums; }
        .tlc-diff-above { fill: var(--tlc-above); }
        .tlc-diff-below { fill: var(--tlc-below); }
        .tlc-diff-on { fill: var(--tlc-text-secondary); }
        /* Each number takes its bar's color: ties it to the bar, and reads on
           the dark screen and on white paper (print drops the background).
           The outline keeps it legible where a trend line crosses it. */
        .tlc-val { font-size: 9px; font-weight: 700; font-variant-numeric: tabular-nums; paint-order: stroke; stroke: var(--panel); stroke-width: 3px; stroke-linejoin: round; }
        .tlc-val-planned { fill: var(--tlc-planned); }
        .tlc-val-actual { fill: var(--tlc-actual); }
        /* Trend lines in their series' color on a dark track, so each shows
           over its own color of bar. */
        .tlc-trend-halo { stroke: var(--panel); }
        .tlc-trend-planned { stroke: var(--tlc-planned); }
        .tlc-trend-actual { stroke: var(--tlc-actual); }
        @media print {
          .tlc-val { stroke: #fff; }
          .tlc-trend-halo { stroke: #fff; }
          .tlc-root { --tlc-below: #a07c00; }
        }
      `}</style>

      <div className="tlc-legend">
        <span className="tlc-legend-item"><span className="tlc-swatch" style={{ background: 'var(--tlc-planned)' }} /> PSC (planned)</span>
        <span className="tlc-legend-item"><span className="tlc-swatch" style={{ background: 'var(--tlc-actual)' }} /> ASC (actual)</span>
        {pscTrend && (
          <span className="tlc-legend-item">
            <span className="tlc-trend-swatch" style={{ borderTopColor: 'var(--tlc-planned)' }} /> PSC trend {arrow(pscTrend)}
          </span>
        )}
        {ascTrend && (
          <span className="tlc-legend-item">
            <span className="tlc-trend-swatch" style={{ borderTopColor: 'var(--tlc-actual)' }} /> ASC trend {arrow(ascTrend)}
          </span>
        )}
      </div>

      {cmp && (
        <p className="tlc-summary">
          {cmp.status === 'on' ? (
            <strong>On target</strong>
          ) : (
            <strong style={{ color: cmp.status === 'above' ? 'var(--tlc-above)' : 'var(--tlc-below)' }}>
              {cmp.status === 'above' ? 'Above projected' : 'Below projected'}
            </strong>
          )}
          {' — '}ASC averaged {signed(cmp.avg)} per session vs PSC ({signed(cmp.pct, 0)}%) · {cmp.n} logged session{cmp.n !== 1 ? 's' : ''}
        </p>
      )}

      <div className="tlc-scroll">
        <svg width={width} height={base + AXIS_PAD} viewBox={`0 0 ${width} ${base + AXIS_PAD}`}>
          <line x1={0} y1={base} x2={width} y2={base} stroke="var(--tlc-axis)" strokeWidth={1} />
          {data.map((d, i) => {
            const x = left(i)
            const plannedH = scaleY(d.planned)
            const actualH = scaleY(d.actual)
            const diff = logged(d) && d.planned > 0 ? d.actual - d.planned : null
            const diffCls = diff == null ? '' : Math.abs(diff) < 0.05 ? 'tlc-diff-on' : diff > 0 ? 'tlc-diff-above' : 'tlc-diff-below'
            return (
              <g key={d.date}>
                <rect x={x} y={base - plannedH} width={BAR_W} height={plannedH} rx={4} fill="var(--tlc-planned)">
                  <title>{`${d.date} · PSC (planned) ${d.planned.toFixed(1)}`}</title>
                </rect>
                <rect x={x + BAR_W + GAP} y={base - actualH} width={BAR_W} height={actualH} rx={4} fill="var(--tlc-actual)">
                  <title>{`${d.date} · ASC (actual) ${d.actual.toFixed(1)}`}</title>
                </rect>
                <text x={x + pairW / 2} y={base + 14} textAnchor="middle" className="tlc-date">
                  {d.date.slice(5)}
                </text>
                {diff != null && (
                  <text x={x + pairW / 2} y={base + 28} textAnchor="middle" className={`tlc-diff ${diffCls}`}>
                    {signed(diff)}
                    <title>{`${d.date} · ASC − PSC ${signed(diff)} (${diff >= 0 ? 'above' : 'below'} projected)`}</title>
                  </text>
                )}
              </g>
            )
          })}
          {pscTrend && trendLine(pscTrend, (i) => left(i) + BAR_W / 2, 'tlc-trend-planned', 'PSC')}
          {ascTrend && trendLine(ascTrend, (i) => left(i) + BAR_W * 1.5 + GAP, 'tlc-trend-actual', 'ASC')}
          {/* Numbers last, so they sit on top of the trend lines. */}
          {data.map((d, i) => {
            const x = left(i)
            return (
              <g key={`v-${d.date}`}>
                {d.planned > 0 && (
                  <text x={x + BAR_W / 2} y={base - scaleY(d.planned) - 4} textAnchor="middle" className="tlc-val tlc-val-planned">{fmt(d.planned)}</text>
                )}
                {d.actual > 0 && (
                  <text x={x + BAR_W * 1.5 + GAP} y={base - scaleY(d.actual) - 4} textAnchor="middle" className="tlc-val tlc-val-actual">{fmt(d.actual)}</text>
                )}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

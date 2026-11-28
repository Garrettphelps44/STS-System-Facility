// Ported from reference/reference:Index.html (~lines 3286-3297, 3344-3360)
// — the fixed movement list and PSC formula. Every EXDB-matched,
// deduped movement across the 5 pool categories (not one per category —
// verified against the real POOL/EXDB data: 30 raw entries, 22 survive
// the match+dedup), each evaluated at that pool entry's default
// set/rep/tempo scheme.
import { POOL } from '../build-program/engine/pool'
import { EXDB, wkMatch, wkValue } from '../build-program/engine/workload'
import { setsRepsFrom } from '../floor-log/floorEngine'

const ASSESS_POOLS = ['mainStrength', 'main2Strength', 'accStrength', 'durability', 'arms']

// The lifts that make up the PSC — the athlete's whole week of strength
// work (Garrett's call). Only these count: the accessory/arm movements
// score near zero on the workload formula (tiny coefficients, light
// weights), so averaging them in dragged a strong athlete's PSC from ~218
// down to ~60. Every other movement is still entered and saved — Floor
// Log uses those weights to pre-fill working sets — it just doesn't move
// the PSC.
export const PSC_LIFTS = ['back squat', 'front squat', 'trap bar deadlift', 'conventional deadlift', 'bb rdl', 'bb bench press']

// BB bench isn't in any assessment pool, so it's added here at the same
// scheme as the other main barbell lifts (4x2, tempo 1000).
const EXTRA_MOVES = [{ key: 'bb bench press', label: 'BB Bench Press', sets: 4, reps: 2, tempo: '1000' }]

export const ASSESS_MOVES = (() => {
  const seen = new Set()
  const out = []
  ASSESS_POOLS.forEach((cat) => {
    ;(POOL[cat] || []).forEach((m) => {
      const key = wkMatch(m.n)
      if (!key || EXDB[key] == null || seen.has(key)) return
      const { sets, reps } = setsRepsFrom(m.s[0])
      const tempo = String(m.s[0]).split(' ')[1] || ''
      seen.add(key)
      out.push({ key, label: m.n, sets: sets || 3, reps: reps || 8, tempo })
    })
  })
  EXTRA_MOVES.forEach((m) => { if (EXDB[m.key] != null && !seen.has(m.key)) { seen.add(m.key); out.push(m) } })
  // PSC lifts first, in PSC_LIFTS order, then everything else as before.
  const rank = (m) => (PSC_LIFTS.includes(m.key) ? PSC_LIFTS.indexOf(m.key) : PSC_LIFTS.length)
  return out
    .map((m, i) => ({ ...m, countsTowardPSC: PSC_LIFTS.includes(m.key), i }))
    .sort((a, b) => rank(a) - rank(b) || a.i - b.i)
    .map(({ i, ...m }) => m)
})()

function moveValue(m, weight, heightFeet, heightInches) {
  let v = 0
  for (let si = 1; si <= m.sets; si++) {
    const x = wkValue(m.key, heightFeet, heightInches, si, weight, m.reps, m.tempo)
    if (x != null) v += x
  }
  return v
}

// Weekly PSC = the total of the PSC lifts entered (each lift's workload
// across its sets). A lift left blank adds nothing — it isn't estimated,
// since the lifts score very differently (a bench is a fraction of a trap
// bar pull). Floor Log splits this across the program's training days
// (high/low) and progresses it week to week. weights: { movementKey:
// weightLbs }; returns null if no PSC lift was entered.
export function computePSC(weights, heightFeet, heightInches) {
  const avs = []
  ASSESS_MOVES.forEach((m) => {
    if (!m.countsTowardPSC) return
    const w = weights?.[m.key]
    if (w == null || isNaN(w) || w <= 0) return
    const av = moveValue(m, +w, heightFeet, heightInches)
    if (av > 0) avs.push(av)
  })
  if (!avs.length) return null
  return Math.round(avs.reduce((a, b) => a + b, 0) * 100) / 100
}

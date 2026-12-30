import { CONDITIONING, CORE4, POOL } from './pool'
import { EXNAMES } from './workload'

// The exercise list a warm-up / coordination / speed / finisher picker shows: the
// block's own movements first, then the exercise database (case-insensitive
// de-dupe).
function leadWith(first) {
  const seen = new Set()
  return [...first, ...EXNAMES].filter((n) => {
    const k = n.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

// Every finisher idea the engine can suggest, so picking one doesn't add it
// to the facility's own list.
export const FINISHER_NAMES = ['Sled relay', 'Med-ball throw-down', 'Shuttle / tempo race', 'Team competition', 'Capacity finisher']

export const PICKER_NAMES = {
  warmup: leadWith(CORE4.flatMap((c) => [c.anchor, ...c.sub])),
  coord: leadWith(POOL.coordination.map((c) => c.n)),
  cond: leadWith(CONDITIONING.map((c) => c.n)),
  finisher: leadWith(FINISHER_NAMES),
}

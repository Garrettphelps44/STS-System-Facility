// An exercise's amount as four parts: sets, reps (a number, a time or a
// distance), tempo and a load note. The programming systems write them as
// one string ("3x3 1000", "4x10 · 65%", "1–2 rounds"), so that string is
// split here and put back together the same way.
//
// Anything that isn't sets × reps ("Work up to 1–3RM") stays whole in the
// note, so nothing is lost.

const NUM = '\\d+(?:\\.\\d+)?(?:\\s*[–-]\\s*\\d+(?:\\.\\d+)?)?\\+?'
const UNIT = '(?:seconds?|secs?|s|minutes?|mins?|yards?|yds?|meters?|m|ft|mi|km|cal)\\b'
const WORD = '(?:max|amrap)\\b'
// "Per side" written after the reps: "5 each", "30 sec each leg".
const EACH = '\\s*(?<![a-z])(?:each(?:\\s+(?:side|leg|arm))?|ea)\\b'
const REPS = `(?:\\d+:\\d{2}|${WORD}|${NUM}(?:\\s*${UNIT})?)(?:${EACH})?`
const EACH_END = new RegExp(`${EACH}\\s*$`, 'i')
export const isEach = (reps) => EACH_END.test(String(reps || ''))
const oneSide = (reps) => String(reps || '').replace(EACH_END, '').trim()

const SETS_X_REPS = new RegExp(`^(${NUM})\\s*[x×]\\s*(${REPS})(.*)$`, 'i')
const ROUNDS = new RegExp(`^(${NUM})\\s*rounds?\\b(.*)$`, 'i')
const REPS_ONLY = new RegExp(`^((?:\\d+:\\d{2}|${NUM}\\s*${UNIT})(?:${EACH})?|${NUM}${EACH})(.*)$`, 'i')
// A four-digit tempo code (1000, 3010, 20X0): right after the reps, or
// anywhere when the word "tempo" follows it.
const TEMPO = /(?:^\s*([0-9X]{4})(?:\s+tempo)?|(?:^|\s)([0-9X]{4})\s+tempo)(?=\s|$)/i

const noteOf = (tail) => String(tail || '').trim().replace(/^·\s*/, '').replace(/\s*·$/, '').trim()

export const NO_AMOUNT = { sets: '', reps: '', tempo: '', note: '' }

export function parseAmount(vol) {
  const s = String(vol || '').trim()
  // 'work' is the generated speed/agility placeholder, not a note.
  if (!s || s.toLowerCase() === 'work') return { ...NO_AMOUNT }

  let m = s.match(SETS_X_REPS)
  if (m) {
    let tail = m[3]
    let tempo = ''
    const t = tail.match(TEMPO)
    if (t) {
      tempo = (t[1] || t[2]).toUpperCase()
      tail = (tail.slice(0, t.index) + tail.slice(t.index + t[0].length)).replace(/·\s*·/g, '·')
    }
    return { sets: m[1], reps: m[2], tempo, note: noteOf(tail) }
  }
  m = s.match(ROUNDS)
  if (m) return { ...NO_AMOUNT, sets: m[1], note: noteOf(m[2]) }
  m = s.match(REPS_ONLY)
  if (m) return { ...NO_AMOUNT, reps: m[1], note: noteOf(m[2]) }
  return { ...NO_AMOUNT, note: s }
}

// The part without tempo and note: "3x5", "3x30 sec", "2 rounds", "8 min".
export function coreAmount({ sets, reps }) {
  const s = String(sets || '').trim()
  const r = String(reps || '').trim()
  if (s && r) return `${s}x${r}`
  if (s) return `${s} ${s === '1' ? 'round' : 'rounds'}`
  return r
}

export function formatAmount({ sets, reps, tempo, note }) {
  const head = [coreAmount({ sets, reps }), String(tempo || '').trim()].filter(Boolean).join(' ')
  const tail = String(note || '').trim()
  if (!head || !tail) return head || tail
  return /^[→@]/.test(tail) ? `${head} ${tail}` : `${head} · ${tail}`
}

// The number of reps Floor Log can put in its reps box (the low end of a
// range). null for a time or a distance.
export function repsNumber(reps) {
  const m = oneSide(reps).match(/^(\d+)(?:\s*[–-]\s*\d+)?\+?$/)
  return m ? +m[1] : null
}

const UNITS = { yd: 'yd', yds: 'yd', yard: 'yd', yards: 'yd', m: 'm', meter: 'm', meters: 'm', ft: 'ft', mi: 'mi', km: 'km' }

// A reps entry that's a time or a distance, for Floor Log's boxes:
// "30 sec" -> { time_sec: 30 }, "20 yd" -> { distance: 20, distance_unit: 'yd' }.
// Anything else (a rep count, "cal") -> {}. A range takes its low end.
export function measureOf(reps) {
  const s = oneSide(reps)
  const clock = s.match(/^(\d+):(\d{2})$/)
  if (clock) return { time_sec: +clock[1] * 60 + +clock[2] }
  const m = s.match(/^(\d+(?:\.\d+)?)(?:\s*[–-]\s*\d+(?:\.\d+)?)?\+?\s*([a-z]+)$/i)
  if (!m) return {}
  const n = +m[1]
  const unit = m[2].toLowerCase()
  if (/^(s|secs?|seconds?)$/.test(unit)) return { time_sec: n }
  if (/^(mins?|minutes?)$/.test(unit)) return { time_sec: n * 60 }
  return UNITS[unit] ? { distance: n, distance_unit: UNITS[unit] } : {}
}

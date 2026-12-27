// Coach edits on top of a generated program day (program_edits, 0015).
//
// A program is never stored day by day — resolveSession() generates each
// day from the program's settings — so an edit is a small override laid
// over the generated day wherever it's shown (calendar popup, Floor Log).
//
// Two levels: whole program (athlete_id null) and one athlete. The
// athlete level sits on top of the program level. Within a level, for
// each field (exercise, vol) separately, the most specific edit wins:
// a one-day edit over a "this week and after" one, then the one that
// started later, then the newest. An edit only applies while the
// generated day still has `original_ex` in that spot, so if the program
// is rebuilt with different settings it stops applying rather than
// landing on the wrong exercise.
//
// Editable: lift rows and the Core-4 warm-up. A warm-up slot's partner
// movement rotates every week, so warm-up edits are matched on the slot's
// fixed anchor (row.purpose, e.g. "Walking Hip Airplane") instead — that's
// what lets "every week after" hold for a warm-up.
import { wkMatch } from './workload'

// Conditioning rows don't rotate week to week, so they match on the
// exercise like lift rows do.
export const EDITABLE_KINDS = ['lift', 'warmup', 'cond']
export const matchKey = (block, row) => (block.kind === 'warmup' ? row.purpose : row.ex)

// Added exercises ("+ Add exercise" at the end of a block) are program_edits
// rows too: original_ex = "+" + the block's label pins them to that block
// (if a rebuild puts a different block there, they stop applying), and
// they're listed after the block's own rows, oldest first.
// (Speed/Agility blocks were called "Conditioning"; the stored key keeps the
// old name so exercises already added to them still show.)
export const addKey = (block) => '+' + block.label.replace(/^Speed\/Agility/, 'Conditioning')
export const isAdd = (e) => String(e.original_ex || '').startsWith('+')

export const exDisplay = (name) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : '')
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

// "3 x 5 · 70%" → "3x5 · 70%" (Floor Log reads sets x reps off the first
// word). Returns null unless it starts with sets x reps.
export function normalizeVol(v) {
  const s = String(v || '').trim()
  if (!/^\d+\s*[x×]\s*\d+/i.test(s)) return null
  return s.replace(/^(\d+)\s*[x×]\s*(\d+)/i, '$1x$2')
}

function covers(e, week) {
  return e.week_from <= week && (e.week_to == null || e.week_to >= week)
}

function rank(a, b) {
  const aDay = a.week_to === a.week_from ? 1 : 0
  const bDay = b.week_to === b.week_from ? 1 : 0
  if (aDay !== bDay) return bDay - aDay
  if (a.week_from !== b.week_from) return b.week_from - a.week_from
  return String(b.created_at || '').localeCompare(String(a.created_at || ''))
}

// The added exercises at one level on this block and day.
export function addsAt(edits, { week, dayIndex, blockIndex, key, athleteId }) {
  return (edits || []).filter((e) =>
    (athleteId ? e.athlete_id === athleteId : e.athlete_id == null)
    && e.day_index === dayIndex && e.block_index === blockIndex && e.original_ex === key && covers(e, week))
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
}

// The edits at one level that touch this exact spot on this day.
export function editsAt(edits, { week, dayIndex, blockIndex, rowIndex, originalEx, athleteId }) {
  return (edits || []).filter((e) =>
    (athleteId ? e.athlete_id === athleteId : e.athlete_id == null)
    && e.day_index === dayIndex && e.block_index === blockIndex && e.row_index === rowIndex
    && same(e.original_ex, originalEx) && covers(e, week))
}

function applyLevel(row, found, level) {
  const sorted = [...found].sort(rank)
  const ex = sorted.find((e) => e.exercise != null)
  const vol = sorted.find((e) => e.vol != null)
  const out = { ...row }
  if (ex) { out.ex = exDisplay(ex.exercise); out.wkKey = wkMatch(ex.exercise); out.exEdit = level }
  if (vol) { out.vol = vol.vol; out.prog = false; out.volEdit = level }
  return out
}

// added — 'program' | 'athlete'; edit — the program_edits row behind it.
function addedRows(b, blockIndex, edits, { week, dayIndex, athleteId }) {
  const key = addKey(b)
  const levels = [[null, 'program'], ...(athleteId ? [[athleteId, 'athlete']] : [])]
  return levels.flatMap(([id, level]) => addsAt(edits, { week, dayIndex, blockIndex, key, athleteId: id }).map((e) => ({
    purpose: 'Added',
    ex: exDisplay(e.exercise),
    wkKey: wkMatch(e.exercise),
    vol: e.vol || '',
    prog: false,
    kind: b.kind,
    blockIndex,
    added: level,
    edit: e,
  })))
}

// session: resolveSession() output. Returns a copy whose editable rows
// carry the edits, plus on each of those rows:
//   original  — what edits are matched against (the generated exercise;
//               for a warm-up, the slot's anchor)
//   kind      — the block's kind ('lift' | 'warmup' | 'cond')
//   blockIndex/rowIndex
//   exEdit / volEdit — 'program' | 'athlete' when that field was changed
// `athleteId` null = whole-program view (athlete edits ignored).
export function applyEdits(session, edits, { dayIndex, athleteId = null }) {
  if (!session) return session
  const week = session.week
  return {
    ...session,
    blocks: session.blocks.map((b, blockIndex) => {
      if (!EDITABLE_KINDS.includes(b.kind)) return b
      return {
        ...b,
        rows: b.rows.map((r, rowIndex) => {
          const key = matchKey(b, r)
          const spot = { week, dayIndex, blockIndex, rowIndex, originalEx: key }
          let row = { ...r, original: key, kind: b.kind, blockIndex, rowIndex }
          row = applyLevel(row, editsAt(edits, { ...spot, athleteId: null }), 'program')
          if (athleteId) row = applyLevel(row, editsAt(edits, { ...spot, athleteId }), 'athlete')
          return row
        }).concat(addedRows(b, blockIndex, edits, { week, dayIndex, athleteId })),
      }
    }),
  }
}

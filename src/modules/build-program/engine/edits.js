// Coach edits on top of a generated program day (program_edits, 0015/0020).
//
// A program is never stored day by day — resolveSession() generates each
// day from the program's settings — so an edit is a small override laid
// over the generated day wherever it's shown (calendar popup, Floor Log).
//
// Two levels: whole program (athlete_id null) and one athlete. The
// athlete level sits on top of the program level. Within a level, for
// each field (exercise, amount, tempo, removed) separately, the most
// specific edit wins: a one-day edit over a "this week and after" one,
// then the one that started later, then the newest. An edit only applies
// while the generated day still has `original_ex` in that spot, so if the
// program is rebuilt with different settings it stops applying rather than
// landing on the wrong exercise.
//
// Every block is editable. A warm-up or coordination drill rotates every
// week, so those edits are matched on the slot's fixed purpose
// (row.purpose, e.g. "Walking Hip Airplane" or "Tennis Ball") instead of
// the drill's name — that's what lets "every week after" hold for them.
//
// The order of a block's exercises is an edit of its own (0022, row_order),
// with original_ex = "~" + the block's label. It lists slots, not exercise
// names, so "every week after" holds while drills rotate. Exercises it
// doesn't list (added later) follow at the end.
//
// `vol` on an edit is sets x reps plus any load note; tempo has its own
// column (null = keep the one underneath, '' = none). Edits saved before
// 0020 may carry a tempo code inside vol, which is read out of it.
import { wkMatch } from './workload'
import { NO_AMOUNT, formatAmount, parseAmount } from './amount'

export const EDITABLE_KINDS = ['lift', 'warmup', 'coord', 'cond', 'finisher']
export const ROTATING_KINDS = ['warmup', 'coord']
export const matchKey = (block, row) => (ROTATING_KINDS.includes(block.kind) ? row.purpose : row.ex)

// Added exercises ("+ Add exercise" at the end of a block) are program_edits
// rows too: original_ex = "+" + the block's label pins them to that block
// (if a rebuild puts a different block there, they stop applying), and
// they're listed after the block's own rows, oldest first.
// (Speed/Agility blocks were called "Conditioning"; the stored key keeps the
// old name so exercises already added to them still show.)
export const addKey = (block) => '+' + block.label.replace(/^Speed\/Agility/, 'Conditioning')
export const isAdd = (e) => String(e.original_ex || '').startsWith('+')
export const orderKey = (block) => '~' + addKey(block).slice(1)
// A row's place in an order: a plan row by its slot, an added one by when it
// was added (which survives being split into week ranges).
const slotKeyOf = (row) => (row.added ? 'a' + row.edit.created_at : 'r' + row.rowIndex)

export function inOrder(rows, order) {
  const at = new Map(order.map((key, i) => [key, i]))
  return [...rows].sort((a, b) => (at.get(a.slotKey) ?? order.length) - (at.get(b.slotKey) ?? order.length))
}

// The order edits at one level that cover this block and day, winner first.
export function ordersAt(edits, spot) {
  return addsAt(edits, spot).filter((e) => e.row_order).sort(rank)
}

export const exDisplay = (name) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : '')
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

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

// The amount an edit leaves behind, starting from the one underneath.
function mergeAmount(under, vol, tempo) {
  const next = { ...under }
  if (vol != null) {
    const v = parseAmount(vol)
    next.sets = v.sets
    next.reps = v.reps
    next.note = v.note
    if (v.tempo) next.tempo = v.tempo
  }
  if (tempo != null) next.tempo = tempo
  return next
}

function applyLevel(row, found, level) {
  const sorted = [...found].sort(rank)
  const ex = sorted.find((e) => e.exercise != null)
  const vol = sorted.find((e) => e.vol != null)
  const tempo = sorted.find((e) => e.tempo != null)
  const removed = sorted.find((e) => e.removed != null)
  const out = { ...row }
  if (ex) { out.ex = exDisplay(ex.exercise); out.wkKey = wkMatch(ex.exercise); out.exEdit = level }
  if (vol || tempo) {
    out.amount = mergeAmount(row.amount, vol?.vol, tempo?.tempo)
    // An edit that ends up at the same amount keeps the plan's own words.
    out.vol = ['sets', 'reps', 'tempo', 'note'].every((k) => out.amount[k] === row.amount[k]) ? row.vol : formatAmount(out.amount)
    out.prog = false
    out.volEdit = level
  }
  if (removed) { out.removed = removed.removed; out.removedEdit = level }
  return out
}

// added — 'program' | 'athlete'; edit — the program_edits row behind it.
function addedRows(b, blockIndex, edits, { week, dayIndex, athleteId }) {
  const key = addKey(b)
  const levels = [[null, 'program'], ...(athleteId ? [[athleteId, 'athlete']] : [])]
  return levels.flatMap(([id, level]) => addsAt(edits, { week, dayIndex, blockIndex, key, athleteId: id }).map((e) => {
    const amount = mergeAmount(NO_AMOUNT, e.vol, e.tempo)
    return {
      purpose: 'Added',
      ex: exDisplay(e.exercise),
      wkKey: wkMatch(e.exercise),
      amount,
      vol: formatAmount(amount),
      prog: false,
      kind: b.kind,
      blockIndex,
      added: level,
      edit: e,
      removed: e.removed === true,
    }
  }))
}

// session: resolveSession() output. Returns a copy whose rows carry the
// edits, plus on each row:
//   amount    — { sets, reps, tempo, note }
//   original  — what edits are matched against (the generated exercise;
//               for a warm-up or coordination drill, the slot's purpose)
//   kind      — the block's kind ('lift' | 'warmup' | 'coord' | …)
//   blockIndex/rowIndex
//   exEdit / volEdit / removedEdit — 'program' | 'athlete' when that was changed
//   removed   — true when the coach took it off the day (kept in the list so
//               the calendar can offer it back; Floor Log skips it)
//   slotKey / programKey — its place in an order, and the tag Floor Log
//               keeps on the sets logged for it
//   natural   — where it falls with no saved order
// Rows come back in the saved order; `orderEdit` on a block is the level
// ('program' | 'athlete') whose order is showing.
// `athleteId` null = whole-program view (athlete edits ignored).
export function applyEdits(session, edits, { dayIndex, athleteId = null }) {
  if (!session) return session
  const week = session.week
  return {
    ...session,
    blocks: session.blocks.map((b, blockIndex) => {
      if (!EDITABLE_KINDS.includes(b.kind)) return b
      // The finisher block has no generated rows, only ideas.
      const rows = (b.rows || []).map((r, rowIndex) => {
        const key = matchKey(b, r)
        const spot = { week, dayIndex, blockIndex, rowIndex, originalEx: key }
        let row = { ...r, amount: parseAmount(r.vol), original: key, kind: b.kind, blockIndex, rowIndex }
        row = applyLevel(row, editsAt(edits, { ...spot, athleteId: null }), 'program')
        if (athleteId) row = applyLevel(row, editsAt(edits, { ...spot, athleteId }), 'athlete')
        return row
      })
      let all = rows.concat(addedRows(b, blockIndex, edits || [], { week, dayIndex, athleteId }))
        .map((r, natural) => ({ ...r, natural, slotKey: slotKeyOf(r), programKey: `${blockIndex}:${slotKeyOf(r)}` }))
      let orderEdit = null
      const levels = [[null, 'program'], ...(athleteId ? [[athleteId, 'athlete']] : [])]
      for (const [id, level] of levels) {
        const [found] = ordersAt(edits, { week, dayIndex, blockIndex, key: orderKey(b), athleteId: id })
        if (found) { all = inOrder(all, found.row_order); orderEdit = level }
      }
      return { ...b, rows: all, orderEdit }
    }),
  }
}

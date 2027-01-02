import { supabase } from '../../lib/supabase'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { SECTION_BASE, isChangedRow, isSectionIndex, matchPlan, purposeLabel, rangeBase, rangeEnd, resolveDaySession } from './floorEngine'

const LOG_COLS = 'id, exercise_index, exercise, target, prescribed, purpose, set_index, weight, reps, each_side, tempo, time_sec, distance, distance_unit, value, logged_at, program_key'

// logged_at (a set) and edited_at (a day) mean a person did something —
// auto-fill never sets them, and a day with either is never re-seeded (0019).
export const now = () => new Date().toISOString()

const todayISO = () => {
  const t = new Date()
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}

export async function touchSession(sessionId) {
  await updateSession(sessionId, { edited_at: now() })
}

// Race-safe get-or-create for one athlete+date session, same pattern as
// trackerApi's ensureDefaultMetrics: upsert+ignoreDuplicates instead of
// read-then-insert, because React StrictMode double-invokes effects in
// dev and two concurrent "does a session exist yet" checks would both
// see nothing and both try to insert.
export async function ensureSession(facilityId, athleteId, date) {
  const { error: upsertErr } = await supabase
    .from('floor_sessions')
    .upsert({ facility_id: facilityId, athlete_id: athleteId, date }, { onConflict: 'athlete_id,date', ignoreDuplicates: true })
  if (upsertErr) throw upsertErr
  const { data, error } = await supabase
    .from('floor_sessions')
    .select('id, date, projected, asc_override, day_index, edited_at')
    .eq('athlete_id', athleteId)
    .eq('date', date)
    .single()
  if (error) throw error
  return data
}

// Every logged session's total (asc_override if set, else the sum of
// its sets' values) for one athlete — the raw material the A:C
// progression math groups by resolved program week.
export async function fetchAthleteHistory(facilityId, athleteId) {
  const { data: sessions, error: sessErr } = await supabase
    .from('floor_sessions')
    .select('id, date, asc_override, day_index')
    .eq('facility_id', facilityId)
    .eq('athlete_id', athleteId)
  if (sessErr) throw sessErr
  if (!sessions.length) return []
  const ids = sessions.map((s) => s.id)
  const { data: logs, error: logErr } = await supabase
    .from('floor_logs')
    .select('session_id, value')
    .in('session_id', ids)
    .not('value', 'is', null)
  if (logErr) throw logErr
  const sums = {}
  logs.forEach((l) => { if (l.value != null) sums[l.session_id] = (sums[l.session_id] || 0) + Number(l.value) })
  return sessions.map((s) => ({ date: s.date, dayIndex: s.day_index, total: s.asc_override != null ? Number(s.asc_override) : (sums[s.id] || 0) }))
}

// Every lift set's weight (date/exercise/set_index) across an athlete's
// whole floor-log history — the raw material for finding "what did they
// actually lift for this exercise, most recently" (progression.js's
// priorWeekWeights), as opposed to fetchAthleteHistory's per-session
// totals used by the whole-session A:C progression.
export async function fetchAthleteExerciseHistory(facilityId, athleteId) {
  const { data: sessions, error: sessErr } = await supabase
    .from('floor_sessions')
    .select('id, date, day_index')
    .eq('facility_id', facilityId)
    .eq('athlete_id', athleteId)
  if (sessErr) throw sessErr
  if (!sessions.length) return []
  const ids = sessions.map((s) => s.id)
  const byId = Object.fromEntries(sessions.map((s) => [s.id, s]))
  const { data: logs, error: logErr } = await supabase
    .from('floor_logs')
    .select('session_id, exercise, set_index, weight, value, logged_at')
    .in('session_id', ids)
    // Lifts only: a light warm-up weight isn't what they lift.
    .lt('exercise_index', SECTION_BASE.warmup)
    .not('weight', 'is', null)
  if (logErr) throw logErr
  return logs.map((l) => ({ date: byId[l.session_id].date, dayIndex: byId[l.session_id].day_index, exercise: l.exercise, setIndex: l.set_index, weight: Number(l.weight), logged: !!l.logged_at || l.value != null }))
}

export async function fetchLogs(sessionId) {
  const { data, error } = await supabase
    .from('floor_logs')
    .select(LOG_COLS)
    .eq('session_id', sessionId)
    .order('exercise_index', { ascending: true })
    .order('set_index', { ascending: true })
  if (error) throw error
  return data
}

const setRow = (facilityId, sessionId, athleteId, slot, setIndex, values) => ({
  facility_id: facilityId,
  session_id: sessionId,
  athlete_id: athleteId,
  exercise_index: slot.exercise_index,
  exercise: slot.exercise || '',
  target: slot.target ?? null,
  prescribed: slot.prescribed ?? null,
  purpose: slot.purpose ?? null,
  program_key: slot.program_key ?? null,
  set_index: setIndex,
  weight: values.weight ?? null,
  reps: values.reps ?? null,
  each_side: !!values.each_side,
  tempo: values.tempo ?? null,
  time_sec: values.time_sec ?? null,
  distance: values.distance ?? null,
  distance_unit: values.distance_unit ?? null,
  value: null,
})

async function insertSets(rows) {
  const { error } = await supabase
    .from('floor_logs')
    .upsert(rows, { onConflict: 'session_id,exercise_index,set_index', ignoreDuplicates: true })
  if (error) throw error
}

// Seeds each prescribed exercise with the plan's number of sets, filled with
// its reps / time / distance and tempo (nothing is logged yet). Only meant to
// run once per session — same race-safety concern as ensureSession, so
// upsert+ignoreDuplicates against the (session_id, exercise_index, set_index)
// uniqueness rather than a plain insert.
export async function seedExercises(facilityId, sessionId, athleteId, prescribed) {
  if (!prescribed.length) return []
  await insertSets(prescribed.flatMap((p, i) => Array.from({ length: p.setCount || 1 }, (_, n) =>
    setRow(facilityId, sessionId, athleteId, { ...p, exercise_index: p.index ?? i }, n, p))))
  return fetchLogs(sessionId)
}

// A day opened before sets were pre-filled has one empty box per exercise.
// While nobody has touched the day, fill that box from the plan and add the
// rest of the plan's sets.
export async function topUpSets(facilityId, sessionId, athleteId, prescribed, rows) {
  const extra = []
  const fills = []
  prescribed.forEach((p, i) => {
    let mine = rows.filter((r) => r.exercise_index === (p.index ?? i))
    // Reordered since the day was opened: find it by name.
    if (mine[0]?.prescribed !== p.prescribed) {
      mine = rows.filter((r) => rangeBase(r.exercise_index) === rangeBase(p.index ?? i) && r.prescribed === p.prescribed && purposeLabel(r.purpose) === p.purpose)
    }
    const [first] = mine
    if (mine.length !== 1 || first.set_index !== 0 || first.prescribed !== p.prescribed || first.exercise !== p.exercise) return
    for (let n = 1; n < (p.setCount || 1); n++) extra.push(setRow(facilityId, sessionId, athleteId, first, n, { ...p, weight: first.weight }))
    const blank = first.reps == null && first.time_sec == null && first.distance == null
    if (blank && (p.reps != null || p.time_sec != null || p.distance != null)) {
      fills.push([first.id, { reps: p.reps ?? null, each_side: !!p.each_side, time_sec: p.time_sec ?? null, distance: p.distance ?? null, distance_unit: p.distance_unit ?? null, tempo: first.tempo ?? p.tempo ?? null }])
    }
  })
  if (!extra.length && !fills.length) return rows
  await Promise.all(fills.map(([id, patch]) => updateSet(id, patch)))
  if (extra.length) await insertSets(extra)
  return fetchLogs(sessionId)
}

// A day opened before warm-up and speed rows were on Floor Log: add them.
// Warm-up/conditioning exercises the coach had added used to sit among the
// lift boxes — an unlogged one moves into its section; one with sets logged
// (or no longer on the calendar) stays where it is, and isn't listed twice.
export async function addSectionRows(facilityId, sessionId, athleteId, sections, rows) {
  const old = rows.filter((r) => r.purpose === 'Warm-Up' || r.purpose === 'Conditioning')
  const logged = new Set(old.filter((r) => r.set_index > 0 || r.weight != null || r.logged_at).map((r) => r.exercise_index))
  const added = new Set(sections.filter((s) => s.purpose === 'Added').map((s) => s.prescribed))
  const moves = (r) => !logged.has(r.exercise_index) && added.has(r.prescribed)
  const movedIdx = [...new Set(old.filter(moves).map((r) => r.exercise_index))]
  if (movedIdx.length) {
    const { error } = await supabase.from('floor_logs').delete().eq('session_id', sessionId).in('exercise_index', movedIdx)
    if (error) throw error
  }
  const stayed = new Set(old.filter((r) => !moves(r)).map((r) => r.prescribed))
  return seedExercises(facilityId, sessionId, athleteId, sections.filter((s) => !(s.purpose === 'Added' && stayed.has(s.prescribed))))
}

// The athlete's own session: blank exercise boxes the coach fills in (no
// program exercise in them, so prescribed stays null — that's how Floor
// Log tells an own session apart from a program day). Used for days with
// no programmed session, and for the "+" in the Training day row.
export const BLANK_EXERCISE_COUNT = 5

export async function seedBlankExercises(facilityId, sessionId, athleteId, count = BLANK_EXERCISE_COUNT) {
  const blank = Array.from({ length: count }, () => ({ exercise: '' }))
  return seedExercises(facilityId, sessionId, athleteId, blank)
}

// "+": replace whatever this session has with 5 blank boxes, and clear
// its program day and PSC/ASC so the auto-fill re-runs for an own session.
export async function startOwnSession(facilityId, sessionId, athleteId) {
  const { error: logErr } = await supabase.from('floor_logs').delete().eq('session_id', sessionId)
  if (logErr) throw logErr
  const { error } = await supabase
    .from('floor_sessions')
    .update({ day_index: null, projected: null, asc_override: null, edited_at: now() })
    .eq('id', sessionId)
  if (error) throw error
  return seedBlankExercises(facilityId, sessionId, athleteId)
}

// A person's "+ Add exercise": one empty set at `exerciseIndex`.
export async function addExerciseSlot(facilityId, sessionId, athleteId, exerciseIndex, purpose = null) {
  await touchSession(sessionId)
  const { error } = await supabase
    .from('floor_logs')
    .insert(setRow(facilityId, sessionId, athleteId, { exercise_index: exerciseIndex, purpose }, 0, {}))
  if (error) throw error
}

// Every set row under a slot repeats exercise/target/prescribed/purpose
// (denormalized, same style as the rest of this schema), so picking a
// movement updates every row sharing that exercise_index at once.
export async function setSlotExercise(sessionId, exerciseIndex, patch) {
  await touchSession(sessionId)
  const { error } = await supabase
    .from('floor_logs')
    .update(patch)
    .eq('session_id', sessionId)
    .eq('exercise_index', exerciseIndex)
  if (error) throw error
}

export async function removeExerciseSlot(sessionId, exerciseIndex) {
  // Marked first: a removed exercise leaves no row to show it happened.
  await touchSession(sessionId)
  const { error } = await supabase
    .from('floor_logs')
    .delete()
    .eq('session_id', sessionId)
    .eq('exercise_index', exerciseIndex)
  if (error) throw error
}

export async function updateSet(id, patch) {
  const { error } = await supabase.from('floor_logs').update(patch).eq('id', id)
  if (error) throw error
}

// "+ Set": a copy of the last set's numbers, not logged yet.
export async function addSet(facilityId, sessionId, athleteId, slot, setIndex, values) {
  await touchSession(sessionId)
  const { error } = await supabase
    .from('floor_logs')
    .insert(setRow(facilityId, sessionId, athleteId, slot, setIndex, values))
  if (error) throw error
}

export async function removeSet(sessionId, setId) {
  await touchSession(sessionId)
  const { error } = await supabase.from('floor_logs').delete().eq('id', setId)
  if (error) throw error
}

// Puts this session on a different program day: clears its exercises and
// its PSC/ASC so the next load re-seeds that day's exercises and re-runs
// the auto-fill for it (that day's share of the week's PSC).
export async function switchSessionDay(sessionId, dayIndex) {
  const { error: logErr } = await supabase.from('floor_logs').delete().eq('session_id', sessionId)
  if (logErr) throw logErr
  const { error } = await supabase
    .from('floor_sessions')
    .update({ day_index: dayIndex, projected: null, asc_override: null, edited_at: null })
    .eq('id', sessionId)
  if (error) throw error
}

// Puts one program exercise on days already started, from today on — at the
// end of its section. It only ever inserts: nothing on a day is changed or
// removed. Days not started yet, and days resetUnloggedSessions just cleared,
// pick it up when they're seeded, so run these after that. `pick(session,
// rows)` returns the resolved row to add, or nothing. Returns the athlete ids
// whose day got it.
async function appendToStarted(facilityId, athleteIds, pick) {
  if (!athleteIds.length) return []
  const { data: sessions, error } = await supabase
    .from('floor_sessions')
    .select('id, athlete_id, date, day_index, edited_at')
    .in('athlete_id', athleteIds)
    .gte('date', todayISO())
  if (error) throw error
  if (!sessions.length) return []
  const logs = await fetchAllRows(() => supabase
    .from('floor_logs')
    .select('session_id, exercise_index, prescribed, purpose, program_key')
    .in('session_id', sessions.map((s) => s.id))
    .order('id'))

  const got = new Set()
  for (const s of sessions) {
    const rows = logs.filter((l) => l.session_id === s.id).sort((a, b) => a.exercise_index - b.exercise_index)
    if (!rows.length && !s.edited_at) continue // not started
    if (rows.length && rows.every((r) => r.prescribed == null)) continue // the athlete's own session
    const row = pick(s, rows)
    if (!row) continue
    const lift = row.index == null
    // A day with no warm-up/speed rows at all gets every one, this included,
    // the next time it's opened.
    if (!lift && !s.edited_at && !rows.some((r) => isSectionIndex(r.exercise_index))) continue
    const base = lift ? 0 : rangeBase(row.index)
    const end = rangeEnd(base)
    const mine = rows.filter((r) => r.exercise_index >= base && r.exercise_index < end)
    const index = mine.length ? Math.max(...mine.map((r) => r.exercise_index)) + 1 : base
    await seedExercises(facilityId, s.id, s.athlete_id, [{ ...row, index }])
    got.add(s.athlete_id)
  }
  return [...got]
}

// A newly added exercise ("+ Add exercise" on the program calendar). `edit` is
// the new program_edits row.
export async function appendAddedExercise(facilityId, athleteIds, program, edit) {
  return appendToStarted(facilityId, athleteIds, (s, rows) => {
    // Resolving with only the new edit gives the row it adds to this day, if any.
    const day = resolveDaySession(program, s.date, s.day_index, [edit], s.athlete_id)
    const row = [...day.prescribed, ...day.sections].find((p) => p.purpose === 'Added')
    if (!row) return null
    const name = String(row.prescribed).toLowerCase()
    return rows.some((r) => purposeLabel(r.purpose) === 'Added' && String(r.prescribed).toLowerCase() === name) ? null : row
  })
}

// "Restore" on the program calendar: a day opened while the exercise was off
// doesn't have it. `edits` are the program's edits after the restore.
export async function appendRestoredExercise(facilityId, athleteIds, program, edits, { programKey, dayIndex, week, scope }) {
  return appendToStarted(facilityId, athleteIds, (s, rows) => {
    const day = resolveDaySession(program, s.date, s.day_index, edits, s.athlete_id)
    if (day.offday || day.dayIndex !== dayIndex || day.week < week || (scope === 'day' && day.week !== week)) return null
    const at = day.plan.findIndex((p) => p.programKey === programKey)
    if (at < 0 || day.plan[at].removed || [...matchPlan(rows, day.plan).values()].includes(at)) return null
    return [...day.prescribed, ...day.sections].find((p) => p.program_key === programKey)
  })
}

// After a program change made outside Floor Log (Attendance, or an edit
// on the program calendar): sessions from `fromDate` (to `toDate`) on that
// nobody has touched are reset so they re-seed from the new program the next
// time they're opened. A day with a logged set, a changed row, or an
// exercise a person added, swapped or removed is left exactly as it is, and
// past days are never touched — nothing entered is ever cleared from here.
// Returns the athlete ids whose session was kept.
export async function resetUnloggedSessions(athleteIds, fromDate, toDate = null) {
  if (!athleteIds.length) return { kept: [] }
  const today = todayISO()
  let q = supabase
    .from('floor_sessions')
    .select('id, athlete_id, day_index, edited_at')
    .in('athlete_id', athleteIds)
    .gte('date', fromDate > today ? fromDate : today)
  if (toDate) q = q.lte('date', toDate)
  const { data: sessions, error } = await q
  if (error) throw error
  if (!sessions.length) return { kept: [] }
  const ids = sessions.map((s) => s.id)
  // Paged: a row missed past the API's 1,000 limit would look untouched.
  const logs = await fetchAllRows(() => supabase
    .from('floor_logs')
    .select('session_id, purpose, logged_at')
    .in('session_id', ids)
    .order('id'))
  const keptIds = new Set([
    ...sessions.filter((s) => s.edited_at).map((s) => s.id),
    ...logs.filter((r) => r.logged_at || isChangedRow(r)).map((r) => r.session_id),
  ])
  // The training day picked for a session stays picked.
  await Promise.all(sessions.filter((s) => !keptIds.has(s.id)).map((s) => switchSessionDay(s.id, s.day_index)))
  return { kept: [...new Set(sessions.filter((s) => keptIds.has(s.id)).map((s) => s.athlete_id))] }
}

export async function updateSession(sessionId, patch) {
  const { error } = await supabase.from('floor_sessions').update(patch).eq('id', sessionId)
  if (error) throw error
}

// "Cancel" — clears everything logged for this athlete+date (cascades to
// floor_logs) and lets the next load re-seed clean from the program.
export async function deleteSession(sessionId) {
  const { error } = await supabase.from('floor_sessions').delete().eq('id', sessionId)
  if (error) throw error
}

import { supabase } from '../../lib/supabase'

// Lightweight list for the program switcher / saved-programs list — full
// constraints are only fetched when a specific program is opened.
export async function fetchPrograms(facilityId) {
  const { data, error } = await supabase
    .from('programs')
    .select('id, name, system, start_date, constraints, created_at')
    .eq('facility_id', facilityId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data
}

export async function fetchProgram(id) {
  const { data, error } = await supabase
    .from('programs')
    .select('id, name, system, constraints, start_date')
    .eq('id', id)
    .single()
  if (error) throw error
  return data
}

export async function createProgram(facilityId, { name, system, constraints, startDate }) {
  const { data, error } = await supabase
    .from('programs')
    .insert({ facility_id: facilityId, name, system, constraints, start_date: startDate })
    .select('id, name, system, constraints, start_date')
    .single()
  if (error) throw error
  return data
}

// Id-based, not name-based: save either creates a new row or updates the
// currently-open one, never matches/overwrites by name.
export async function updateProgram(id, { name, system, constraints, startDate }) {
  const { data, error } = await supabase
    .from('programs')
    .update({ name, system, constraints, start_date: startDate })
    .eq('id', id)
    .select('id, name, system, constraints, start_date')
    .single()
  if (error) throw error
  return data
}

// The database cleans up after it: calendar edits go with the program
// (cascade) and its athletes fall back to the default (0012 trigger).
// Logged Floor Log sets don't point at programs, so they stay.
export async function deleteProgram(id) {
  // RLS refuses by deleting nothing, not by erroring — so ask for the row back.
  const { data, error } = await supabase.from('programs').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data.length) throw new Error('That program could not be deleted.')
}

// ---------- program edits (0015) — see engine/edits.js ----------

const EDIT_COLS = 'id, facility_id, program_id, athlete_id, day_index, week_from, week_to, block_index, row_index, original_ex, exercise, vol, tempo, removed, created_at'

// athleteId undefined → every edit on the program (coach calendar).
// athleteId set → the whole-program edits plus that athlete's own
// (Floor Log). RLS already limits an athlete login to those.
export async function fetchProgramEdits(programId, athleteId) {
  let q = supabase.from('program_edits').select(EDIT_COLS).eq('program_id', programId)
  if (athleteId) q = q.or(`athlete_id.is.null,athlete_id.eq.${athleteId}`)
  const { data, error } = await q
  if (error) throw error
  return data
}

// One spot (exercise) on one program day, at one level (whole program, or
// one athlete). `scope` 'day' = that week only, 'forward' = that week and
// every week after.
function spotQuery(q, s) {
  q = q.eq('program_id', s.programId).eq('day_index', s.dayIndex)
    .eq('block_index', s.blockIndex).eq('row_index', s.rowIndex).eq('original_ex', s.originalEx)
  return s.athleteId ? q.eq('athlete_id', s.athleteId) : q.is('athlete_id', null)
}

// Clears what this level has from `week` on (forward) or on `week` alone
// (day). A forward edit that started earlier is ended the week before, so
// earlier weeks keep it.
async function clearSpot(s, scope) {
  if (scope === 'day') {
    const { error } = await spotQuery(supabase.from('program_edits').delete(), s).eq('week_from', s.week).eq('week_to', s.week)
    if (error) throw error
    return
  }
  const { error: delErr } = await spotQuery(supabase.from('program_edits').delete(), s).gte('week_from', s.week)
  if (delErr) throw delErr
  const { data: running, error: selErr } = await spotQuery(supabase.from('program_edits').select('id, week_to'), s).lt('week_from', s.week)
  if (selErr) throw selErr
  const cut = running.filter((e) => e.week_to == null || e.week_to >= s.week)
  if (cut.length) {
    const { error } = await supabase.from('program_edits').update({ week_to: s.week - 1 }).in('id', cut.map((e) => e.id))
    if (error) throw error
  }
}

// change = { exercise, vol, tempo, removed } — null/missing fields keep
// what's underneath. It replaces what this level had for the spot.
export async function saveProgramEdit(facilityId, s, scope, change) {
  await clearSpot(s, scope)
  const fields = {
    exercise: change.exercise ?? null, vol: change.vol ?? null,
    tempo: change.tempo ?? null, removed: change.removed ?? null,
  }
  if (Object.values(fields).every((v) => v == null)) return
  const { error } = await supabase.from('program_edits').insert({
    facility_id: facilityId, program_id: s.programId, athlete_id: s.athleteId || null,
    day_index: s.dayIndex, week_from: s.week, week_to: scope === 'day' ? s.week : null,
    block_index: s.blockIndex, row_index: s.rowIndex, original_ex: s.originalEx,
    ...fields,
  })
  if (error) throw error
}

// Back to the plan at this level. 'forward' clears it from this week on.
// 'day' clears a one-day edit — and if a longer edit still covers this
// week, pins this one day back to `planned` (what's underneath).
export async function resetProgramEdit(facilityId, s, scope, stillCovered, planned) {
  await clearSpot(s, scope)
  if (scope === 'day' && stillCovered) await saveProgramEdit(facilityId, s, 'day', planned)
}

// "+ Add exercise" on a block. a = { programId, athleteId, dayIndex, week,
// blockIndex, key } (key = engine/edits addKey(block)).
export async function addDayExercise(facilityId, a, scope, { exercise, vol, tempo }) {
  const { data, error } = await supabase.from('program_edits').insert({
    facility_id: facilityId, program_id: a.programId, athlete_id: a.athleteId || null,
    day_index: a.dayIndex, week_from: a.week, week_to: scope === 'day' ? a.week : null,
    block_index: a.blockIndex, row_index: 0, original_ex: a.key, exercise, vol, tempo,
  }).select(EDIT_COLS).single()
  if (error) throw error
  return data
}

// Removes an added exercise on `week` only ('day') or from `week` on
// ('forward'). A run that goes past this week is split around it.
export async function removeDayExercise(edit, week, scope) {
  const del = async () => {
    const { error } = await supabase.from('program_edits').delete().eq('id', edit.id)
    if (error) throw error
  }
  const update = async (patch) => {
    const { error } = await supabase.from('program_edits').update(patch).eq('id', edit.id)
    if (error) throw error
  }
  const startsHere = edit.week_from >= week
  const end = edit.week_to // null = through week 52
  if (scope === 'forward') {
    // Later pieces of the same add (left by an earlier one-day removal)
    // go too — "from this week on" means all of them.
    let later = supabase.from('program_edits').delete()
      .eq('program_id', edit.program_id).eq('day_index', edit.day_index).eq('block_index', edit.block_index)
      .eq('original_ex', edit.original_ex).eq('exercise', edit.exercise).gt('week_from', week).neq('id', edit.id)
    later = edit.athlete_id ? later.eq('athlete_id', edit.athlete_id) : later.is('athlete_id', null)
    const { error } = await later
    if (error) throw error
    return startsHere ? del() : update({ week_to: week - 1 })
  }
  // 'day'
  const afterFrom = week + 1
  const hasAfter = week < 52 && (end == null || end >= afterFrom)
  if (startsHere && !hasAfter) return del()
  if (startsHere) return update({ week_from: afterFrom })
  await update({ week_to: week - 1 })
  if (hasAfter) {
    const { id, created_at, ...rest } = edit
    void id
    const { error } = await supabase.from('program_edits').insert({ ...rest, week_from: afterFrom, week_to: end, created_at })
    if (error) throw error
  }
}

// Changes an added exercise on `week` only ('day') or from `week` on
// ('forward'). The new version goes in first, keeping its place in the list;
// then the old one is taken off those weeks.
export async function changeDayExercise(edit, week, scope, { exercise, vol, tempo }) {
  const { id, ...rest } = edit
  void id
  const { error } = await supabase.from('program_edits').insert({
    ...rest, week_from: week, week_to: scope === 'day' ? week : null, exercise, vol, tempo,
  })
  if (error) throw error
  await removeDayExercise(edit, week, scope)
}

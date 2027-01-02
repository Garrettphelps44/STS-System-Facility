// Date -> session resolution for Floor Log. Reuses Build Program's own
// engine rather than reading program_weeks (which no module actually
// populates — resolveSession() is a pure function of constraints/week/
// day, so program_weeks was never needed for this).
import { DAYS, addDays, isoToDate } from '../build-program/constants'
import { buildCalMap } from '../build-program/calendar'
import { codeLetter, resolveSession } from '../build-program/engine/session'
import { wkMatch } from '../build-program/engine/workload'
import { applyEdits } from '../build-program/engine/edits'
import { coreAmount, isEach, measureOf, parseAmount, repsNumber } from '../build-program/engine/amount'

// Floor Log's numbered sections. Lift rows keep exercise_index 0-99;
// warm-up, coordination, speed and finisher rows have their own ranges, so
// the index alone says which section a saved row belongs to.
export const SECTION_BASE = { warmup: 100, coord: 150, cond: 200, finisher: 300 }
export const isSectionIndex = (i) => i >= SECTION_BASE.warmup
// The first index of the range `i` falls in (0 = lift), and where it ends.
export const rangeBase = (i) => Object.values(SECTION_BASE).filter((b) => i >= b).pop() ?? 0
export const rangeEnd = (base) => Object.values(SECTION_BASE).find((b) => b > base) ?? Infinity

// A warm-up / speed row the athlete or coach changed on Floor Log. Kept in
// `purpose` (no column of its own); such a day is never re-seeded.
const CHANGED = ' · changed'
export const isChangedRow = (row) => String(row?.purpose || '').endsWith(CHANGED)
export const purposeLabel = (purpose) => String(purpose || '').replace(CHANGED, '')
export const markChanged = (purpose) => purposeLabel(purpose) + CHANGED

// Which plan exercise each logged one is: by its tag, else (days opened before
// tags, or a program since changed) by name, then by its place's purpose.
// `plan` is resolveDaySession().plan. Returns exercise_index -> plan position.
export function matchPlan(slots, plan) {
  const found = new Map()
  const used = new Set()
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase()
  const pass = (test) => slots.forEach((s) => {
    if (found.has(s.exercise_index) || !s.prescribed) return
    const at = plan.findIndex((p, i) => !used.has(i) && p.base === rangeBase(s.exercise_index) && test(s, p))
    if (at >= 0) { found.set(s.exercise_index, at); used.add(at) }
  })
  const purposeIs = (s, p) => purposeLabel(s.purpose) === p.purpose
  pass((s, p) => s.program_key === p.programKey && (same(s.prescribed, p.name) || purposeIs(s, p)))
  pass((s, p) => same(s.prescribed, p.name) && purposeIs(s, p))
  pass((s, p) => same(s.prescribed, p.name))
  pass((s, p) => p.purpose !== 'Added' && purposeIs(s, p))
  return found
}

// A day's exercises in the program's order, and which the program has taken
// off (`hidden`). Nothing stored is moved or changed. One with a ticked set is
// never hidden; one added on Floor Log goes after the program's.
export function arrange(slots, plan) {
  const found = matchPlan(slots, plan)
  const last = {}
  const place = new Map()
  const hidden = new Set()
  ;[...slots].sort((a, b) => a.exercise_index - b.exercise_index).forEach((s) => {
    const base = rangeBase(s.exercise_index)
    const at = found.get(s.exercise_index)
    if (at != null) {
      last[base] = at
      place.set(s.exercise_index, at)
      if (plan[at].removed && !s.sets.some((set) => set.logged_at)) hidden.add(s.exercise_index)
    } else {
      // A program exercise no longer in the plan stays where it was.
      place.set(s.exercise_index, s.prescribed ? (last[base] ?? -1) + 0.5 : Number.MAX_SAFE_INTEGER)
    }
  })
  return { slots: [...slots].sort((a, b) => place.get(a.exercise_index) - place.get(b.exercise_index) || a.exercise_index - b.exercise_index), hidden }
}

// Ported from reference/reference:Index.html (setsRepsFrom, ~line 3118).
// Assessment reads its movements' doses with it.
export function setsRepsFrom(vol) {
  const rx = String(vol).split(' ')[0]
  const m = rx.match(/^(\d+)\s*[x×]\s*(\d+)/i)
  return { rx, sets: m ? +m[1] : 1, reps: m ? +m[2] : null }
}

export function isBarbellMovement(key) {
  return /(^|\s)bb |^back squat|^front squat|conventional deadlift|trap bar/.test(key || '')
}

// Ported from reference/reference:Index.html (roundPlate, ~line 3138) —
// rounds an auto-prescribed weight to a plate-friendly number.
export function roundPlate(v, key) {
  const r = Math.max(5, Math.round(v / 5) * 5)
  return isBarbellMovement(key) ? Math.max(45, r) : r
}

// What Floor Log fills in from the plan: how many sets ("1–2" takes the low
// number) and each set's reps, time or distance, and tempo.
function doseOf(amount) {
  return {
    setCount: Math.min(Math.max(parseInt(amount.sets, 10) || 1, 1), 20),
    reps: repsNumber(amount.reps),
    each_side: repsNumber(amount.reps) != null && isEach(amount.reps),
    tempo: amount.tempo || null,
    ...measureOf(amount.reps),
  }
}

// The reps the workload math uses: per-side reps count for both sides (the
// reps table stops at 120).
export const countedReps = (set) => (set.each_side && set.reps != null ? Math.min(Number(set.reps) * 2, 120) : set.reps)

export function contextFor(program) {
  const c = program.constraints || {}
  return { system: program.system, sessionLength: c.sessionLength, equipment: c.equipment, skill: c.skill, sport: c.sport }
}

// The program's training days, in week order, as built in Build Program
// (e.g. Mon/Tue/Thu/Fri -> Day 1-4 = Sessions A-D). These are the choices
// a coach picks from in Floor Log.
export function programDays(program) {
  const days = (program?.constraints || {}).days || {}
  return DAYS.filter((d) => days[d]).map((weekday, index) => ({ index, weekday, type: days[weekday], code: codeLetter(index) }))
}

// Program week (1-52) a date falls in, counted from the Monday of the
// program's start week — whether or not the date itself is a program day.
// null outside the program's 52 weeks.
export function weekOfDate(program, dateISO) {
  if (!program?.start_date || !dateISO) return null
  const start = isoToDate(program.start_date)
  const startMon = addDays(start, -((start.getDay() + 6) % 7))
  const diff = Math.round((isoToDate(dateISO) - startMon) / 86400000)
  const week = Math.floor(diff / 7) + 1
  return diff >= 0 && week <= 52 ? week : null
}

// Resolves one athlete's session on a date against a saved program.
//
// By default the day is whatever the program has scheduled on that date
// (buildCalMap only has entries for actual scheduled training days, so
// "no entry" covers every off-day case: rest day, before the program's
// start, after week 52). `chosenDayIndex` (the session's day_index — the
// program day the coach picked for this athlete, 0 = Day 1) overrides
// that: same week as the date, but that program day's session. That's how
// athletes in the same group can be on different days, including doing a
// program day on a date the program has off.
//
// `edits` (program_edits rows) + `athleteId` lay the coach's calendar edits
// over the generated day — whole-program ones, then that athlete's own.
export function resolveDaySession(program, dateISO, chosenDayIndex = null, edits = null, athleteId = null) {
  if (!program || !program.start_date) return { offday: true, prescribed: [], sections: [], finisher: [], plan: [], defaultDayIndex: null }
  const days = (program.constraints || {}).days || {}
  const activeDayNames = DAYS.filter((d) => days[d])
  const hit = buildCalMap(program.start_date, days)[dateISO]
  const defaultDayIndex = hit ? hit.di : null
  const dayIndex = chosenDayIndex != null && chosenDayIndex < activeDayNames.length ? chosenDayIndex : defaultDayIndex
  const week = hit ? hit.week : weekOfDate(program, dateISO)
  if (dayIndex == null || week == null) {
    return { offday: true, prescribed: [], sections: [], finisher: [], plan: [], week, defaultDayIndex, trainingDays: activeDayNames.length }
  }

  const wd = activeDayNames[dayIndex]
  const cx = contextFor(program)
  const generated = resolveSession(week, dayIndex, days[wd], cx)
  const sess = applyEdits(generated, edits || [], { dayIndex, athleteId })

  // `prescribed` = the lift rows; `sections` = warm-up, coordination, speed
  // and finisher rows — everything Build Program shows for the day. A lift that isn't in the exercise database
  // (some of the program's own, or a facility's) keeps its name, with no
  // coefficient. Exercises the coach removed from the day are left out, but
  // stay in `plan` — every row in the program's order.
  const plan = []
  const prescribed = []
  const sections = []
  const next = { ...SECTION_BASE }
  let finisher = []
  sess.blocks.forEach((b) => {
    if (b.kind === 'finisher') finisher = b.ideas || []
    // (The finisher has rows only once edits are laid over it.)
    ;(b.rows || []).forEach((row) => {
      plan.push({ programKey: row.programKey, base: b.kind === 'lift' ? 0 : SECTION_BASE[b.kind], name: row.ex, purpose: row.purpose, removed: !!row.removed })
      if (row.removed) return
      const amount = row.amount || parseAmount(row.vol)
      if (b.kind !== 'lift') {
        const target = coreAmount(amount) || amount.note
        sections.push({ index: next[b.kind]++, exercise: row.ex, target, prescribed: row.ex, purpose: row.purpose, program_key: row.programKey, ...doseOf(amount) })
        return
      }
      const exercise = row.wkKey || wkMatch(row.ex) || row.ex
      // Sets x reps when there is one, else the plan's own words.
      const target = amount.sets && amount.reps ? coreAmount(amount) : String(row.vol).split(' ')[0]
      prescribed.push({ exercise, target, prescribed: row.ex, purpose: row.purpose, program_key: row.programKey, ...doseOf(amount) })
    })
  })

  return { offday: false, week, wd, dayIndex, defaultDayIndex, trainingDays: activeDayNames.length, code: sess.code, prescribed, sections, finisher, plan }
}

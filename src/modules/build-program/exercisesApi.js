import { supabase } from '../../lib/supabase'
import { EXNAMES } from './engine/workload'

// The facility's own exercises (custom_exercises, 0016) — movements that
// aren't in the built-in exercise database. Names only: no workload
// coefficient, so no ASC value.
export async function fetchCustomExercises(facilityId) {
  const { data, error } = await supabase
    .from('custom_exercises')
    .select('id, name')
    .eq('facility_id', facilityId)
    .order('name')
  if (error) throw error
  return data.map((r) => r.name)
}

export async function addCustomExercise(facilityId, name) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ')
  if (!clean) throw new Error('Type the exercise name.')
  if (EXNAMES.some((n) => n.toLowerCase() === clean.toLowerCase())) return clean
  const { error } = await supabase.from('custom_exercises').insert({ facility_id: facilityId, name: clean })
  // 23505 = already on the list (another coach added it) — fine, use it.
  if (error && error.code !== '23505') throw error
  return clean
}

// The built-in list plus the facility's own, de-duplicated ignoring case.
export function mergeExerciseNames(base, custom) {
  const seen = new Set(base.map((n) => n.toLowerCase()))
  return [...base, ...custom.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()))]
}

// What the box holds, next to the list: a listed exercise, or a new name.
// `maybe` = a new name that also partly matches listed ones, so it might
// just be an unfinished search.
export function checkExercise(value, names = EXNAMES, custom = []) {
  const name = String(value || '').trim().replace(/\s+/g, ' ')
  const all = mergeExerciseNames(names, custom)
  const lc = name.toLowerCase()
  const hit = all.find((n) => n.toLowerCase() === lc)
  if (hit) return { name: hit, isNew: false, maybe: false }
  return { name, isNew: !!name, maybe: !!name && all.some((n) => n.toLowerCase().includes(lc)) }
}

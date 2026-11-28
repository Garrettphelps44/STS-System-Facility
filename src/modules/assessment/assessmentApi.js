import { supabase } from '../../lib/supabase'
import { computePSC, PSC_LIFTS } from './assessMoves'

export async function fetchAssessment(facilityId, athleteId) {
  const { data, error } = await supabase
    .from('assessments')
    .select('id, psc, weights, ref_per_day, assessed_on')
    .eq('facility_id', facilityId)
    .eq('athlete_id', athleteId)
    .maybeSingle()
  if (error) throw error
  return data
}

// One row per athlete, overwritten each time — matches the reference's
// a.assessment blob (no history).
export async function saveAssessment(facilityId, athleteId, { psc, weights, refPerDay, assessedOn }) {
  const { data, error } = await supabase
    .from('assessments')
    .upsert(
      { facility_id: facilityId, athlete_id: athleteId, psc, weights, ref_per_day: refPerDay, assessed_on: assessedOn },
      { onConflict: 'athlete_id' }
    )
    .select('id, psc, weights, ref_per_day, assessed_on')
    .single()
  if (error) throw error
  return data
}

// Keeps every saved PSC in step with the current formula and the athlete's
// current height: recomputes each of the facility's assessments from its
// saved weights and rewrites the ones that changed. Run when a coach opens
// Assessment, Floor Log or Reports, so nobody needs re-testing when the
// PSC math changes (it did: PSC lifts only, as the weekly number) or a
// height is corrected. An assessment with no PSC lift entered is left as is.
export async function syncAssessmentPSCs(facilityId) {
  const [{ data: rows, error }, { data: aths, error: athErr }] = await Promise.all([
    supabase.from('assessments').select('id, athlete_id, psc, weights').eq('facility_id', facilityId),
    supabase.from('athletes').select('id, height_feet, height_inches').eq('facility_id', facilityId),
  ])
  if (error) throw error
  if (athErr) throw athErr
  const byId = Object.fromEntries(aths.map((a) => [a.id, a]))
  const stale = rows
    .map((r) => {
      const a = byId[r.athlete_id]
      if (!a || a.height_feet == null) return null
      const psc = computePSC(r.weights || {}, a.height_feet, a.height_inches)
      return psc != null && Math.abs(psc - Number(r.psc)) > 0.005 ? { id: r.id, psc } : null
    })
    .filter(Boolean)
  for (const r of stale) {
    const { error: upErr } = await supabase.from('assessments').update({ psc: r.psc, ref_per_day: PSC_LIFTS.length }).eq('id', r.id)
    if (upErr) throw upErr
  }
  return stale.length
}

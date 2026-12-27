import { supabase } from '../../lib/supabase'
import { fetchAllRows } from '../../lib/fetchAllRows'

const COLS = 'id, athlete_id, token, expires_at, redeemed_at'

// Who already has an athlete login, and every athlete invite made so far.
// Owner/coach only — RLS returns neither to an athlete.
export async function fetchInviteState(facilityId) {
  const [members, invites] = await Promise.all([
    fetchAllRows(() => supabase
      .from('facility_members')
      .select('athlete_id')
      .eq('facility_id', facilityId)
      .eq('role', 'athlete')
      .order('user_id')),
    fetchAllRows(() => supabase
      .from('invites')
      .select(COLS)
      .eq('facility_id', facilityId)
      .eq('role', 'athlete')
      .order('id')),
  ])
  return { joined: new Set(members.map((m) => m.athlete_id)), invites }
}

// One single-use link per athlete, in one insert — all or none.
export async function createAthleteInvites(facilityId, athleteIds) {
  if (!athleteIds.length) return []
  const { data, error } = await supabase
    .from('invites')
    .insert(athleteIds.map((id) => ({ facility_id: facilityId, role: 'athlete', athlete_id: id })))
    .select(COLS)
  if (error) throw error
  return data
}

// The invite of this athlete's that still works, the longest-lived first.
export function openInvite(invites, athleteId, now = Date.now()) {
  return invites
    .filter((i) => i.athlete_id === athleteId && !i.redeemed_at && Date.parse(i.expires_at) > now)
    .sort((a, b) => Date.parse(b.expires_at) - Date.parse(a.expires_at))[0] || null
}

// 'joined' | 'waiting' | 'expired' | 'none'
export function inviteStatus({ joined, invites }, athleteId, now = Date.now()) {
  if (joined.has(athleteId)) return 'joined'
  if (openInvite(invites, athleteId, now)) return 'waiting'
  return invites.some((i) => i.athlete_id === athleteId && !i.redeemed_at) ? 'expired' : 'none'
}

export const inviteLink = (token) => `${window.location.origin}${window.location.pathname}?invite=${token}`

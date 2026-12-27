import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { supabase, arrivedFromResetLink } from '../lib/supabase'
import * as brandingApi from '../modules/branding/brandingApi'
import { applyBrandingVars } from '../theme/applyBranding'

// Stashes the intent behind a signup ('create a facility' vs 'join one via
// invite token') across the gap between auth.signUp() and the moment a real
// session exists — which, if email confirmation is on, isn't until the user
// clicks the link in their inbox and comes back to sign in. See runPendingSignup.
const PENDING_KEY = 'sts_pending_signup'

// Which of a user's several facility_members rows is "active" — per-user
// because the same browser could see different logins over time.
const currentFacilityKey = (userId) => `sts_current_facility:${userId}`

// Set while someone who followed a reset link hasn't chosen the new
// password yet, so a reload doesn't skip the screen.
const RECOVERY_KEY = 'sts_recovering'

const AuthContext = createContext(null)

// redeem_invite / create_facility errors in words a coach or athlete can act on.
function friendlySetupError(message) {
  const m = String(message || '')
  if (/already used/i.test(m)) return 'This invite link has already been used. Ask your coach for a new one.'
  if (/expired/i.test(m)) return 'This invite link has expired. Ask your coach for a new one.'
  if (/not found/i.test(m)) return "That invite code wasn't found — check it, or ask your coach for a new link."
  if (/already a member/i.test(m)) return "You're already part of this facility."
  return m || 'Something went wrong.'
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [memberships, setMemberships] = useState([])
  const [currentFacilityId, setCurrentFacilityId] = useState(null)
  const [branding, setBranding] = useState(null)
  const [loading, setLoading] = useState(true)
  const [bootstrapError, setBootstrapError] = useState(null)
  // True while a session's memberships are being worked out (including the
  // invite / new-facility step right after signing up), so the app can show
  // "Setting up…" only while that's actually happening.
  const [settingUp, setSettingUp] = useState(false)
  const pendingRun = useRef(null)
  const [recovering, setRecovering] = useState(() => {
    if (arrivedFromResetLink) sessionStorage.setItem(RECOVERY_KEY, '1')
    return sessionStorage.getItem(RECOVERY_KEY) === '1'
  })
  const endRecovery = useCallback(() => {
    sessionStorage.removeItem(RECOVERY_KEY)
    setRecovering(false)
  }, [])

  const membership = currentFacilityId
    ? memberships.find((m) => m.facilityId === currentFacilityId) ?? null
    : null

  // Every row this login belongs to, not just one — a user can be owner of
  // their own facility and coach/owner at any number of client facilities.
  const loadMemberships = useCallback(async (userId) => {
    const { data, error } = await supabase
      .from('facility_members')
      .select('facility_id, role, athlete_id, facilities(name)')
      .eq('user_id', userId)
    if (error) {
      console.error('loadMemberships failed', error)
      return []
    }
    return (data ?? []).map((row) => ({
      facilityId: row.facility_id,
      role: row.role,
      athleteId: row.athlete_id,
      facilityName: row.facilities?.name ?? 'Facility',
    }))
  }, [])

  // Runs the signup intent stashed by SignUp.jsx, once a session actually
  // exists. Only fires when the user has no membership yet, so it can't
  // re-fire (or fire for the wrong facility) once someone is already set up.
  //
  // supabase-js returns RPC failures as { error } rather than throwing, so
  // each result is checked — a failed invite ("already used", "expired")
  // used to be silently dropped, leaving the new login on "Setting up your
  // account…" forever. Single-flight: getSession and onAuthStateChange both
  // resolve the same new session, and the invite must only be redeemed once.
  const runPendingSignup = useCallback(() => {
    if (pendingRun.current) return pendingRun.current
    pendingRun.current = (async () => {
      const raw = localStorage.getItem(PENDING_KEY)
      if (!raw) return
      let pending
      try {
        pending = JSON.parse(raw)
      } catch {
        localStorage.removeItem(PENDING_KEY)
        return
      }
      let result = { error: null }
      try {
        if (pending.type === 'create') {
          result = await supabase.rpc('create_facility', { p_name: pending.name })
        } else if (pending.type === 'join') {
          result = await supabase.rpc('redeem_invite', { p_token: pending.token })
        }
      } catch (err) {
        result = { error: err }
      }
      localStorage.removeItem(PENDING_KEY)
      if (result.error) setBootstrapError(friendlySetupError(result.error.message))
    })().finally(() => { pendingRun.current = null })
    return pendingRun.current
  }, [])

  // Picks which facility should be active: whatever this login last had
  // selected, if that membership still exists, otherwise just the first one.
  const pickCurrentFacility = useCallback((userId, rows) => {
    if (rows.length === 0) return null
    const stored = localStorage.getItem(currentFacilityKey(userId))
    return rows.some((r) => r.facilityId === stored) ? stored : rows[0].facilityId
  }, [])

  const resolveSession = useCallback(async (nextSession) => {
    setSession(nextSession)
    if (!nextSession) {
      setMemberships([])
      setCurrentFacilityId(null)
      return
    }
    setSettingUp(true)
    try {
      let rows = await loadMemberships(nextSession.user.id)
      if (rows.length === 0 && (localStorage.getItem(PENDING_KEY) || pendingRun.current)) {
        await runPendingSignup()
        rows = await loadMemberships(nextSession.user.id)
      }
      setMemberships(rows)
      setCurrentFacilityId(pickCurrentFacility(nextSession.user.id, rows))
    } finally {
      setSettingUp(false)
    }
  }, [loadMemberships, runPendingSignup, pickCurrentFacility])

  useEffect(() => {
    let active = true

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!active) return
      await resolveSession(session)
      if (active) setLoading(false)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        sessionStorage.setItem(RECOVERY_KEY, '1')
        setRecovering(true)
      }
      if (event === 'SIGNED_OUT' || event === 'USER_UPDATED') endRecovery()
      resolveSession(nextSession)
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [resolveSession, endRecovery])

  const loadBranding = useCallback(async (facilityId) => {
    if (!facilityId) return null
    try {
      return await brandingApi.fetchBranding(facilityId)
    } catch (err) {
      console.error('loadBranding failed', err)
      return null
    }
  }, [])

  // Keyed on currentFacilityId, not on login — this is what makes the
  // Phase 5 facility switcher and Phase 5.5 branding interact correctly:
  // switching facilities re-fires this and repaints --green/--green-dim
  // for whichever facility is now active. currentFacilityId going to
  // null on sign-out resets to the STS default the same way.
  useEffect(() => {
    let active = true
    loadBranding(currentFacilityId).then((b) => {
      if (!active) return
      setBranding(b)
      applyBrandingVars(b)
    })
    return () => { active = false }
  }, [currentFacilityId, loadBranding])

  const refreshBranding = useCallback(async () => {
    const b = await loadBranding(currentFacilityId)
    setBranding(b)
    applyBrandingVars(b)
  }, [currentFacilityId, loadBranding])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    setMemberships([])
    setCurrentFacilityId(null)
  }, [])

  const updatePassword = useCallback(async (password) => {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw error
    endRecovery()
  }, [endRecovery])

  // Re-reads this login's membership rows without touching which facility
  // is currently active (unless that one no longer exists — e.g. removed).
  const refreshMemberships = useCallback(async () => {
    if (!session) return
    const rows = await loadMemberships(session.user.id)
    setMemberships(rows)
    setCurrentFacilityId((prev) =>
      rows.some((r) => r.facilityId === prev) ? prev : (rows[0]?.facilityId ?? null)
    )
  }, [session, loadMemberships])

  // A signed-in login with no facility (e.g. its invite failed at sign-up)
  // can enter an invite code here instead of being stuck.
  const joinWithInvite = useCallback(async (token) => {
    if (!session) return
    setBootstrapError(null)
    const { error } = await supabase.rpc('redeem_invite', { p_token: String(token).trim() })
    if (error) throw new Error(friendlySetupError(error.message))
    const rows = await loadMemberships(session.user.id)
    setMemberships(rows)
    setCurrentFacilityId(rows[0]?.facilityId ?? null)
  }, [session, loadMemberships])

  const switchFacility = useCallback((facilityId) => {
    if (!session) return
    if (!memberships.some((m) => m.facilityId === facilityId)) return
    localStorage.setItem(currentFacilityKey(session.user.id), facilityId)
    setCurrentFacilityId(facilityId)
  }, [session, memberships])

  return (
    <AuthContext.Provider
      value={{
        session,
        membership,
        memberships,
        switchFacility,
        branding,
        refreshBranding,
        loading,
        bootstrapError,
        settingUp,
        joinWithInvite,
        signOut,
        recovering,
        updatePassword,
        refreshMembership: refreshMemberships,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export { PENDING_KEY }

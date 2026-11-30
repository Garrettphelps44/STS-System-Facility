import { useState } from 'react'
import { useAuth } from './AuthContext'

// A signed-in login that isn't part of any facility — usually because its
// invite failed at sign-up (already used, expired). Shows why, and lets
// them enter a (new) invite code right here instead of being stuck.
export function NoFacility() {
  const { session, bootstrapError, joinWithInvite, signOut } = useAuth()
  const [code, setCode] = useState(() => new URLSearchParams(window.location.search).get('invite') || '')
  const [error, setError] = useState('')
  const [joining, setJoining] = useState(false)

  async function handleJoin(e) {
    e.preventDefault()
    if (!code.trim()) return
    setJoining(true)
    setError('')
    try {
      await joinWithInvite(code)
    } catch (err) {
      setError(err.message)
      setJoining(false)
    }
  }

  return (
    <div className="wrap" style={{ maxWidth: 420 }}>
      <div className="brandbar login-card">
        <div className="brandbar-left">
          <img className="logo-s" src="/logo-s.png" alt="STS logo" />
          <div className="name">STRENGTH THROUGH <span>SYSTEMS</span></div>
        </div>
      </div>
      <form className="panel" onSubmit={handleJoin}>
        <p className="eyebrow">Almost there</p>
        <h2>Join your facility</h2>
        <p className="sub">
          Signed in as {session?.user?.email}. This login isn't linked to a facility yet — enter the invite code from your coach.
        </p>
        {bootstrapError && !error && <p className="error-text" role="alert">{bootstrapError}</p>}
        <label className="field">
          <span className="lab">Invite code</span>
          <input required autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={joining}>{joining ? 'Joining…' : 'Join'}</button>
        <button className="btn ghost" type="button" onClick={signOut} style={{ marginTop: 10 }}>Sign out</button>
      </form>
    </div>
  )
}

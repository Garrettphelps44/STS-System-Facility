import { useState } from 'react'
import { supabase, badEmailLink, authErrorText } from '../lib/supabase'
import { ForgotPassword } from './PasswordReset'

export function SignIn({ onSwitchToSignUp }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(badEmailLink ? 'That emailed link has expired or was already used. Ask for a new one with “Forgot password?”.' : '')
  const [forgot, setForgot] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })
    setSubmitting(false)
    if (signInError) setError(authErrorText(signInError))
  }

  if (forgot) return <ForgotPassword startEmail={email} onBack={() => setForgot(false)} />

  return (
    <div className="wrap" style={{ maxWidth: 420 }}>
      <div className="brandbar login-card">
        <div className="brandbar-left">
          <img className="logo-s" src="/logo-s.png" alt="STS logo" />
          <div className="name">STRENGTH THROUGH <span>SYSTEMS</span></div>
        </div>
      </div>
      <form className="panel" onSubmit={handleSubmit}>
        <p className="eyebrow">Sign In</p>
        <h2>Welcome back</h2>
        <label className="field">
          <span className="lab">Email</span>
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span className="lab">Password</span>
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={submitting}>Sign in</button>
        <button className="btn ghost" type="button" onClick={() => setForgot(true)} style={{ marginTop: 10 }}>Forgot password?</button>
        <button className="btn ghost" type="button" onClick={onSwitchToSignUp} style={{ marginTop: 10 }}>Need an account? Create one</button>
      </form>
    </div>
  )
}

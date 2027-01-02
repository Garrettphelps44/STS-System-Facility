import { useState } from 'react'
import { supabase, authErrorText } from '../lib/supabase'
import { useAuth } from './AuthContext'

function Frame({ children }) {
  return (
    <div className="wrap" style={{ maxWidth: 420 }}>
      <div className="brandbar login-card">
        <div className="brandbar-left">
          <img className="logo-s" src="/logo-s.png" alt="STS logo" />
          <div className="name">STRENGTH THROUGH <span>SYSTEMS</span></div>
        </div>
      </div>
      {children}
    </div>
  )
}

// "Forgot password?" on Sign In: emails a link back to this site. The reply
// is the same whether or not the address has an account, so this screen
// can't be used to find out who does.
export function ForgotPassword({ startEmail, onBack }) {
  const [email, setEmail] = useState(startEmail || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}${window.location.pathname}`,
    })
    setBusy(false)
    if (resetError) setError(authErrorText(resetError, 'We couldn’t send the email just now. Try again in a few minutes.'))
    else setSent(true)
  }

  return (
    <Frame>
      <form className="panel" onSubmit={handleSubmit}>
        <p className="eyebrow">Reset password</p>
        <h2>Forgot your password?</h2>
        {sent ? (
          <p className="sub" role="status">If there’s an account for {email.trim()}, a reset link is on its way. Check the spam folder if it doesn’t show up.</p>
        ) : (
          <>
            <p className="sub">Enter your email and we’ll send you a link to set a new one.</p>
            <label className="field">
              <span className="lab">Email</span>
              <input type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            {error && <p className="error-text" role="alert">{error}</p>}
            <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Email me a link'}</button>
          </>
        )}
        <button className="btn ghost" type="button" onClick={onBack} style={{ marginTop: 10 }}>Back to sign in</button>
      </form>
    </Frame>
  )
}

// Where the emailed link lands: the link signs the person in, and they pick
// a new password before going on to the app.
export function SetPassword() {
  const { updatePassword, signOut } = useAuth()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (password !== again) return setError('The two passwords don’t match.')
    setError('')
    setBusy(true)
    try {
      await updatePassword(password)
    } catch (err) {
      setError(authErrorText(err))
      setBusy(false)
    }
  }

  return (
    <Frame>
      <form className="panel" onSubmit={handleSubmit}>
        <p className="eyebrow">Reset password</p>
        <h2>Set a new password</h2>
        <label className="field">
          <span className="lab">New password</span>
          <input type="password" required minLength={6} autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="field">
          <span className="lab">New password again</span>
          <input type="password" required minLength={6} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
        <button className="btn ghost" type="button" onClick={signOut} disabled={busy} style={{ marginTop: 10 }}>Cancel and sign out</button>
      </form>
    </Frame>
  )
}

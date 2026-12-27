import { useState } from 'react'
import { AuthProvider, useAuth } from './auth/AuthContext'
import { SignIn } from './auth/SignIn'
import { SignUp } from './auth/SignUp'
import { SetPassword } from './auth/PasswordReset'
import { NoFacility } from './auth/NoFacility'
import { AppShell } from './app/AppShell'
import { SharedReportPage } from './modules/reports/SharedReportPage'

function Gate() {
  const { session, membership, loading, settingUp, recovering } = useAuth()
  const [screen, setScreen] = useState(
    new URLSearchParams(window.location.search).has('invite') ? 'signup' : 'signin'
  )

  if (loading) return <p className="wrap sub">Loading…</p>

  if (!session) {
    return screen === 'signin' ? (
      <SignIn onSwitchToSignUp={() => setScreen('signup')} />
    ) : (
      <SignUp onSwitchToSignIn={() => setScreen('signin')} />
    )
  }

  if (recovering) return <SetPassword />

  if (!membership) {
    // Still joining / creating the facility → wait. Done and still no
    // facility (the invite failed, or this login was never invited) → say
    // why and let them enter an invite code, instead of spinning forever.
    if (settingUp) return <p className="wrap sub">Setting up your account…</p>
    return <NoFacility />
  }

  return <AppShell />
}

// A share link opens #report=<token> — checked before AuthProvider even
// mounts, so an anonymous visitor never touches the authenticated app
// shell or session state at all, only the one RPC the token is good for.
function App() {
  // #report=<token>[&from=YYYY-MM-DD][&to=YYYY-MM-DD] — the date range the
  // coach had set when making the link.
  const hash = window.location.hash
  if (hash.startsWith('#report=')) {
    const params = new URLSearchParams(hash.slice(1))
    const token = params.get('report')
    if (token) return <SharedReportPage token={token} range={{ from: params.get('from') || '', to: params.get('to') || '' }} />
  }

  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  )
}

export default App

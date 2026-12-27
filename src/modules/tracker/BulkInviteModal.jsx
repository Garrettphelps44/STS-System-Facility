import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import * as api from './invitesApi'

const STATUS = { joined: 'Joined', waiting: 'Waiting', expired: 'Expired', none: 'Not invited' }

const shortDay = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })

// A cell starting = + - @ would run as a formula in a spreadsheet.
function csvCell(s) {
  s = String(s)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function Qr({ make, text }) {
  const qr = make(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
  }
  // 4 blank modules all round, or phone cameras struggle to find it.
  return (
    <svg className="qr" viewBox={`0 0 ${n + 8} ${n + 8}`} shapeRendering="crispEdges" role="img" aria-label="QR code">
      <rect className="qr-bg" width={n + 8} height={n + 8} />
      <path className="qr-fg" d={d} />
    </svg>
  )
}

// Roster → "Invite athletes": links for a whole team (or everyone) at once,
// to hand out as a printed sheet of QR codes or a spreadsheet. Each athlete
// gets their own link, pinned to their roster record.
export function BulkInviteModal({ facilityId, facilityName, athletes, teams, onClose }) {
  const [state, setState] = useState(null) // { joined, invites }
  const [teamId, setTeamId] = useState('')
  const [unpicked, setUnpicked] = useState(() => new Set())
  const [links, setLinks] = useState(null) // [{ id, name, url, expires }]
  const [qrMake, setQrMake] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')

  useEffect(() => {
    let live = true
    api.fetchInviteState(facilityId)
      .then((s) => live && setState(s))
      .catch((err) => live && setError(err.message))
    // Loaded only here, so the rest of the app doesn't carry it.
    import('qrcode-generator')
      .then((m) => live && setQrMake(() => m.default))
      .catch(() => live && setError('The QR code maker didn’t load — the links still work. Reload to try again.'))
    return () => { live = false }
  }, [facilityId])

  const inGroup = useMemo(() => {
    if (!teamId) return athletes
    const members = new Set(teams.find((t) => t.id === teamId)?.members || [])
    return athletes.filter((a) => members.has(a.id))
  }, [athletes, teams, teamId])

  const statusOf = (a) => (state ? api.inviteStatus(state, a.id) : 'none')
  const invitable = inGroup.filter((a) => statusOf(a) !== 'joined')
  const picked = invitable.filter((a) => !unpicked.has(a.id))
  const counts = inGroup.reduce((c, a) => ({ ...c, [statusOf(a)]: (c[statusOf(a)] || 0) + 1 }), {})
  const noHeight = picked.filter((a) => a.height_feet == null).length

  function toggle(id) {
    setUnpicked((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function toggleAll() {
    setUnpicked(picked.length === invitable.length ? new Set(invitable.map((a) => a.id)) : new Set())
  }

  // Reuses a link that still works; makes one for everyone else picked.
  async function makeLinks() {
    setBusy(true)
    setError('')
    try {
      const fresh = await api.fetchInviteState(facilityId) // someone may have joined since this opened
      const wanted = picked.filter((a) => !fresh.joined.has(a.id))
      const made = await api.createAthleteInvites(facilityId, wanted.filter((a) => !api.openInvite(fresh.invites, a.id)).map((a) => a.id))
      const invites = [...fresh.invites, ...made]
      setState({ joined: fresh.joined, invites })
      setLinks(wanted.map((a) => {
        const invite = api.openInvite(invites, a.id)
        return { id: a.id, name: a.name, url: api.inviteLink(invite.token), expires: invite.expires_at }
      }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function download() {
    const rows = [['Name', 'Invite link', 'Link expires'], ...links.map((l) => [l.name, l.url, l.expires.slice(0, 10)])]
    const blob = new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'athlete-invites.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function copy(l) {
    try {
      await navigator.clipboard.writeText(l.url)
      setCopied(l.id)
    } catch {
      setError(`Couldn’t copy — here is ${l.name}’s link: ${l.url}`)
    }
  }

  return (
    <div className="modal-overlay no-print" role="dialog" aria-modal="true" aria-label="Invite athletes">
      <div className="modal-panel invite-bulk">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
          <div>
            <p className="eyebrow" style={{ marginBottom: 2 }}>Roster</p>
            <h2 style={{ fontSize: 16 }}>Invite athletes</h2>
          </div>
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
        </div>

        {error && <p className="error-text" role="alert">{error}</p>}

        {!state ? (
          !error && <p className="sub">Loading…</p>
        ) : links ? (
          <>
            <p className="sub">{links.length} link{links.length !== 1 ? 's' : ''} ready. Each works once, for that athlete only, until its expiry date.</p>
            <div className="ib-actions">
              <button className="btn primary" type="button" onClick={() => window.print()} disabled={!qrMake || !links.length}>Print QR sheet</button>
              <button className="btn ghost" type="button" onClick={download} disabled={!links.length}>Download spreadsheet</button>
              <button className="btn ghost" type="button" onClick={() => { setLinks(null); setCopied('') }}>Back</button>
            </div>
            <ul className="ib-list">
              {links.map((l) => (
                <li key={l.id}>
                  <span className="ib-name">{l.name}</span>
                  <span className="sub">expires {shortDay(l.expires)}</span>
                  <button className="btn ghost btn-small" type="button" onClick={() => copy(l)}>{copied === l.id ? 'Copied ✓' : 'Copy link'}</button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <label className="field">
              <span className="lab">Who</span>
              <select value={teamId} onChange={(e) => { setTeamId(e.target.value); setUnpicked(new Set()) }}>
                <option value="">Everyone on the roster</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <p className="sub" role="status">
              {Object.keys(STATUS).filter((k) => counts[k]).map((k) => `${counts[k]} ${STATUS[k].toLowerCase()}`).join(' · ') || 'No athletes in this group.'}
            </p>
            {invitable.length > 0 && (
              <label className="ib-all">
                <input type="checkbox" checked={picked.length === invitable.length} onChange={toggleAll} />
                Select all
              </label>
            )}
            <ul className="ib-list">
              {inGroup.map((a) => {
                const s = statusOf(a)
                return (
                  <li key={a.id}>
                    <label className="ib-name">
                      <input type="checkbox" checked={s !== 'joined' && !unpicked.has(a.id)} disabled={s === 'joined'} onChange={() => toggle(a.id)} />
                      {a.name}
                    </label>
                    <span className={`ib-status ib-${s}`}>{STATUS[s]}</span>
                  </li>
                )
              })}
            </ul>
            {noHeight > 0 && (
              <p className="sub">{noHeight} of them {noHeight === 1 ? 'has' : 'have'} no height on the Roster. Floor Log needs it to work out workload — you can add it any time.</p>
            )}
            <button className="btn primary" type="button" onClick={makeLinks} disabled={busy || !picked.length}>
              {busy ? 'Making links…' : `Get links (${picked.length})`}
            </button>
          </>
        )}
      </div>

      {links && qrMake && createPortal(
        <div className="invite-sheet">
          {links.map((l) => (
            <div key={l.id} className="is-card">
              <strong>{l.name}</strong>
              <span>{facilityName}</span>
              <Qr make={qrMake} text={l.url} />
              <span>Scan with your phone camera to set up your login.</span>
              <span className="is-url">{l.url}</span>
              <span>Works once · expires {shortDay(l.expires)}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}

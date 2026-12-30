import { useEffect, useRef, useState } from 'react'
import { SYS, SYSFAM } from './engine/systems'
import { EQCATS, PRESETS, EQUIPMENT, equipmentFromCats, catsFromEquipment } from './engine/pool'
import { activeLanes, suggestedMax, suggestedGroups } from './engine/groups'
import { liftCount } from './engine/session'
import { DAYS, SKILLS, LENGTHS, SPORTS, isoToDate } from './constants'
import { REFERENCE_PANELS } from './referenceContent'
import { ReferenceModal } from './ReferenceModal'

// One numbered question. Closed, it shows the current answer.
function Step({ index, title, answer, open, onToggle, children }) {
  const n = String(index).padStart(2, '0')
  return (
    <section className="panel bp-step" id={`bp-step-${index}`}>
      <button className="bp-head" type="button" aria-expanded={open} onClick={onToggle}>
        <span className="bp-title">
          <span className="eyebrow">Step {n}</span>
          <span className="bp-name">{title}</span>
        </span>
        {!open && <span className="sub bp-answer">{answer}</span>}
        <span className="bp-sign" aria-hidden="true">{open ? '–' : '+'}</span>
      </button>
      {open && <div className="bp-body">{children}</div>}
    </section>
  )
}

const NextButton = ({ onClick, disabled }) => (
  <button className="btn primary bp-next" type="button" onClick={onClick} disabled={disabled}>Next</button>
)

const shortDate = (iso) => isoToDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

// Built programs on top, then Steps 00-06 one at a time, plus Groups and the
// 4 static reference panels kept out of the way (collapsed, click to reveal) —
// neither is one of the primary numbered steps.
export function ConstraintsPage({ draft, onPatch, programs, onOpenProgram, onEditProgram, onSaveAndBuild, saving, onDelete, deleteConfirmFor }) {
  // The open question: a new program starts on the first; a saved one opens
  // with every answer showing.
  const [step, setStep] = useState(draft.id ? null : 0)
  const [picked, setPicked] = useState(draft.id) // the saved program tapped
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    if (step != null) document.getElementById(`bp-step-${step}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [step])
  const stepProps = (index) => ({ index, open: step === index, onToggle: () => setStep((s) => (s === index ? null : index)) })
  // A one-answer question closes itself and opens the next.
  const answer = (index, patch) => { onPatch(patch); setStep(index + 1) }

  const [openFam, setOpenFam] = useState(() => {
    const fam = SYSFAM.find(([, ids]) => ids.includes(draft.system))
    return fam ? fam[0] : null
  })
  const [showExact, setShowExact] = useState(false)
  const [showGroups, setShowGroups] = useState(false)
  const [showReference, setShowReference] = useState(false)
  const [openRefKey, setOpenRefKey] = useState(null)
  const [maxAthletesManual, setMaxAthletesManual] = useState(false)
  const [maxAthletesInput, setMaxAthletesInput] = useState('')

  const sys = SYS[draft.system] || SYS.sts
  const activeDays = DAYS.filter((d) => draft.days[d])
  const cats = catsFromEquipment(draft.equipment)
  const autoMax = suggestedMax(draft.equipment)
  const maxAthletes = maxAthletesManual ? +maxAthletesInput || 0 : autoMax
  const lanes = activeLanes(draft.equipment)
  const groups = suggestedGroups(draft.equipment, maxAthletes)

  function toggleCat(catId) {
    const next = cats.includes(catId) ? cats.filter((c) => c !== catId) : [...cats, catId]
    onPatch({ equipment: equipmentFromCats(next) })
  }

  function cycleDay(day) {
    const order = [undefined, 'lifting', 'both', 'conditioning']
    const next = order[(order.indexOf(draft.days[day]) + 1) % order.length]
    const days = { ...draft.days }
    if (next) days[day] = next
    else delete days[day]
    onPatch({ days })
  }

  return (
    <div>
      {programs.length > 0 && (
        <section className="panel">
          <p className="eyebrow">Your programs</p>
          <p className="sub">Tap one to open, edit or delete it.</p>
          <div className="bp-programs">
            {programs.map((p) => {
              const on = picked === p.id
              const days = DAYS.filter((d) => p.constraints?.days?.[d]).length
              return (
                <div key={p.id} className={on ? 'bp-program bp-program-on' : 'bp-program'}>
                  <button className="bp-program-head" type="button" aria-expanded={on} onClick={() => setPicked(on ? null : p.id)}>
                    <b>{p.name}</b>
                    <small className="sub">
                      {SYS[p.system] ? SYS[p.system].tag : p.system} · {days} day{days === 1 ? '' : 's'}/wk
                      {p.start_date ? ` · starts ${shortDate(p.start_date)}` : ''}
                    </small>
                  </button>
                  {on && (
                    <div className="bp-program-actions">
                      <button className="btn primary btn-small" type="button" onClick={() => onOpenProgram(p.id)}>Open program</button>
                      <button className="btn ghost btn-small" type="button" onClick={() => onEditProgram(p.id)}>Edit setup</button>
                      <button className="btn ghost btn-small bp-delete" type="button" onClick={() => onDelete(p.id)}>Delete</button>
                    </div>
                  )}
                  {on && deleteConfirmFor(p.id)}
                </div>
              )
            })}
          </div>
        </section>
      )}

      <Step {...stepProps(0)} title="Programming system" answer={sys.name}>
        <p className="sub">Pick the method — it re-drives all 52 weeks</p>
        {SYSFAM.map(([fam, ids]) => {
          const open = openFam === fam
          const selected = ids.includes(draft.system)
          return (
            <div key={fam} style={{ marginBottom: 4 }}>
              <button className="btn ghost" type="button" aria-expanded={open} onClick={() => setOpenFam(open ? null : fam)}>
                {fam} {selected && <b>{SYS[draft.system].tag}</b>} {open ? '–' : '+'}
              </button>
              {open && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {ids.map((id) => (
                    <button className="btn" key={id} type="button" aria-pressed={draft.system === id} onClick={() => answer(0, { system: id })}>
                      {SYS[id].name}
                      <br />
                      <small>{SYS[id].blurb}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <p className="sub">
          <b>{sys.name}.</b> {sys.intro}
        </p>
      </Step>

      <Step {...stepProps(1)} title="Time of session" answer={`${draft.sessionLength} min`}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {LENGTHS.map((m) => (
            <button className="btn" key={m} type="button" aria-pressed={draft.sessionLength === m} onClick={() => answer(1, { sessionLength: m })}>
              {m} min
              <br />
              <small>{m <= 30 ? '1 block' : liftCount(m) + ' blocks'}</small>
            </button>
          ))}
        </div>
      </Step>

      <Step {...stepProps(2)} title="Equipment" answer={cats.length ? EQCATS.filter((c) => cats.includes(c.id)).map((c) => c.l).join(', ') : 'Bodyweight only'}>
        <p className="sub">Tap what you actually have, then Next</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
          {PRESETS.map((p, i) => (
            <button className="btn ghost" key={i} type="button" onClick={() => onPatch({ equipment: equipmentFromCats(p.cats) })}>
              {p.l}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {EQCATS.map((c) => (
            <button className="btn" key={c.id} type="button" aria-pressed={cats.includes(c.id)} onClick={() => toggleCat(c.id)}>
              {c.l}
              <br />
              <small>{c.s}</small>
            </button>
          ))}
        </div>
        {!cats.length && (
          <p className="sub">Nothing selected — the engine will fall back to bodyweight only. It never programs gear you don't have.</p>
        )}
        <button className="btn ghost" type="button" onClick={() => setShowExact((s) => !s)} style={{ marginTop: 6 }}>
          {showExact ? 'Hide exact equipment counts' : 'Exact equipment counts (optional)'}
        </button>
        {showExact && (
          <div style={{ marginTop: 6 }}>
            <p className="sub">For facilities that want to be exact — set real counts per item. Also feeds Groups below.</p>
            {EQUIPMENT.map(([key, label]) => (
              <label className="field" key={key}>
                <span className="lab">{label}</span>
                <input
                  type="number"
                  min="0"
                  value={draft.equipment[key] || 0}
                  onChange={(e) => onPatch({ equipment: { ...draft.equipment, [key]: +e.target.value || 0 } })}
                />
              </label>
            ))}
          </div>
        )}
        <div><NextButton onClick={() => setStep(3)} /></div>
      </Step>

      <section className="panel">
        <button className="btn ghost" type="button" onClick={() => setShowGroups((s) => !s)}>
          {showGroups ? 'Hide groups' : 'Groups (optional)'}
        </button>
        {showGroups && (
          <div style={{ marginTop: 6 }}>
            <p className="sub">How athletes split into lanes based on your equipment — uses the exact counts above.</p>
            <label className="field">
              <span className="lab">Max athletes training at once</span>
              <input
                type="number"
                min="0"
                placeholder={`auto: ${autoMax}`}
                value={maxAthletesManual ? maxAthletesInput : ''}
                onChange={(e) => {
                  setMaxAthletesManual(e.target.value !== '')
                  setMaxAthletesInput(e.target.value)
                }}
              />
            </label>
            <p className="sub">
              {maxAthletes} athletes across {lanes} lane{lanes === 1 ? '' : 's'}
            </p>
            {groups.map((g) => (
              <p className="sub" key={g.tag}>
                {g.tag}: {g.count} athletes
              </p>
            ))}
          </div>
        )}
      </section>

      <Step {...stepProps(3)} title="Days" answer={activeDays.join(' · ') || 'No days yet'}>
        <p className="sub">Tap a day to switch between Off, Lift, Both and Speed, then Next</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {DAYS.map((day) => {
            const st = draft.days[day]
            const ml = { lifting: 'Lift', both: 'Both', conditioning: 'Speed' }[st] || 'Off'
            return (
              <button className="btn" key={day} type="button" aria-pressed={!!st} data-on={st ? 1 : 0} onClick={() => cycleDay(day)}>
                {day}
                <br />
                <small>{ml}</small>
              </button>
            )
          })}
        </div>
        <div><NextButton onClick={() => setStep(4)} disabled={!activeDays.length} /></div>
      </Step>

      <Step {...stepProps(4)} title="Skill level" answer={SKILLS.find(([v]) => v === draft.skill)?.[1] || draft.skill}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {SKILLS.map(([v, l, s]) => (
            <button className="btn" key={v} type="button" aria-pressed={draft.skill === v} onClick={() => answer(4, { skill: v })}>
              {l}
              <br />
              <small>{s}</small>
            </button>
          ))}
        </div>
      </Step>

      <Step {...stepProps(5)} title="Sport" answer={draft.sport}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {SPORTS.map((s) => (
            <button className="btn" key={s} type="button" aria-pressed={draft.sport === s} onClick={() => answer(5, { sport: s })}>
              {s}
            </button>
          ))}
        </div>
      </Step>

      <Step {...stepProps(6)} title="Program name" answer={draft.name}>
        <label className="field">
          <span className="lab">Name</span>
          <input value={draft.name} onChange={(e) => onPatch({ name: e.target.value })} placeholder="e.g. Varsity FB Off-Season" />
        </label>
      </Step>

      <section className="panel">
        <button className="btn ghost" type="button" onClick={() => setShowReference((s) => !s)}>
          {showReference ? 'Hide reference' : 'Reference (optional)'}
        </button>
        {showReference && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {REFERENCE_PANELS.map((p) => (
              <button className="btn ghost" key={p.key} type="button" onClick={() => setOpenRefKey(p.key)}>
                {p.title}
              </button>
            ))}
          </div>
        )}
        {openRefKey && (
          <ReferenceModal panel={REFERENCE_PANELS.find((p) => p.key === openRefKey)} onClose={() => setOpenRefKey(null)} />
        )}
      </section>

      <div className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <span className="sub">
          {sys.tag} · {draft.sessionLength} min · {activeDays.length || 'no'} day{activeDays.length === 1 ? '' : 's'} ·{' '}
          {cats.length} equipment group{cats.length === 1 ? '' : 's'} · {draft.sport}
        </span>
        <button className="btn primary" type="button" disabled={!activeDays.length || saving} onClick={onSaveAndBuild}>
          Save &amp; build
        </button>
      </div>
    </div>
  )
}

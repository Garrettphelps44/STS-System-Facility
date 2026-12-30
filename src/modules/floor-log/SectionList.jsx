// One numbered, collapsible block of a Floor Log session. Starts closed; the
// exercise cards sit under the header.
export function Section({ number, title, note, open, onToggle, children }) {
  return (
    <>
      <div className="panel fl-section">
        <button className="fl-head fl-toggle" type="button" aria-expanded={open} onClick={onToggle}>
          <span className="fl-num">{number}</span>
          <span className="fl-title">{title}</span>
          {note && <span className="sub fl-note">{note}</span>}
          <span className="fl-chevron" aria-hidden="true">{open ? '–' : '+'}</span>
        </button>
      </div>
      {open && children}
    </>
  )
}

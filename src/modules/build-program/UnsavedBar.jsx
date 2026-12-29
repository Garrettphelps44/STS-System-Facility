// The in-page "you haven't saved" question (no browser dialogs).
export function UnsavedBar({ onKeep, onDiscard }) {
  return (
    <div className="pe-sticky pe-unsaved" role="alertdialog" aria-label="Unsaved changes">
      <span>You have changes that aren’t saved.</span>
      <button className="btn primary" type="button" onClick={onKeep}>Keep editing</button>
      <button className="btn ghost" type="button" onClick={onDiscard}>Discard changes</button>
    </div>
  )
}

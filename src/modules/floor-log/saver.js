// Saves as they type, in order and never lost: one write at a time per row,
// later keystrokes merged into the next one, a failed write kept for retry.
export function createSaver(write) {
  const pending = new Map() // id -> changes not sent yet
  const inFlight = new Map() // id -> promise
  let listener = () => {}
  let error = ''

  const state = () => (inFlight.size ? 'saving' : pending.size ? 'error' : 'saved')
  const tell = () => listener(state(), error)

  function run(id) {
    if (inFlight.has(id)) return inFlight.get(id)
    if (!pending.has(id)) return Promise.resolve(true)
    const job = (async () => {
      while (pending.has(id)) {
        const patch = pending.get(id)
        pending.delete(id)
        try {
          await write(id, patch)
          error = ''
        } catch (err) {
          pending.set(id, { ...patch, ...pending.get(id) })
          error = err.message
          return false
        }
      }
      return true
    })().finally(() => { inFlight.delete(id); tell() })
    inFlight.set(id, job)
    tell()
    return job
  }

  return {
    listen(fn) { listener = fn; tell() },
    push(id, patch) {
      pending.set(id, { ...pending.get(id), ...patch })
      return run(id)
    },
    // Sends everything still waiting. True once all of it is saved.
    async flush() {
      const ids = new Set([...pending.keys(), ...inFlight.keys()])
      await Promise.all([...ids].map(run))
      return !pending.size && !inFlight.size
    },
    pendingFor: (id) => pending.get(id),
    // For a row that's about to be deleted.
    drop(id) { pending.delete(id); tell() },
    clear() { pending.clear(); error = ''; tell() },
  }
}

// Turns a pasted list or a CSV/text file into athlete names for the Roster's
// mass upload. Accepts one name per line; a spreadsheet paste or CSV with a
// header row ("Name", or "First" + "Last"); and "Last, First".

const MAX_NAME = 80
const NAME_HEADERS = ['name', 'names', 'athlete', 'athletes', 'athlete name', 'full name', 'player', 'player name', 'student', 'student name']
const FIRST_HEADERS = ['first', 'first name', 'firstname']
const LAST_HEADERS = ['last', 'last name', 'lastname']
const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i

const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim()

// Same name, ignoring capitals and spacing. Exact only — never fuzzy.
export const nameKey = (s) => tidy(s).toLowerCase()

// One row into cells: tab-separated (spreadsheet paste) or CSV with quotes.
function cells(line, delimiter) {
  const out = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (c === '"') quoted = false
      else cur += c
    } else if (c === '"' && !cur.trim()) { quoted = true; cur = '' }
    else if (c === delimiter) { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out.map(tidy)
}

// "Smith, John" -> "John Smith"; "Smith, John, Jr." keeps the suffix last.
function firstLast(name) {
  const parts = name.split(',').map(tidy).filter(Boolean)
  const suffix = parts.filter((p, i) => i > 0 && SUFFIX.test(p))
  const rest = parts.filter((p, i) => !(i > 0 && SUFFIX.test(p)))
  const base = rest.length === 2 ? `${rest[1]} ${rest[0]}` : rest.join(', ')
  return [base, ...suffix].join(' ')
}

export function parseNames(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).filter((l) => l.trim())
  if (!lines.length) return []

  const delimiter = lines[0].includes('\t') ? '\t' : ','
  const head = cells(lines[0], delimiter).map((h) => h.toLowerCase())
  const nameCol = head.findIndex((h) => NAME_HEADERS.includes(h))
  const firstCol = head.findIndex((h) => FIRST_HEADERS.includes(h))
  const lastCol = head.findIndex((h) => LAST_HEADERS.includes(h))
  const hasHeader = nameCol >= 0 || firstCol >= 0 || lastCol >= 0

  const names = (hasHeader ? lines.slice(1) : lines).map((line) => {
    if (hasHeader) {
      const row = cells(line, delimiter)
      if (firstCol >= 0 || lastCol >= 0) return tidy(`${row[firstCol] || ''} ${row[lastCol] || ''}`)
      return firstLast(row[nameCol] || '')
    }
    if (line.includes('\t')) {
      // No header: two columns read as first + last, more as name-first.
      const row = cells(line, '\t').filter(Boolean)
      return row.length === 2 ? `${row[0]} ${row[1]}` : firstLast(row[0] || '')
    }
    const t = tidy(line)
    return firstLast(t.startsWith('"') ? cells(t, ',').filter(Boolean).join(', ') : t)
  })

  // Row numbers and stray punctuation aren't names.
  return names.map(tidy).filter((n) => /\p{L}/u.test(n))
}

// Splits parsed names into ones to add and ones to skip (already on the
// roster, repeated in the list, or too long to be a name).
export function sortNames(names, existingNames) {
  const onRoster = new Set(existingNames.map(nameKey))
  const seen = new Set()
  const add = []
  const skipped = []
  names.forEach((name) => {
    const key = nameKey(name)
    if (name.length > MAX_NAME) skipped.push({ name, reason: 'too long to be a name' })
    else if (onRoster.has(key)) skipped.push({ name, reason: 'already on the roster' })
    else if (seen.has(key)) skipped.push({ name, reason: 'listed twice' })
    else add.push(name)
    seen.add(key)
  })
  return { add, skipped }
}

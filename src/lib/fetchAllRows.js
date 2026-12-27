// The API returns at most 1,000 rows per request, and daily numbers pass
// that quickly. `makeQuery` builds a fresh query, ordered by something
// unique so pages can't overlap or skip.
export async function fetchAllRows(makeQuery, size = 1000) {
  const rows = []
  for (let from = 0; ; from += size) {
    const { data, error } = await makeQuery().range(from, from + size - 1)
    if (error) throw error
    rows.push(...data)
    if (data.length < size) return rows
  }
}

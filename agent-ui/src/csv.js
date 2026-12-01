const escapeCell = (value) => {
  let text = value == null ? '' : String(value)
  // Stop spreadsheet programs from running text that starts like a formula
  if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** columns: [{ key, label }] */
export function toCSV(rows, columns) {
  const header = columns.map((column) => column.label).join(',')
  const lines = rows.map((row) => columns.map((column) => escapeCell(row[column.key])).join(','))
  return '\uFEFF' + [header, ...lines].join('\r\n')
}

/** Returns an array of objects keyed by lower-cased header names. */
export function parseCSV(input) {
  const text = input.replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += char
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }

  const filled = rows.filter((r) => r.some((cell) => cell.trim() !== ''))
  if (filled.length === 0) return []
  const headers = filled[0].map((h) => h.trim().toLowerCase())
  return filled.slice(1).map((r) =>
    Object.fromEntries(headers.map((header, index) => [header, r[index] ?? '']))
  )
}

/** Trims a cell and removes the apostrophe added by escapeCell. */
export const cleanCell = (value) => String(value ?? '').trim().replace(/^'(?=[=+\-@])/, '')

export function downloadFile(filename, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

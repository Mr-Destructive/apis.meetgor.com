// Converts a Goodreads "Export Library" CSV into the book shape the API serves.
// Private fields (notes, spoilers, reading progress) are deliberately not kept.

const REQUIRED_COLUMNS = ["Book Id", "Title", "Author", "Exclusive Shelf"]

/** RFC 4180 CSV: quoted fields may contain commas, doubled quotes and newlines. */
export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') {
      quoted = true
    } else if (c === ",") {
      row.push(field); field = ""
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      row.push(field); field = ""
      if (row.length > 1 || row[0] !== "") rows.push(row)
      row = []
    } else {
      field += c
    }
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

/** Goodreads writes ISBNs as ="0123456789" to keep spreadsheets from mangling them. */
function cleanIsbn(value = "") {
  return value.replace(/^="?/, "").replace(/"$/, "").trim()
}

/** "2024/05/12" → "2024-05-12". Anything else is kept as given. */
function cleanDate(value = "") {
  const match = value.match(/^(\d{4})\/(\d{2})\/(\d{2})$/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : value.trim()
}

function splitShelves(...values) {
  const names = values.flatMap(v => (v || "").split(",")).map(s => s.trim()).filter(Boolean)
  return [...new Set(names)]
}

export function toBooks(rows) {
  if (rows.length === 0) throw new Error("The CSV is empty.")
  const header = rows[0].map(h => h.trim())
  const missing = REQUIRED_COLUMNS.filter(c => !header.includes(c))
  if (missing.length) throw new Error(`Not a Goodreads library export. Missing column(s): ${missing.join(", ")}.`)

  return rows.slice(1).map(cells => {
    const r = Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? "").trim()]))
    const shelves = splitShelves(r["Exclusive Shelf"], r["Bookshelves"])
    const isbn = cleanIsbn(r["ISBN13"]) || cleanIsbn(r["ISBN"])
    return {
      title: r["Title"],
      link: `https://www.goodreads.com/book/show/${r["Book Id"]}`,
      book_id: r["Book Id"],
      book_image_url: "",
      book_small_image_url: "",
      book_medium_image_url: "",
      book_large_image_url: "",
      book_description: "",
      author_name: r["Author"],
      isbn,
      user_name: "",
      user_rating: r["My Rating"] || "0",
      user_read_at: cleanDate(r["Date Read"]),
      user_date_added: cleanDate(r["Date Added"]),
      user_date_created: "",
      user_shelves: shelves.join(", "),
      user_review: r["My Review"],
      average_rating: r["Average Rating"],
      book_published: r["Year Published"] || r["Original Publication Year"],
      num_pages: r["Number of Pages"],
      review: r["My Review"],
      shelves,
    }
  })
}

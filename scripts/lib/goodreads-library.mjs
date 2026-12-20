// Turns the rows of a Goodreads "Export Library" CSV into the Library shape the
// API serves: favorites, shelf counts and dated updates. Private fields (notes,
// spoilers, reading progress) are dropped here, so they never reach the snapshot.
import { toBooks } from "./goodreads.mjs"

const RATING_BY_NUMBER = [null, 1, 2, 3, 4, 5]

function ratingOf(book) {
  const n = Number(book.user_rating)
  return n > 0 && n <= 5 ? RATING_BY_NUMBER[n] : null
}

export function toLibrary(rows, exportedAt = new Date().toISOString()) {
  const books = toBooks(rows)
  const shelfCounts = new Map()
  for (const b of books) for (const s of b.shelves) shelfCounts.set(s, (shelfCounts.get(s) ?? 0) + 1)

  const asBook = b => ({
    id: b.book_id,
    title: b.title,
    author: b.author_name || null,
    url: b.link,
    cover_url: null,
  })

  // One update per book: the most recent thing that happened to it.
  const updates = books
    .map(b => {
      const shelf = b.shelves.includes("read") ? "read" : b.shelves.find(s => s !== "favorites") ?? b.shelves[0] ?? null
      const finished = Boolean(b.user_read_at)
      const action = finished ? "finished" : shelf === "currently-reading" ? "reading" : "shelved"
      const rating = ratingOf(b)
      const review = b.user_review || null
      const occurred_on = b.user_read_at || b.user_date_added || null
      return {
        id: `${b.book_id}-${action}`,
        action: review ? "reviewed" : action,
        shelf,
        rating,
        review,
        occurred_on,
        book: asBook(b),
        url: b.link,
      }
    })
    .sort((a, b) => (b.occurred_on ?? "").localeCompare(a.occurred_on ?? ""))

  return {
    source: "Goodreads library export (CSV)",
    exported_at: exportedAt,
    favorites: books.filter(b => b.shelves.includes("favorites")).map(asBook),
    shelves: [...shelfCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    updates,
  }
}

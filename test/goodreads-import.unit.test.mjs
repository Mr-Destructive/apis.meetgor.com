import { test } from "node:test"
import assert from "node:assert/strict"
import { parseCsv } from "../scripts/lib/goodreads.mjs"
import { toLibrary } from "../scripts/lib/goodreads-library.mjs"

const HEADER = "Book Id,Title,Author,ISBN,ISBN13,My Rating,Average Rating,Year Published,Number of Pages,Date Read,Date Added,Bookshelves,Exclusive Shelf,My Review,Private Notes"

test("parses quoted commas, doubled quotes and multi-line fields", () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi""","line1\nline2"\n'), [["a", "b, c", 'say "hi"', "line1\nline2"]])
})

test("builds favorites, shelf counts and dated updates, and drops private notes", () => {
  const csv = [
    HEADER,
    '1,"Designing, Data-Intensive Apps",Martin K,="0123456789",="9780000000001",5,4.7,2017,616,2024/05/12,2024/01/02,"favorites, read",read,"Great ""book""",secret note',
    "2,Plain,Someone,,,0,3.1,2020,100,,2025/01/01,to-read,to-read,,",
  ].join("\n")
  const lib = toLibrary(parseCsv(csv), "2026-12-20T00:00:00.000Z")
  assert.equal(lib.exported_at, "2026-12-20T00:00:00.000Z")
  assert.deepEqual(lib.favorites.map(b => b.id), ["1"])
  assert.deepEqual(lib.shelves.find(s => s.name === "read"), { name: "read", count: 1 })
  const first = lib.updates.find(u => u.book.id === "1")
  assert.equal(first.action, "reviewed")
  assert.equal(first.rating, 5)
  assert.equal(first.occurred_on, "2024-05-12")
  assert.ok(!JSON.stringify(lib).includes("secret note"))
  assert.equal(lib.updates[0].book.id, "2", "newest activity first (book 2 was added 2025-01-01)")
})

test("rejects a CSV that is not a Goodreads library export", () => {
  assert.throws(() => toLibrary(parseCsv("name,email\nx,y\n")), /Not a Goodreads library export/)
})

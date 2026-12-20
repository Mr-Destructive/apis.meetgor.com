// Usage: node scripts/import-goodreads.mjs path/to/goodreads_library_export.csv
//
// Get the CSV from Goodreads: My Books → Import and export → Export Library.
// Commit the regenerated data/goodreads-library.json, then deploy.
import { readFileSync, writeFileSync } from "fs"
import { resolve, dirname } from "path"
import { fileURLToPath } from "url"
import { parseCsv } from "./lib/goodreads.mjs"
import { toLibrary } from "./lib/goodreads-library.mjs"

const input = process.argv[2]
if (!input) {
  console.error("Usage: node scripts/import-goodreads.mjs <goodreads_library_export.csv>")
  process.exit(2)
}

const output = resolve(dirname(fileURLToPath(import.meta.url)), "..", "data", "goodreads-library.json")
const library = toLibrary(parseCsv(readFileSync(input, "utf8")))
writeFileSync(output, JSON.stringify(library, null, 2) + "\n")
console.log(`Imported ${library.updates.length} books (${library.favorites.length} favorites, ${library.shelves.length} shelves) into data/goodreads-library.json`)

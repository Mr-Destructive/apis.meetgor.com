// The registry of things built. Hand-maintained: add an entry when a project is
// started, and change its status rather than deleting it. Only public repos get a
// repo link; a private repo is listed without one.
import type { Category } from "./v1/common"

export const STATUSES = ["live", "beta", "planned", "archived"] as const
export type Status = (typeof STATUSES)[number]

export interface Project {
  id: string
  name: string
  summary: string
  status: Status
  category: Category
  repo: string | null
  url: string | null
  // The API that serves this project, if one is in this catalogue (a group path).
  api: string | null
}

const gh = (name: string) => `https://github.com/Mr-Destructive/${name}`

export const PROJECTS: Project[] = [
  { id: "readlake", name: "Readlake", summary: "A personal reading log. Private by default, with a public export and sharing to Bluesky and Mastodon when you mark it.", status: "beta", category: "products", repo: null, url: "https://readlake.meetgor.com/v1", api: null },
  { id: "daily-token", name: "The Daily Token", summary: "A daily AI newspaper built from Hacker News and official feeds.", status: "live", category: "products", repo: gh("daily-token"), url: "https://dev.meetgor.com/daily-token/", api: "/v1/daily-token" },
  { id: "readlits", name: "Readlits", summary: "A gamified book review and quiz app. Work in progress.", status: "beta", category: "products", repo: gh("readlits"), url: "https://readlits.vercel.app", api: null },
  { id: "pensieve", name: "Pensieve", summary: "Write and doodle on the same page, with private notes that sync encrypted.", status: "live", category: "products", repo: gh("pensieve"), url: "https://pensieve.meetgor.com", api: null },
  { id: "myths-to-meaning", name: "Myths to Meaning", summary: "Essays on Indian mythology and scripture, read for meaning in the modern world.", status: "live", category: "blog", repo: gh("myths-to-meaning"), url: "https://mythstomeaning.meetgor.com", api: "/v1/myths-blog" },
  { id: "meetgor-blog", name: "meetgor.com", summary: "The personal blog and portfolio.", status: "live", category: "blog", repo: gh("meetgor.com"), url: "https://www.meetgor.com", api: "/v1/tech-blog" },
  { id: "linklog", name: "Linklog", summary: "A personal link journal with commentary on each link.", status: "live", category: "me", repo: gh("linklog"), url: "https://www.meetgor.com/type/links", api: "/v1/my/links" },
  { id: "techstructive-weekly", name: "Techstructive Weekly", summary: "A weekly tech newsletter of what I learned, read, watched and wrote.", status: "live", category: "me", repo: gh("techstructive-weekly"), url: "https://techstructive-weekly.pages.dev", api: "/v1/my/newsletter" },
  { id: "flight-observatory", name: "Flight Observatory", summary: "Live ADS-B flight data with airspace tracking and airline attribution.", status: "live", category: "data", repo: gh("flight-observatory"), url: "https://dev.meetgor.com/flight-observatory/", api: "/v1/flights" },
  { id: "chessight", name: "Chessight", summary: "Chess board drills for coordinates and blindfold recall.", status: "live", category: "play", repo: gh("chessight"), url: "https://chessight.meetgor.com", api: null },
  { id: "world-atlas", name: "World Atlas", summary: "A word game about the world, played against others.", status: "live", category: "play", repo: gh("world-atlas-app"), url: "https://worldatlas.meetgor.com", api: null },
  { id: "s3g", name: "s3g", summary: "A static site generator that lets you query your blog with SQLite.", status: "live", category: "tools", repo: gh("sqlite-static-site-generator"), url: "https://s3g.meetgor.com", api: null },
  { id: "json-patch", name: "JSON Patch", summary: "A stateless service that applies an RFC 6902 patch to a document.", status: "live", category: "tools", repo: gh("dummy-json-patch"), url: null, api: "/v1/json-patch" },
  { id: "apis", name: "apis.meetgor.com", summary: "This catalogue: small public APIs with no keys.", status: "live", category: "projects", repo: gh("apis.meetgor.com"), url: "https://apis.meetgor.com", api: "/v1" },
]

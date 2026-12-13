# apis.meetgor.com v1

Small public APIs. No keys. Start at `GET /v1`, which lists every group with its docs and OpenAPI links.

- Docs: `/docs` (all groups), `/v1/{group}/docs` (one group)
- OpenAPI: `/v1/openapi.json`, `/v1/{group}/openapi.json`
- Source specs: `specs/v1/*.yaml`, built by `npm run build:specs`

## Conventions

| Topic | Rule |
| --- | --- |
| Versioning | Every group lives under `/v1/{group}`. Breaking changes go to `/v2`. |
| Fields | snake_case. Units in names where they matter (`altitude_m`, `input_per_1m`). |
| Dates | ISO 8601. Timestamps end in `_at`, calendar dates in `_on`. Inputs (`from`, `to`) take `2026-01-31` or a full date-time. |
| Collections | `{"data": [...], "page": {"limit", "total", "next_cursor"}}`. Pass `cursor=<next_cursor>` for the next page. `limit` defaults to 20 (max 100) unless a group says otherwise. A `Link: rel="next"` header is sent on GET. |
| Search and sort | `q` for text search, `sort=field` or `sort=-field` for descending, comma-separated lists (`provider=openai,google`). Unknown values (no price, no date) sort last in both directions. |
| Parameters | Unknown query parameters are a 422, never silently ignored: `?offset=20` or `?providers=openai` would otherwise answer 200 with the wrong page or an unfiltered list. The error names the parameter and what to send instead (`offset` → use `cursor`, `per_page` → `limit`, `search` → `q`, `limt` → did you mean `limit`?). Parameters starting with `_` (cache busters) and `utm_*` pass. |
| Case | Enum values, ids in filters and sort fields match case-insensitively (`provider=OpenAI`, `sort=-Title`). Responses always use the lowercase canonical form. |
| Errors | RFC 9457 `application/problem+json` with `type`, `title`, `status`, `detail`, `instance`, `request_id`, and `errors` for validation failures. Each `type` resolves under `/problems/{slug}`. |
| Caching | Reads send a weak `ETag` and `Cache-Control` (1 hour for static data, 5 minutes for feeds, 1 minute for flights, `no-store` for sessions and errors). `If-None-Match` gives 304 on GET, HEAD and QUERY. |
| CORS | `Access-Control-Allow-Origin: *`. Preflight allows GET, HEAD, POST, DELETE, QUERY. |
| Request ids | Every response has `X-Request-Id`. Send your own to have it echoed. |
| Rate limits | `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` on every response; 429 with `Retry-After` past the limit. The counter is per edge isolate (120/min per IP by default), so it stops one runaway client but is not a global quota. Game session writes (create, move, delete) have a second limit of 30/min per IP per Cloudflare location. |

## QUERY

QUERY (RFC 10008) is a safe, idempotent read that carries the query in the body. It is offered next to a GET with the same parameter names, never instead of one.

- Send `Content-Type: application/json`. A missing Content-Type or unparseable body is 400, any other format is 415, an invalid query is 422 (unknown members included).
- `Accept-Query: application/json` is sent on OPTIONS, GET and QUERY responses of these resources.
- Responses carry `Content-Location` with the equivalent GET URL, plus `ETag` and `Cache-Control` like GET.
- In the OpenAPI files, QUERY operations use the `query` key from OpenAPI 3.2 inside 3.1 documents, which the Scalar build renders.

Where it is used: blog, link and newsletter search; llamaline models and timelines; tokenomics models, estimate, compare and cheapest; flight positions; quiz scoring.

Where it is not: game sessions and moves change state (POST, DELETE). Newsletter refresh writes to the database (POST). Doclet inspect has no side effects, but its body is a document, not a query, there is no GET equivalent, and a cache keyed on an upload buys nothing; operate and merge produce new files. All doclet calls are POST.

## Endpoints

| Group | Endpoint | Notes |
| --- | --- | --- |
| index | `GET /v1` | Groups, docs, OpenAPI links |
| | `GET /problems`, `GET /problems/{slug}` | Problem types |
| my | `GET /v1/my/profile` | |
| | `GET /v1/my/socials`, `GET /v1/my/blogroll` | |
| | `GET, QUERY /v1/my/blogs` | `q`, `match`, `in`, `section`, `tag`, `from`, `to`, `sort`, `fields` |
| | `GET /v1/my/blogs/{slug}` | Includes content |
| | `GET, QUERY /v1/my/links` | Same filters minus `section`, `tag` |
| | `GET, QUERY /v1/my/newsletter` | `q`, `from`, `to`, `sort` |
| | `GET /v1/my/newsletter/{slug}`, `GET /v1/my/newsletter/stats` | |
| | `POST /v1/my/newsletter/refresh` | Bearer `REFRESH_TOKEN`; off when unset |
| | `GET /v1/my/books` | `shelf`, `favorite`, `q`, `sort`. Favorites and recent activity from Goodreads |
| | `GET /v1/my/books/shelves`, `GET /v1/my/books/reviews` | Shelf counts; ratings with `min_rating`, `q` |
| | `GET /v1/my/thoughts` | Always 503, see below |
| games | `GET /v1/games/catalog`, `GET /v1/games/{game}` | Rules, session options, move fields |
| | `POST /v1/games/{game}/sessions` | 201 with Location |
| | `GET, DELETE /v1/games/{game}/sessions/{id}` | |
| | `POST /v1/games/{game}/sessions/{id}/moves` | Your move plus the computer's; `If-Match` supported |
| quiz | `GET /v1/quiz/topics`, `GET /v1/quiz/topics/{topic}` | Questions without answers |
| | `GET, QUERY /v1/quiz/topics/{topic}/score` | `answers=1:0,2:3` or `{"answers": {"1": 0}}` |
| llamaline | `GET /v1/llamaline/providers[/{id}]` | |
| | `GET, QUERY /v1/llamaline/providers/{id}/timeline` | |
| | `GET, QUERY /v1/llamaline/models`, `GET /models/{id}` | |
| | `GET, QUERY /v1/llamaline/models/{id}/timeline` | |
| | `GET, QUERY /v1/llamaline/timeline`, `GET /timeline/{id}` | |
| doclet | `GET /v1/doclet/capabilities` | |
| | `POST /v1/doclet/inspect`, `/operate`, `/merge` | multipart; 20 MB limit |
| flights | `GET, QUERY /v1/flights/positions` | `near=BOM&radius_km=50`, `bbox`, ranges, `sort`, `fields` |
| | `GET /v1/flights/airports` | Codes `near` understands |
| tokenomics | `GET /v1/tokenomics/providers[/{id}]` | |
| | `GET, QUERY /v1/tokenomics/models`, `GET /models/{id}[/pricing]` | |
| | `GET, QUERY /v1/tokenomics/estimate` | `model`, `input_tokens`, `output_tokens`, ... |
| | `GET, QUERY /v1/tokenomics/compare` | `models=a,b` |
| | `GET, QUERY /v1/tokenomics/cheapest` | Defaults to 1M input, 100k output |

## Game sessions

```sh
curl -X POST $BASE/v1/games/tic-tac-toe/sessions -H 'content-type: application/json' -d '{"mark":"X"}'
curl -X POST $BASE/v1/games/tic-tac-toe/sessions/$ID/moves -H 'content-type: application/json' -d '{"row":1,"col":1}'
curl $BASE/v1/games/tic-tac-toe/sessions/$ID
```

The server holds the state in D1. Each response has an ETag for the session version; send it as `If-Match` to get 412 instead of playing on a stale board. A finished game answers moves with 409 `game-finished`. Sessions expire 24 hours after the last move; the daily cron deletes them.

## Unavailable sources

- `/v1/my/thoughts`: the blog has no thoughts feed. 503.
- `tag` on `/v1/my/blogs`: the blog RSS has no `<category>` elements. 503 until it does; then the filter works with no API change.
- Legacy `/my/books` and `/my/books/reviews`: they returned Goodreads shelf RSS items, and Goodreads retired that feed (`list_rss` is 404 for every user). The old shape cannot be rebuilt, so they stay 503 and point at `/v1/my/books`.

## Books

Goodreads no longer offers shelf feeds, and shelf pages need a sign-in. `/v1/my/books*` reads the two pages a signed-out visitor can see: the profile (favorites shelf, shelf counts) and its recent-updates panel (about the last ten ratings and shelvings). So `/v1/my/books` is a window, not the library: every response carries `source.coverage` saying so, and `/v1/my/books/shelves` has the real shelf sizes. Dates are `_on` calendar dates because Goodreads gives no time zone.

## Legacy paths

Every pre-v1 path still works with its old response shape. Each response now carries `Deprecation` and `Link: <...>; rel="successor-version"` pointing at the v1 resource.

| Legacy | v1 |
| --- | --- |
| `/my` | `/v1/my/profile` |
| `/my/{blogs,links,socials,blogroll,newsletter...}` | `/v1/my/...` |
| `/games`, `/games/{game}` (client-held state) | `/v1/games/catalog`, `/v1/games/{game}/sessions` |
| `/quiz`, `/quiz/{topic}`, `POST /quiz/{topic}/submit` | `/v1/quiz/topics`, `/v1/quiz/topics/{topic}[/score]` |
| `/llamaline/v1/...` | `/v1/llamaline/...` |
| `/tokenomics/v1/...` (POST estimate/compare) | `/v1/tokenomics/...` (GET or QUERY) |
| `/doclet`, `/doclet/v1/...` | `/v1/doclet/...` |
| `QUERY /flights` | `GET, QUERY /v1/flights/positions` |
| `/docs` (combined legacy docs) | `/docs` now shows v1; legacy at `/docs/legacy` |

Behaviour changes on legacy paths: `/my/books*` and `/my/thoughts` return 503 problem+json instead of 502 or an empty list; `/doclet` serves the manifest instead of 404; CORS, request id and rate-limit headers are added; unknown paths return problem+json.

## Development

```sh
npm run build:specs
npx wrangler d1 execute apis-meetgor-db --local --file schema.sql
npx wrangler dev --local
npm test        # contract tests, fixtures only
```

Upstream URLs come from `BLOG_RSS_URL`, `LINKS_RSS_URL`, `NEWSLETTER_RSS_URL`, `FLIGHTS_DATA_URL`, `GOODREADS_PROFILE_URL` and `GOODREADS_UPDATES_URL`, with production defaults.

// Problem types (RFC 9457). Each type URI resolves to GET /problems/{slug}.
export const PROBLEM_BASE = "https://apis.meetgor.com/problems/"

export interface ProblemType {
  slug: string
  title: string
  status: number
  description: string
}

const list: ProblemType[] = [
  { slug: "bad-request", title: "Bad Request", status: 400, description: "The request could not be read: malformed JSON, a missing Content-Type, or a body that does not match its Content-Type." },
  { slug: "unauthorized", title: "Unauthorized", status: 401, description: "The endpoint needs a bearer token and none, or a wrong one, was sent." },
  { slug: "forbidden", title: "Forbidden", status: 403, description: "The endpoint is disabled on this deployment." },
  { slug: "not-found", title: "Not Found", status: 404, description: "No resource exists at this URL." },
  { slug: "method-not-allowed", title: "Method Not Allowed", status: 405, description: "The resource exists but does not support this method. The Allow header lists the methods it does support." },
  { slug: "conflict", title: "Conflict", status: 409, description: "The resource changed while the request was in flight. Fetch it again and retry." },
  { slug: "game-finished", title: "Game Finished", status: 409, description: "The game session is over and accepts no more moves." },
  { slug: "precondition-failed", title: "Precondition Failed", status: 412, description: "If-Match did not match the current version of the resource. Fetch it again and retry." },
  { slug: "payload-too-large", title: "Payload Too Large", status: 413, description: "The upload is larger than the endpoint accepts." },
  { slug: "unsupported-media-type", title: "Unsupported Media Type", status: 415, description: "The request body format is not accepted here. For QUERY, the Accept-Query header lists the accepted formats." },
  { slug: "invalid-parameters", title: "Invalid Parameters", status: 422, description: "One or more parameters failed validation. The errors member lists each one." },
  { slug: "invalid-move", title: "Invalid Move", status: 422, description: "The move is not legal in the current game state." },
  { slug: "rate-limited", title: "Too Many Requests", status: 429, description: "The client sent too many requests. Wait for the number of seconds in Retry-After." },
  { slug: "internal-error", title: "Internal Server Error", status: 500, description: "An unexpected error. The request_id member helps trace it." },
  { slug: "not-implemented", title: "Not Implemented", status: 501, description: "The operation is part of the contract but has no backing implementation yet." },
  { slug: "upstream-unavailable", title: "Upstream Unavailable", status: 502, description: "An upstream source (RSS feed, flight snapshot) failed or timed out. Retrying later usually works." },
  { slug: "source-unavailable", title: "Source Unavailable", status: 503, description: "The endpoint has no working data source. It stays in the API so clients get a clear answer instead of an empty list." },
]

export const PROBLEM_TYPES: Record<string, ProblemType> = Object.fromEntries(list.map(p => [p.slug, p]))

export function problemUri(slug: string): string {
  return PROBLEM_BASE + slug
}

// What a client should do next, by problem type. Handlers can override it per error.
const NEXT_STEP: Record<string, string> = {
  "bad-request": "Fix the request body (valid JSON, correct Content-Type) and send it again.",
  "unauthorized": "Send a valid bearer token in the Authorization header.",
  "forbidden": "This endpoint is disabled on this deployment. Use another endpoint.",
  "not-found": "Check the URL against GET /v1 or the group index, then try again.",
  "method-not-allowed": "Use one of the methods listed in the Allow header.",
  "conflict": "Fetch the resource again and retry with its new version.",
  "game-finished": "Start a new game session instead of sending more moves.",
  "precondition-failed": "Fetch the resource again, then retry with its current ETag.",
  "payload-too-large": "Send a smaller body, or split the upload.",
  "unsupported-media-type": "Send the format listed in the Accept-Query header, or application/json.",
  "invalid-parameters": "Correct each parameter named in errors and send the request again.",
  "invalid-move": "Choose a legal move for the current position. The response shows the state.",
  "rate-limited": "Wait for the number of seconds in Retry-After, then retry.",
  "internal-error": "Retry later. If it keeps failing, report the request_id.",
  "not-implemented": "This operation is not available yet. Use another endpoint.",
  "upstream-unavailable": "Retry later. The upstream source is temporarily unavailable.",
  "source-unavailable": "This endpoint has no data source on this deployment. Do not retry; use the alternative named in detail.",
}

const RETRYABLE = new Set(["rate-limited", "internal-error", "upstream-unavailable"])

/** Machine-readable recovery hints for every problem response. */
export function recoveryFor(slug: string): { code: string; retryable: boolean; next_step: string } {
  return {
    code: slug,
    retryable: RETRYABLE.has(slug),
    next_step: NEXT_STEP[slug] ?? "Check the detail member and correct the request.",
  }
}

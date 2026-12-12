import { HttpError } from "./http"

// Bearer-token check for the endpoints that write to D1. An unset token
// disables the endpoint (fail closed). The comparison hashes both sides so it
// runs in constant time regardless of where they differ or how long they are.
export async function requireRefreshToken(req: Request, token: string | undefined): Promise<void> {
  if (!token) throw new HttpError(403, "forbidden", "Refresh is disabled on this deployment. The archive refreshes daily at 04:00 UTC.")
  const sent = req.headers.get("authorization") || ""
  if (!(await sameSecret(sent, `Bearer ${token}`))) {
    throw new HttpError(401, "unauthorized", "Send Authorization: Bearer <token>.", {}, { "www-authenticate": "Bearer" })
  }
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder()
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ])
  return crypto.subtle.timingSafeEqual(ha, hb)
}

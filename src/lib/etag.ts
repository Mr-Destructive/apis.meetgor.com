// If-Match is a list of entity tags or "*". The tag encodes the session id and
// version, so a weak copy (W/"...") made by an intermediary still names the
// exact version and is accepted.
export function ifMatchAccepts(header: string, current: string): boolean {
  return header.split(",").some(raw => {
    const tag = raw.trim()
    return tag === "*" || tag.replace(/^W\//, "") === current
  })
}

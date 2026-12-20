export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  // Upstream sources. Defaults point at production; tests point them at fixtures.
  BLOG_RSS_URL?: string
  LINKS_RSS_URL?: string
  NEWSLETTER_RSS_URL?: string
  FLIGHTS_DATA_URL?: string
  DAILY_TOKEN_URL?: string
  ESSAYS_FEED_URL?: string
  GOODREADS_PROFILE_URL?: string
  GOODREADS_UPDATES_URL?: string
  // Bearer token for POST /v1/my/newsletter/refresh. Unset disables the endpoint.
  REFRESH_TOKEN?: string
  // Requests per minute per client IP, per isolate. Defaults to 120.
  RATE_LIMIT_PER_MINUTE?: string
  // Cloudflare rate limiter for requests that write game sessions to D1,
  // keyed by client IP and counted per location, not per isolate.
  GAME_WRITES?: RateLimit
}

export function upstreams(env: Partial<Env>) {
  return {
    blogRss: env.BLOG_RSS_URL || "https://www.meetgor.com/rss.xml",
    linksRss: env.LINKS_RSS_URL || "https://www.meetgor.com/type/links/rss.xml",
    newsletterRss: env.NEWSLETTER_RSS_URL || "https://www.meetgor.com/type/newsletter/rss.xml",
    goodreadsProfile: env.GOODREADS_PROFILE_URL || "https://www.goodreads.com/user/show/82596574-meet",
    goodreadsUpdates: env.GOODREADS_UPDATES_URL || "https://www.goodreads.com/user/delayable_user_show/82596574",
    essaysFeed: env.ESSAYS_FEED_URL || "https://mythstomeaning.meetgor.com/index.xml",
    dailyToken: env.DAILY_TOKEN_URL || "https://dev.meetgor.com/daily-token/archive",
    flights: env.FLIGHTS_DATA_URL || "https://raw.githubusercontent.com/mr-destructive/flight-observatory/main/dashboard/data/latest.json",
  }
}

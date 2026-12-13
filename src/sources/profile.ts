// Static profile data: social links and the curated blogroll.

export interface SocialLink {
  name: string
  handle: string
  url: string
}

export interface BlogrollLink {
  name: string
  site: string
  feed: string
  source: string
  note: string
}

export const PROFILE = {
  name: "Meet Gor",
  handle: "@meetgor",
  website: "https://meetgor.com",
}

// Legacy endpoints whose old source is gone.
export const booksUnavailable =
  "Goodreads retired the shelf RSS feed this legacy endpoint returned, so its response shape cannot be rebuilt. Use /v1/my/books, /v1/my/books/shelves and /v1/my/books/reviews, which read the public Goodreads profile."
export const thoughtsUnavailable =
  "The blog does not publish a thoughts feed, so there is nothing to list. Use /v1/my/blogs for posts and /v1/my/links for links."

export function getSocialLinks(): SocialLink[] {
  return [
    { name: "Email", handle: "gormeet711@gmail.com", url: "mailto:gormeet711@gmail.com" },
    { name: "GitHub", handle: "Mr-Destructive", url: "https://github.com/Mr-Destructive" },
    { name: "X", handle: "@MeetGor21", url: "https://twitter.com/MeetGor21" },
    { name: "LinkedIn", handle: "meetgor", url: "https://www.linkedin.com/in/meetgor/" },
    { name: "Bluesky", handle: "meetgor.bsky.social", url: "https://bsky.app/profile/meetgor.bsky.social" },
    { name: "YouTube", handle: "Meet-Technically", url: "https://www.youtube.com/@Meet-Technically" },
    { name: "Twitch", handle: "Meet_Gor", url: "https://www.twitch.tv/Meet_Gor" },
    { name: "dev.to", handle: "mr_destructive", url: "https://dev.to/mr_destructive" },
  ]
}

export function getBlogrollLinks(): BlogrollLink[] {
  return [
    {
      name: "Zed",
      site: "https://zed.dev/blog",
      feed: "https://zed.dev/blog.rss",
      source: "https://www.meetgor.com/links/zed-blog-software-is-made-between-commits",
      note: "High-signal product and engineering writing around the editor and agent workflows.",
    },
    {
      name: "Sean Goedecke",
      site: "https://www.seangoedecke.com",
      feed: "https://www.seangoedecke.com/rss.xml",
      source: "https://www.meetgor.com/links/sean-goedecke-wired-projects-i-shipped-with-ai",
      note: "Clear, skeptical writing on software teams, product work, and AI.",
    },
    {
      name: "API Evangelist",
      site: "https://apievangelist.com",
      feed: "https://apievangelist.com/feed.xml",
      source: "https://www.meetgor.com/links/api-evangelist-replacing-the-petstore-openapi-with-the-train-travel-openapi-specs",
      note: "Useful if you care about OpenAPI, API governance, and practical API design.",
    },
    {
      name: "Lorna Jane Mitchell",
      site: "https://lornajane.net/blog",
      feed: "https://lornajane.net/feed",
      source: "https://www.meetgor.com/links/lorna-jane-s-blog",
      note: "Consistently strong API and developer-experience posts.",
    },
    {
      name: "Bob Belderbos",
      site: "https://belderbos.dev/blog",
      feed: "https://belderbos.dev/atom.xml",
      source: "https://www.meetgor.com/links/belderbos-dev-rust-is-for-people-who-want-to-be-punished-now-jochen-trusts-it-more-than-python",
      note: "Python, Rust, and AI with a practical coaching angle.",
    },
    {
      name: "Kevin Kelly",
      site: "https://kk.org/thetechnium",
      feed: "https://feedpress.me/thetechnium",
      source: "https://www.meetgor.com/links/kevin-kelly-substack-your-most-improbable-life",
      note: "Long-form thinking about tech, culture, and improbable futures.",
    },
    {
      name: "Waylon Walker",
      site: "https://waylonwalker.com",
      feed: "https://waylonwalker.com/rss.xml",
      source: "https://www.meetgor.com/links/why-building-my-blog-is-more-fun-than-filling-it",
      note: "Thoughtful personal writing about RSS, self-hosting, and building his own web stack.",
    },
    {
      name: "Dave Rupert",
      site: "https://daverupert.com",
      feed: "https://daverupert.com/atom.xml",
      source: "https://daverupert.com/2025/03/tag-you-re-it/",
      note: "Web craft, tooling, and browser-era writing with a strong RSS culture.",
    },
    {
      name: "Chris Coyier",
      site: "https://chriscoyier.net",
      feed: "https://chriscoyier.net/feed/",
      source: "https://chriscoyier.net/2026/06/01/social-rss-2/",
      note: "Practical web publishing and RSS-adjacent notes from a long-time web author.",
    },
  ]
}

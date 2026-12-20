// The tech blog at meetgor.com. Its posts come from the site's feed and are
// searchable with GET or QUERY. /v1/my/blogs is kept as an alias of these routes.
import { type Router } from "../lib/http"
import { getPost, searchPosts } from "./my"
import { groupIndex, type GroupInfo } from "./common"

export const techBlogGroup: GroupInfo = {
  id: "tech-blog",
  category: "blog",
  name: "Tech Blog",
  description: "Posts from the tech blog at meetgor.com, read from its feed. Search with GET, or with QUERY for structured filters.",
  resources: [
    { href: "/v1/tech-blog/posts", methods: ["GET", "QUERY"], description: "Tech blog posts, searchable" },
    { href: "/v1/tech-blog/posts/{slug}", methods: ["GET"], description: "One post with content" },
  ],
}

export function mountTechBlog(r: Router): void {
  r.get("/v1/tech-blog", ctx => groupIndex(ctx, techBlogGroup))
  r.read("/v1/tech-blog/posts", searchPosts("blog"))
  r.get("/v1/tech-blog/posts/:slug", getPost)
}

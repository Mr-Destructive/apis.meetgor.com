import { PROJECTS, STATUSES, type Project } from "../projects"
import { CATEGORIES, groupIndex, type Category, type GroupInfo } from "./common"
import { Params, json, list, notFound, paginate, type Ctx, type Router } from "../lib/http"

export const projectsGroup: GroupInfo = {
  id: "projects",
  category: "projects",
  name: "Projects",
  description: "A registry of everything built here and elsewhere, with status, repo and API links. Filter by category or status.",
  resources: [
    { href: "/v1/projects/items", methods: ["GET"], description: "Projects, filterable by category and status" },
    { href: "/v1/projects/items/{id}", methods: ["GET"], description: "One project" },
  ],
}

function items(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const category = p.oneOf("category", Object.keys(CATEGORIES) as Category[])
  const status = p.oneOf("status", STATUSES)
  const page = p.page({ defaultLimit: 20, maxLimit: 100 })
  p.done()
  const filtered = PROJECTS.filter(x => (!category || x.category === category) && (!status || x.status === status))
  return list(ctx, paginate(filtered, page), { cache: "static" })
}

function one(ctx: Ctx): Response {
  const id = ctx.params.id
  const project: Project | undefined = PROJECTS.find(x => x.id === id)
  if (!project) throw notFound(`No project ${id}. List them at /v1/projects/items.`)
  return json(project, { cache: "static" })
}

export function mountProjects(r: Router): void {
  r.get("/v1/projects", ctx => groupIndex(ctx, projectsGroup))
  r.get("/v1/projects/items", items)
  r.get("/v1/projects/items/:id", one)
}


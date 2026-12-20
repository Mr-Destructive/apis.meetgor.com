// JSON Patch as a service: send a document and an RFC 6902 patch, get the patched
// document back. Stateless, so nothing is stored and the same request always gives
// the same answer.
import { applyPatch, PatchError } from "../json-patch"
import { HttpError, json, readJson, type Ctx, type Router } from "../lib/http"
import { groupIndex, type GroupInfo } from "./common"

export const jsonPatchGroup: GroupInfo = {
  id: "json-patch",
  category: "tools",
  name: "JSON Patch",
  description: "Apply an RFC 6902 JSON Patch to a document you send. Stateless: nothing is stored.",
  resources: [{ href: "/v1/json-patch/apply", methods: ["POST"], description: "Apply a patch to a document" }],
}

async function apply(ctx: Ctx): Promise<Response> {
  const body = await readJson<{ document?: unknown; patch?: unknown }>(ctx.req)
  if (!("document" in body)) throw new HttpError(422, "invalid-parameters", "document is required.", { errors: [{ name: "document", reason: "required" }] })
  if (!Array.isArray(body.patch)) throw new HttpError(422, "invalid-parameters", "patch must be an array of operations.", { errors: [{ name: "patch", reason: "must be an array" }] })
  try {
    const result = applyPatch(body.document, body.patch)
    return json({ document: result, operations: body.patch.length }, { cache: "none" })
  } catch (err) {
    if (err instanceof PatchError) {
      throw new HttpError(422, "invalid-parameters", err.message, {
        errors: [{ name: `patch[${err.index}]`, reason: err.reason }],
        failed_operation: err.index,
      })
    }
    throw err
  }
}

export function mountJsonPatch(r: Router): void {
  r.get("/v1/json-patch", ctx => groupIndex(ctx, jsonPatchGroup))
  r.post("/v1/json-patch/apply", apply)
}

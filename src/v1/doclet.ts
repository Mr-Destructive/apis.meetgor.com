import { HttpError, json, type Ctx, type Router } from "../lib/http"
import {
  CAPABILITIES,
  DocumentTooLargeError,
  MAX_UPLOAD_BYTES,
  PAGE_SIZES,
  UploadTooLargeError,
  inspectDocument,
  loadInput,
  mergePdfs,
  normalizeAction,
  operateSingle,
} from "../doclet"
import { groupIndex, type GroupInfo } from "./common"

// Doclet stays on POST. inspect is side-effect free, but its body is a
// document, not a query: there is no GET equivalent, and keying a cache on a
// multi-megabyte upload buys nothing. operate and merge produce new files.

const BASE = "/v1/doclet"

function snake(key: string): string {
  return key.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)
}

function snakeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snakeKeys)
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [snake(k), snakeKeys(v)]))
  }
  return value
}

function tooLarge(): HttpError {
  return new HttpError(413, "payload-too-large", `Uploads are limited to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`)
}

// loadInput enforces the size cap while it reads the body, so a chunked
// upload without Content-Length is held to the same limit.
async function input(ctx: Ctx) {
  const type = (ctx.req.headers.get("content-type") || "").toLowerCase()
  if (!type.includes("multipart/form-data") && !type.includes("application/json")) {
    throw new HttpError(415, "unsupported-media-type", "Send multipart/form-data with a file field, or JSON with an https url.")
  }
  try {
    return await loadInput(ctx.req)
  } catch (err) {
    if (err instanceof UploadTooLargeError) throw tooLarge()
    throw new HttpError(400, "bad-request", err instanceof Error ? err.message : "Could not read the upload.")
  }
}

async function inspect(ctx: Ctx): Promise<Response> {
  const { file } = await input(ctx)
  if (!file) throw new HttpError(422, "invalid-parameters", "file is required", { errors: [{ name: "file", reason: "is required" }] })
  const inspection = await inspectDocument(file)
  return json(snakeKeys(inspection))
}

async function operate(ctx: Ctx): Promise<Response> {
  const { file, files, intent } = await input(ctx)
  if (!intent?.action) {
    throw new HttpError(422, "invalid-parameters", "intent.action is required", { errors: [{ name: "intent", reason: "needs an action" }] })
  }
  if (normalizeAction(intent.action) === "merge") return mergePdfs(files?.length ? files : file ? [file] : [], intent.outputName)
  if (!file) throw new HttpError(422, "invalid-parameters", "file is required", { errors: [{ name: "file", reason: "is required" }] })
  return operateSingle(file, intent)
}

async function merge(ctx: Ctx): Promise<Response> {
  const { file, files, intent } = await input(ctx)
  return mergePdfs(files?.length ? files : file ? [file] : [], intent?.outputName)
}

function capabilities(): Response {
  return json(
    {
      actions: CAPABILITIES.map(c => ({ action: c.action, description: c.description, kinds: c.kinds, supported: c.supported })),
      page_sizes: Object.keys(PAGE_SIZES),
      max_upload_bytes: MAX_UPLOAD_BYTES,
    },
    { cache: "static" },
  )
}

export const docletGroup: GroupInfo = {
  id: "doclet",
  category: "tools",
  name: "Doclet",
  description: "Inspect documents, and split, rotate, crop, merge or extract text from them.",
  resources: [
    { href: `${BASE}/capabilities`, methods: ["GET"], description: "Supported actions and formats" },
    { href: `${BASE}/inspect`, methods: ["POST"], description: "Detect type and read metadata of an upload" },
    { href: `${BASE}/operate`, methods: ["POST"], description: "Run one action on an upload" },
    { href: `${BASE}/merge`, methods: ["POST"], description: "Merge PDFs into one" },
  ],
}

// A DOCX that inflates past the XML cap is too large, not a server error.
function guard(h: (ctx: Ctx) => Promise<Response>) {
  return async (ctx: Ctx): Promise<Response> => {
    try {
      return await h(ctx)
    } catch (err) {
      if (err instanceof DocumentTooLargeError) throw new HttpError(413, "payload-too-large", err.message)
      throw err
    }
  }
}

export function mountDoclet(r: Router): void {
  r.get(BASE, ctx => groupIndex(ctx, docletGroup))
  r.get(`${BASE}/capabilities`, capabilities)
  r.post(`${BASE}/inspect`, guard(inspect))
  r.post(`${BASE}/operate`, guard(operate))
  r.post(`${BASE}/merge`, guard(merge))
}

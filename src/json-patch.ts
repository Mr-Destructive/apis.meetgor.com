// RFC 6902 JSON Patch, applied to a copy of the document. Pure: nothing is stored.

export class PatchError extends Error {
  constructor(
    public index: number,
    public reason: string,
  ) {
    super(`operation ${index}: ${reason}`)
  }
}

export interface Op {
  op: "add" | "remove" | "replace" | "move" | "copy" | "test"
  path: string
  value?: unknown
  from?: string
}

const OPS = ["add", "remove", "replace", "move", "copy", "test"] as const

function unescapeToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~")
}

function tokens(pointer: string, index: number): string[] {
  if (pointer === "") return []
  if (!pointer.startsWith("/")) throw new PatchError(index, `pointer "${pointer}" must be empty or start with "/"`)
  return pointer.slice(1).split("/").map(unescapeToken)
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

/** Returns the container that holds the last token, and that token. */
function parent(doc: unknown, path: string[], index: number): { container: any; key: string } {
  let cur: any = doc
  for (const token of path.slice(0, -1)) {
    if (Array.isArray(cur)) {
      const i = Number(token)
      if (!Number.isInteger(i) || i < 0 || i >= cur.length) throw new PatchError(index, `index ${token} is out of range`)
      cur = cur[i]
    } else if (isObject(cur) && Object.hasOwn(cur, token)) {
      cur = cur[token]
    } else {
      throw new PatchError(index, `path /${path.join("/")} does not exist`)
    }
  }
  return { container: cur, key: path[path.length - 1] }
}

function get(doc: unknown, path: string[], index: number): unknown {
  if (path.length === 0) return doc
  const { container, key } = parent(doc, path, index)
  if (Array.isArray(container)) {
    const i = Number(key)
    if (!Number.isInteger(i) || i < 0 || i >= container.length) throw new PatchError(index, `index ${key} is out of range`)
    return container[i]
  }
  if (isObject(container) && Object.hasOwn(container, key)) return container[key]
  throw new PatchError(index, `path /${path.join("/")} does not exist`)
}

function add(doc: unknown, path: string[], value: unknown, index: number): unknown {
  if (path.length === 0) return value
  const { container, key } = parent(doc, path, index)
  if (Array.isArray(container)) {
    if (key === "-") {
      container.push(value)
      return doc
    }
    const i = Number(key)
    if (!Number.isInteger(i) || i < 0 || i > container.length) throw new PatchError(index, `index ${key} is out of range`)
    container.splice(i, 0, value)
    return doc
  }
  if (isObject(container)) {
    container[key] = value
    return doc
  }
  throw new PatchError(index, `cannot add under a scalar at /${path.join("/")}`)
}

function remove(doc: unknown, path: string[], index: number): unknown {
  if (path.length === 0) throw new PatchError(index, "the whole document cannot be removed")
  const { container, key } = parent(doc, path, index)
  if (Array.isArray(container)) {
    const i = Number(key)
    if (!Number.isInteger(i) || i < 0 || i >= container.length) throw new PatchError(index, `index ${key} is out of range`)
    container.splice(i, 1)
    return doc
  }
  if (isObject(container) && Object.hasOwn(container, key)) {
    delete container[key]
    return doc
  }
  throw new PatchError(index, `path /${path.join("/")} does not exist`)
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (isObject(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]))
  return v
}

export function applyPatch(document: unknown, patch: unknown): unknown {
  if (!Array.isArray(patch)) throw new PatchError(-1, "the patch must be an array of operations")
  let doc = structuredClone(document)
  patch.forEach((raw, index) => {
    if (!isObject(raw) || !OPS.includes(raw.op as never)) throw new PatchError(index, `op must be one of: ${OPS.join(", ")}`)
    const op = raw as unknown as Op
    if (typeof op.path !== "string") throw new PatchError(index, "path must be a string")
    const path = tokens(op.path, index)
    switch (op.op) {
      case "add":
        doc = add(doc, path, structuredClone(op.value), index)
        break
      case "remove":
        doc = remove(doc, path, index)
        break
      case "replace":
        remove(doc, path, index)
        doc = add(doc, path, structuredClone(op.value), index)
        break
      case "test": {
        const actual = get(doc, path, index)
        if (!equal(actual, op.value)) throw new PatchError(index, `test failed at ${op.path}`)
        break
      }
      case "copy": {
        if (typeof op.from !== "string") throw new PatchError(index, "from is required for copy")
        doc = add(doc, path, structuredClone(get(doc, tokens(op.from, index), index)), index)
        break
      }
      case "move": {
        if (typeof op.from !== "string") throw new PatchError(index, "from is required for move")
        const from = tokens(op.from, index)
        const value = get(doc, from, index)
        doc = remove(doc, from, index)
        doc = add(doc, path, value, index)
        break
      }
    }
  })
  return doc
}

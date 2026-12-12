// A small JSON Schema checker for the subset the v1 spec uses. In strict mode,
// objects may not carry properties the schema does not declare, so responses
// cannot drift from the documentation unnoticed.

export function resolveRef(doc, ref) {
  if (!ref.startsWith("#/")) throw new Error(`external ref ${ref}`)
  return ref
    .slice(2)
    .split("/")
    .reduce((node, key) => node?.[key.replace(/~1/g, "/").replace(/~0/g, "~")], doc)
}

function deref(doc, schema) {
  let s = schema
  while (s && s.$ref) s = resolveRef(doc, s.$ref)
  return s
}

function typeOf(v) {
  if (v === null) return "null"
  if (Array.isArray(v)) return "array"
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number"
  return typeof v
}

function typeMatches(want, got) {
  return want === got || (want === "number" && got === "integer")
}

// Every property name a schema declares, following allOf.
function declared(doc, schema, out = new Set()) {
  const s = deref(doc, schema)
  if (!s) return out
  for (const k of Object.keys(s.properties || {})) out.add(k)
  for (const sub of s.allOf || []) declared(doc, sub, out)
  return out
}

function opensUp(doc, schema) {
  const s = deref(doc, schema)
  if (!s) return false
  if (s.additionalProperties !== undefined && s.additionalProperties !== false) return true
  const types = Array.isArray(s.type) ? s.type : [s.type]
  if (types.includes("object") && !s.properties && !s.allOf) return true // free-form object
  return (s.allOf || []).some(sub => opensUp(doc, sub))
}

export function validate(doc, schema, value, { strict = true, path = "$", shallow = false } = {}) {
  const errors = []
  const s = deref(doc, schema)
  if (!s) return errors

  if (s.allOf) {
    for (const sub of s.allOf) errors.push(...validate(doc, sub, value, { strict, path, shallow: true }))
  }
  if (s.oneOf || s.anyOf) {
    const opts = s.oneOf || s.anyOf
    const ok = opts.filter(o => validate(doc, o, value, { strict, path }).length === 0)
    if (ok.length === 0) errors.push(`${path}: matches none of oneOf/anyOf`)
  }

  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type]
    const got = typeOf(value)
    if (!types.some(t => typeMatches(t, got))) {
      errors.push(`${path}: expected ${types.join("|")}, got ${got}`)
      return errors
    }
  }
  if (s.enum && !s.enum.includes(value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`)
  if (typeof value === "number") {
    if (s.minimum !== undefined && value < s.minimum) errors.push(`${path}: below minimum`)
    if (s.maximum !== undefined && value > s.maximum) errors.push(`${path}: above maximum`)
  }
  if (typeof value === "string" && s.format === "date-time" && Number.isNaN(Date.parse(value))) {
    errors.push(`${path}: not a date-time`)
  }
  if (typeof value === "string" && s.format === "date-time" && !/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    errors.push(`${path}: not ISO 8601`)
  }

  if (Array.isArray(value)) {
    if (s.minItems !== undefined && value.length < s.minItems) errors.push(`${path}: fewer than ${s.minItems} items`)
    if (s.items) value.forEach((v, i) => errors.push(...validate(doc, s.items, v, { strict, path: `${path}[${i}]` })))
  }

  if (value && typeof value === "object" && !Array.isArray(value)) {
    const required = new Set(s.required || [])
    for (const sub of s.allOf || []) for (const r of deref(doc, sub)?.required || []) required.add(r)
    for (const r of required) if (!(r in value)) errors.push(`${path}: missing ${r}`)

    const props = s.properties || {}
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) errors.push(...validate(doc, props[k], v, { strict, path: `${path}.${k}` }))
      else if (s.additionalProperties && typeof s.additionalProperties === "object") {
        errors.push(...validate(doc, s.additionalProperties, v, { strict, path: `${path}.${k}` }))
      }
    }
    if (strict && !shallow && !opensUp(doc, s)) {
      const known = declared(doc, s)
      for (const k of Object.keys(value)) if (!known.has(k)) errors.push(`${path}: undocumented property ${k}`)
    }
  }
  return errors
}

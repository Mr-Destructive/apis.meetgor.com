// If-Match must survive Cloudflare weakening strong ETags on compressed responses.
import { test } from "node:test"
import assert from "node:assert/strict"
import { ifMatchAccepts } from "../src/lib/etag.ts"

const current = '"abc-v2"'

test("strong and weak copies of the current tag match", () => {
  assert.ok(ifMatchAccepts('"abc-v2"', current))
  assert.ok(ifMatchAccepts('W/"abc-v2"', current))
  assert.ok(ifMatchAccepts('*', current))
  assert.ok(ifMatchAccepts('"abc-v1", W/"abc-v2"', current))
})

test("other versions do not match", () => {
  assert.ok(!ifMatchAccepts('W/"abc-v1"', current))
  assert.ok(!ifMatchAccepts('"abc-v3"', current))
  assert.ok(!ifMatchAccepts('"abc-v2', current))
})

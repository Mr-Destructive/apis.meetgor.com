// Unit tests for doclet's URL input, run directly on the TypeScript source
// with fetch stubbed, since wrangler dev's fixture server is plain http.
import { afterEach, describe, test } from "node:test"
import assert from "node:assert/strict"
import { MAX_UPLOAD_BYTES, checkFetchUrl, loadInput } from "../src/doclet/index.ts"

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function jsonRequest(body) {
  return new Request("https://apis.meetgor.com/v1/doclet/inspect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("doclet url input", () => {
  test("refuses non-public and non-https targets before fetching", async () => {
    let fetched = 0
    globalThis.fetch = async () => {
      fetched++
      return new Response("x")
    }
    for (const url of [
      "http://example.org/a.pdf",
      "https://127.0.0.1/a.pdf",
      "https://2130706433/a.pdf",
      "https://0x7f.0.0.1/a.pdf",
      "https://[::1]/a.pdf",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/a.pdf",
      "https://metadata.google.internal/a",
      "https://intranet/a.pdf",
      "https://user:pass@docs.example.com/a.pdf",
      "https://docs.meetgor.com:8443/a.pdf",
      "https://apis.meetgor.com/v1/doclet/inspect",
      "https://other-worker.someone.workers.dev/",
      "file:///etc/passwd",
    ]) {
      await assert.rejects(loadInput(jsonRequest({ url })), /url must/, url)
    }
    assert.equal(fetched, 0)
    assert.equal(checkFetchUrl("https://www.meetgor.com/a.pdf").hostname, "www.meetgor.com")
  })

  test("does not follow redirects", async () => {
    let init
    globalThis.fetch = async (_url, i) => {
      init = i
      return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } })
    }
    await assert.rejects(loadInput(jsonRequest({ url: "https://files.meetgor.com/a.pdf" })), /redirects/)
    assert.equal(init.redirect, "manual")
  })

  test("caps the downloaded size even without Content-Length", async () => {
    let pulled = 0
    globalThis.fetch = async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            pulled += 1024 * 1024
            c.enqueue(new Uint8Array(1024 * 1024))
            if (pulled > 200 * 1024 * 1024) c.close()
          },
        }),
      )
    await assert.rejects(loadInput(jsonRequest({ url: "https://files.meetgor.com/huge.pdf" })), /limited to 20 MB/)
    assert.ok(pulled <= MAX_UPLOAD_BYTES + 2 * 1024 * 1024, `read ${pulled} bytes`)
  })

  test("refuses a declared Content-Length over the cap without reading", async () => {
    globalThis.fetch = async () => new Response("x", { headers: { "content-length": String(MAX_UPLOAD_BYTES + 1) } })
    await assert.rejects(loadInput(jsonRequest({ url: "https://files.meetgor.com/big.pdf" })), /limited to 20 MB/)
  })

  test("still loads a normal document", async () => {
    globalThis.fetch = async () => new Response("hello", { headers: { "content-type": "text/plain" } })
    const input = await loadInput(jsonRequest({ url: "https://files.meetgor.com/notes.txt", intent: { action: "inspect" } }))
    assert.equal(input.file.name, "notes.txt")
    assert.equal(await input.file.text(), "hello")
  })
})

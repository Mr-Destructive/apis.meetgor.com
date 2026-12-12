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

describe("doclet work limits", async () => {
  const { default: JSZip } = await import("jszip")
  const { PDFDocument } = await import("pdf-lib")
  const { DocumentTooLargeError, inspectDocument, operateSingle } = await import("../src/doclet/index.ts")

  async function docx(documentXml) {
    const zip = new JSZip()
    zip.file("word/document.xml", documentXml)
    zip.file("docProps/core.xml", "<cp:coreProperties><dc:title>Plan</dc:title></cp:coreProperties>")
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })
    return new File([bytes], "a.docx")
  }

  async function onePagePdf() {
    const pdf = await PDFDocument.create()
    pdf.addPage([200, 200])
    return new File([await pdf.save()], "one.pdf", { type: "application/pdf" })
  }

  test("docx text is still extracted", async () => {
    const f = await docx('<w:body><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:t xml:space="preserve">world</w:t></w:r></w:p><w:p><w:r><w:t>Second &amp; last</w:t></w:r></w:p></w:body>')
    const res = await operateSingle(f, { action: "extract-text" })
    const body = await res.json()
    assert.equal(body.text, "Hello world\nSecond & last")
    assert.equal(body.paragraphs, 2)
    const meta = (await inspectDocument(f)).metadata
    assert.equal(meta.title, "Plan")
    assert.equal(meta.paragraphCount, 2)
  })

  test("a docx that inflates past the cap is refused, not inflated", async () => {
    const f = await docx("a".repeat(12 * 1024 * 1024))
    assert.ok(f.size < 100 * 1024, `bomb is ${f.size} bytes`)
    await assert.rejects(inspectDocument(f), DocumentTooLargeError)
    await assert.rejects(operateSingle(f, { action: "extract-text" }), DocumentTooLargeError)
  })

  test("unclosed tags do not make text extraction quadratic", async () => {
    for (const [name, body] of [["lt.html", "<".repeat(2_000_000)], ["open.html", "<a".repeat(1_000_000)]]) {
      const t = Date.now()
      const res = await operateSingle(new File([body], name, { type: "text/html" }), { action: "extract-text" })
      assert.equal(res.status, 200)
      assert.ok(Date.now() - t < 2000, `${name} took ${Date.now() - t} ms`)
    }
    const t = Date.now()
    await operateSingle(await docx("<w:p><w:t>".repeat(300_000)), { action: "extract-text" })
    assert.ok(Date.now() - t < 2000, `docx took ${Date.now() - t} ms`)
  })

  test("page ranges are clamped before looping", async () => {
    const t = Date.now()
    const res = await operateSingle(await onePagePdf(), { action: "rotate", params: { pages: "1-4000000000" } })
    assert.equal(res.status, 200)
    assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`)
  })

  test("add caps the number of pages", async () => {
    for (const count of [50000, 0, -1, 1.5, "lots"]) {
      const res = await operateSingle(await onePagePdf(), { action: "add", params: { count } })
      assert.equal(res.status, 400, String(count))
    }
    const ok = await operateSingle(await onePagePdf(), { action: "add", params: { count: 3 } })
    assert.equal(ok.status, 200)
    assert.equal((await PDFDocument.load(await ok.arrayBuffer())).getPageCount(), 4)
  })
})

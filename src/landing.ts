export interface LandingEndpoint {
  methods: string[]
  href: string
}

export interface LandingApi {
  name: string
  description: string
  path: string
  docs: string
  endpoints: LandingEndpoint[]
}

const VISIBLE = 4

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

// Dim the {params} so the fixed part of a path reads first.
function pathHtml(href: string): string {
  return esc(href).replace(/\{([^}]+)\}/g, '<span class="param">{$1}</span>')
}

// Only plain GET paths without {params} can be opened straight from a browser.
function endpointHtml(e: LandingEndpoint): string {
  const methods = e.methods.filter(m => m !== "HEAD" && m !== "OPTIONS")
  const badges = methods.map(m => `<span class="m m-${esc(m.toLowerCase())}">${esc(m)}</span>`).join("")
  const linkable = methods.includes("GET") && !e.href.includes("{")
  const path = linkable ? `<a href="${esc(e.href)}">${pathHtml(e.href)}</a>` : `<span>${pathHtml(e.href)}</span>`
  return `<li><span class="ms">${badges}</span><code>${path}</code></li>`
}

function groupHtml(api: LandingApi): string {
  const shown = api.endpoints.slice(0, VISIBLE).map(endpointHtml).join("")
  const rest = api.endpoints.slice(VISIBLE)
  const more = rest.length
    ? `<details><summary>${rest.length} more</summary><ul>${rest.map(endpointHtml).join("")}</ul></details>`
    : ""
  return `
      <section class="card">
        <header>
          <h2><a href="${esc(api.path)}">${esc(api.name)}</a></h2>
          <a class="docs" href="${esc(api.docs)}">docs</a>
        </header>
        <p>${esc(api.description)}</p>
        <ul>${shown}</ul>${more}
      </section>`
}

export function renderLanding(apis: LandingApi[]): string {
  const example = "curl https://apis.meetgor.com/v1/my/blogs?limit=3"
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>apis.meetgor.com</title>
  <meta name="description" content="Small public APIs I build and run: blog, newsletter, games, LLM pricing, flights." />
  <style>
    :root {
      color-scheme: light dark;
      --bg: #ffffff; --card: #ffffff; --text: #1a202c; --muted: #718096; --faint: #a0aec0;
      --border: #e2e8f0; --accent: #3182ce; --code-bg: #f7fafc;
      --get: #2f855a; --query: #3182ce; --post: #b7791f; --delete: #c53030;
      --mono: 'SF Mono', Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;
      --sans: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #121212; --card: #171717; --text: #e8e8e8; --muted: #9aa0a6; --faint: #6b7076;
        --border: #2a2a2a; --accent: #ff6600; --code-bg: #1c1c1c;
        --get: #68d391; --query: #63b3ed; --post: #f6ad55; --delete: #fc8181;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.6 var(--sans); }
    main { max-width: 920px; margin: 0 auto; padding: 3.5rem 1.5rem 3rem; }
    a { color: inherit; text-decoration: none; }
    a:hover { color: var(--accent); }
    code, pre { font-family: var(--mono); }

    .top h1 { font: 700 1.6rem/1.2 var(--mono); margin: 0; letter-spacing: -0.02em; }
    .top p { color: var(--muted); margin: 0.5rem 0 1.25rem; max-width: 60ch; }
    .facts { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0 0 1.5rem; padding: 0; list-style: none; }
    .facts li { font: 0.78rem var(--mono); color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 0.15rem 0.65rem; }
    .try { display: flex; align-items: center; gap: 0.75rem; background: var(--code-bg); border: 1px solid var(--border); border-radius: 8px; padding: 0.7rem 0.9rem; }
    .try code { flex: 1; font-size: 0.88rem; overflow-x: auto; white-space: nowrap; }
    .try code::before { content: "$ "; color: var(--faint); }
    .try button { font: 0.78rem var(--mono); color: var(--muted); background: none; border: 1px solid var(--border); border-radius: 6px; padding: 0.2rem 0.6rem; cursor: pointer; }
    .try button:hover { color: var(--accent); border-color: var(--accent); }

    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; margin-top: 2.5rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 1.1rem 1.2rem 1rem; }
    .card header { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; }
    .card h2 { font-size: 1.02rem; margin: 0; }
    .docs { font: 0.78rem var(--mono); color: var(--accent); }
    .docs::after { content: " \\2192"; }
    .card p { color: var(--muted); font-size: 0.9rem; margin: 0.3rem 0 0.8rem; }
    .card ul { list-style: none; margin: 0; padding: 0; }
    .card li { display: flex; align-items: baseline; gap: 0.6rem; padding: 0.18rem 0; font-size: 0.8rem; min-width: 0; }
    .card li code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .param { color: var(--faint); }
    .ms { display: inline-flex; gap: 0.25rem; flex: none; width: 6.4rem; }
    .m { font: 600 0.62rem/1 var(--mono); letter-spacing: 0.04em; padding: 0.22rem 0.35rem; border-radius: 4px; border: 1px solid currentColor; opacity: 0.9; }
    .m-get { color: var(--get); } .m-query { color: var(--query); } .m-post, .m-put, .m-patch { color: var(--post); } .m-delete { color: var(--delete); }
    details { margin-top: 0.25rem; }
    summary { cursor: pointer; font: 0.75rem var(--mono); color: var(--faint); list-style: none; padding: 0.2rem 0; }
    summary::-webkit-details-marker { display: none; }
    summary::before { content: "+ "; }
    details[open] summary::before { content: "- "; }

    footer { margin-top: 2.5rem; padding-top: 1.25rem; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; font: 0.82rem var(--mono); color: var(--muted); }
    footer span { margin-left: auto; color: var(--faint); }
    @media (max-width: 700px) {
      main { padding-top: 2rem; }
      .grid { grid-template-columns: 1fr; }
      footer span { margin-left: 0; width: 100%; }
    }
  </style>
</head>
<body>
  <main>
    <section class="top">
      <h1>apis.meetgor.com</h1>
      <p>Small APIs I built for my own stuff. Free to use, no keys. Be nice to them.</p>
      <ul class="facts">
        <li>no auth</li><li>JSON</li><li>HTTP QUERY</li><li>OpenAPI</li><li>problem+json errors</li>
      </ul>
      <div class="try"><code id="ex">${esc(example)}</code><button type="button" onclick="navigator.clipboard.writeText(document.getElementById('ex').textContent);this.textContent='copied'">copy</button></div>
    </section>
    <div class="grid">${apis.map(groupHtml).join("")}
    </div>
    <footer>
      <a href="/docs">docs</a>
      <a href="/v1/openapi.json">openapi.json</a>
      <a href="/v1">/v1 index</a>
      <a href="https://www.meetgor.com">meetgor.com</a>
      <a href="https://github.com/Mr-Destructive/apis.meetgor.com">source</a>
      <span>JSON for clients, this page for browsers.</span>
    </footer>
  </main>
</body>
</html>`
}

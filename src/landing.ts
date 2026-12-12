interface LandingApi {
  name: string
  description: string
  path: string
  endpoints: string[]
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function docsPath(path: string): string {
  return `/${path.split("/").filter(Boolean)[0]}/docs`
}

// Endpoints with {params} or non-GET methods can't be opened in a browser, so they render as text.
function endpointHtml(endpoint: string): string {
  const linkable = !endpoint.includes("{") && !/^[A-Z]+ /.test(endpoint)
  return linkable ? `<a href="${esc(endpoint)}">${esc(endpoint)}</a>` : `<span>${esc(endpoint)}</span>`
}

export function renderLanding(apis: LandingApi[]): string {
  const rows = apis
    .map(
      api => `
      <section class="api">
        <div class="api-head">
          <h2><a href="${esc(api.path)}">${esc(api.name)}</a></h2>
          <a class="docs" href="${esc(docsPath(api.path))}">docs</a>
        </div>
        <p>${esc(api.description)}</p>
        <ul>${api.endpoints.map(e => `<li>${endpointHtml(e)}</li>`).join("")}</ul>
      </section>`,
    )
    .join("")

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>apis.meetgor.com</title>
  <meta name="description" content="Small public APIs I build and run. Blog, newsletter, games, LLM pricing, flights." />
  <style>
    :root {
      --bg: #ffffff; --text: #2d3748; --muted: #718096; --border: #e2e8f0;
      --link: #3182ce; --link-hover: #2c5aa0; --code-bg: #f7fafc;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #121212; --text: #ffffff; --muted: #00ffff; --border: #444444;
        --link: #ff6600; --link-hover: #4682b4; --code-bg: #1c1c1c;
      }
    }
    * { box-sizing: border-box; }
    body {
      background: var(--bg); color: var(--text);
      font-family: 'SF Mono', Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;
      line-height: 1.6; max-width: 750px; margin: 0 auto; padding: 2rem;
    }
    a { color: var(--link); text-decoration: none; }
    a:hover { color: var(--link-hover); }
    header { border-bottom: 1px solid var(--border); padding-bottom: 1.25rem; margin-bottom: 2rem; }
    h1 { font-size: 1.6rem; margin: 0 0 0.25rem 0; letter-spacing: -0.02em; }
    .sub { color: var(--muted); margin: 0 0 1rem 0; }
    pre {
      background: var(--code-bg); border: 1px solid var(--border);
      padding: 0.75rem 1rem; overflow-x: auto; font-size: 0.85rem; margin: 0;
    }
    .grid { display: grid; gap: 1px; background: var(--border); border: 1px solid var(--border); }
    .api { background: var(--bg); padding: 1rem 1.1rem; }
    .api-head { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; }
    .api h2 { font-size: 1rem; margin: 0; }
    .api h2 a { color: var(--text); }
    .api:hover h2 a { color: var(--link); }
    .docs { font-size: 0.8rem; }
    .docs::after { content: " ->"; }
    .api p { color: var(--muted); font-size: 0.88rem; margin: 0.3rem 0 0.6rem 0; }
    .api ul { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; font-size: 0.8rem; }
    .api li span { color: var(--muted); }
    footer { margin-top: 2rem; font-size: 0.85rem; color: var(--muted); display: flex; gap: 1rem; flex-wrap: wrap; }
  </style>
</head>
<body>
  <header>
    <h1>apis.meetgor.com</h1>
    <p class="sub">Small APIs I built for my own stuff. Free to use, no keys. Be nice to them.</p>
    <pre>curl https://apis.meetgor.com/my/blogs?limit=3</pre>
  </header>
  <main class="grid">${rows}
  </main>
  <footer>
    <a href="/docs">openapi</a>
    <a href="https://www.meetgor.com">meetgor.com</a>
    <a href="https://github.com/Mr-Destructive/apis.meetgor.com">source</a>
    <span>JSON for clients, this page for browsers.</span>
  </footer>
</body>
</html>`
}

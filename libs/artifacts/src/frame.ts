/**
 * How a live artifact (HTML, or a Mermaid diagram drawn by script) is served so that it runs apart
 * from konnect (docs/plans/konnect-artifacts.md, "Security: live HTML").
 *
 * It is its own document, at the server's frame route, never inline in the app: the response's
 * `Content-Security-Policy` begins with `sandbox`, so the browser gives it an opaque origin wherever
 * it is opened, in the app's iframe or on its own. It can't read konnect's cookies or storage, or
 * reach the app around it. Its scripts may come from its own page and from the installation's
 * script sources (the admin setting artifacts.script_sources); it may fetch and show what it likes
 * over https, since it holds nothing to leak.
 */

/** Where an artifact's scripts may come from, unless an admin says otherwise: the CDNs Claude's artifacts use. */
export const DEFAULT_SCRIPT_SOURCES: readonly string[] = ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com'];

/** Mermaid, which a diagram's frame loads: allowed for that frame whatever the list says. */
export const MERMAID_MODULE = 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';

/** What the sandbox lets a frame do: run scripts, open a link in a new tab, show a form and an alert. Never same-origin. */
export const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads';

/** Checks a list of script sources: https origins (or origins with a path), at most 50, each written once. */
export function checkScriptSources(v: unknown): string[] {
  if (!Array.isArray(v)) throw new Error('give a list of https origins, such as ["https://cdn.jsdelivr.net"]');
  if (v.length > 50) throw new Error('at most 50 sources');
  const out: string[] = [];
  for (const s of v) {
    if (typeof s !== 'string') throw new Error('each source is a string');
    let u: URL;
    try { u = new URL(s); } catch { throw new Error(`${s} isn't a URL`); }
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new Error(`${s} isn't an https origin`);
    // An origin, or an origin and a path: CSP's own source expressions.
    const kept = u.pathname === '/' && !s.endsWith('/') ? u.origin : `${u.origin}${u.pathname}`;
    if (/[\s;,']/.test(kept)) throw new Error(`${s} can't be a source`);
    if (!out.includes(kept)) out.push(kept);
  }
  return out;
}

/** The policy a frame is served with. */
export function framePolicy(scriptSources: readonly string[], extra: readonly string[] = []): string {
  const scripts = [...new Set([...scriptSources, ...extra])].join(' ');
  return [
    `sandbox ${SANDBOX}`,
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${scripts}`.trim(),
    "style-src 'unsafe-inline' https:",
    'img-src https: data: blob:',
    'font-src https: data:',
    'media-src https: data: blob:',
    'connect-src https:',
    "worker-src blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** An HTML artifact's page as its frame serves it: the policy also in a meta tag, first in its head. */
export function framedHtml(html: string, policy: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/^sandbox [^;]*; /, '').replace(/"/g, '&quot;')}">`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? `${doctype[0]}${meta}${html.slice(doctype[0].length)}` : `<!doctype html>${meta}${html}`;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A Mermaid diagram's page: the diagram's text, drawn by Mermaid once it loads. */
export function mermaidHtml(source: string, title: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#fff}pre.mermaid{margin:0;display:flex;justify-content:center}.err{color:#b00020;white-space:pre-wrap}</style>
</head><body><pre class="mermaid">${escapeHtml(source)}</pre>
<script type="module">
try {
  const { default: mermaid } = await import(${JSON.stringify(MERMAID_MODULE)});
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
  await mermaid.run();
} catch (e) {
  const p = document.createElement('p'); p.className = 'err'; p.textContent = 'This diagram could not be drawn: ' + (e && e.message || e); document.body.append(p);
}
</script></body></html>`;
}

import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join, relative, resolve, sep } from 'path';

export type DocEntry = { path: string; title: string; section: string };

const IGNORED = new Set(['node_modules', '.git']);

function docsRoot() {
  const candidates = [join(process.cwd(), 'docs'), join(__dirname, '..', '..', 'docs')];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

function titleOf(markdown: string, fallback: string) {
  const heading = markdown.match(/^#\s+(.+)$/m);
  return heading ? heading[1].trim() : fallback;
}

/** All markdown docs under `docs/`, grouped by their sub-folder. */
export function listDocs(): DocEntry[] {
  const root = docsRoot();
  if (!existsSync(root)) return [];
  const out: DocEntry[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (IGNORED.has(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (name.toLowerCase().endsWith('.md')) {
        const rel = relative(root, full).split(sep).join('/');
        const markdown = readFileSync(full, 'utf8');
        const section = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : 'General';
        out.push({ path: rel, title: titleOf(markdown, rel.replace(/\.md$/i, '')), section });
      }
    }
  };
  walk(root);
  return out;
}

/** Read one doc, refusing anything outside `docs/` or not a markdown file. */
export function readDoc(docPath: string): { path: string; markdown: string } | null {
  const root = resolve(docsRoot());
  const full = resolve(root, docPath);
  if (full !== root && !full.startsWith(root + sep)) return null;
  if (!full.toLowerCase().endsWith('.md') || !existsSync(full)) return null;
  return { path: docPath, markdown: readFileSync(full, 'utf8') };
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeHref(href: string) {
  return /^(https?:|mailto:|#|\/)/i.test(href) ? href : '#';
}

function inline(text: string) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, (_m, code) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  out = out.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m, label, href) => `<a href="${safeHref(href)}" rel="noopener">${label}</a>`,
  );
  return out;
}

function splitRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/** Small markdown renderer for the docs (headings, lists, tables, code, links). */
export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let listTag: 'ul' | 'ol' | null = null;
  let paragraph: string[] = [];

  const closeList = () => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = null;
    }
  };
  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${inline(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      flushParagraph();
      closeList();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      flushParagraph();
      closeList();
      out.push('<hr/>');
      continue;
    }

    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) &&
      lines[i + 1].includes('-')
    ) {
      flushParagraph();
      closeList();
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      i -= 1;
      out.push(
        `<div class="table"><table><thead><tr>${header
          .map((cell) => `<th>${inline(cell)}</th>`)
          .join('')}</tr></thead><tbody>${rows
          .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushParagraph();
      closeList();
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      i -= 1;
      out.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (unordered || ordered) {
      flushParagraph();
      const tag = unordered ? 'ul' : 'ol';
      if (listTag !== tag) {
        closeList();
        out.push(`<${tag}>`);
        listTag = tag;
      }
      out.push(`<li>${inline((unordered || ordered)![1])}</li>`);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }

    paragraph.push(line.trim());
  }

  flushParagraph();
  closeList();
  return out.join('\n');
}

const STYLES = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1220;color:#e5eefc}
a{color:#67e8f9;text-decoration:none}
a:hover{text-decoration:underline}
.layout{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:100vh}
@media(max-width:820px){.layout{grid-template-columns:1fr}.sidebar{position:static;max-height:none}}
.sidebar{background:#0f172a;border-right:1px solid #1f2a3d;padding:20px 14px;overflow:auto;position:sticky;top:0;max-height:100vh}
.sidebar h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#7c8aa5;margin:18px 6px 6px}
.sidebar a{display:block;padding:7px 8px;border-radius:8px;color:#c7d2e5;font-size:13px}
.sidebar a:hover{background:#172033;text-decoration:none}
.sidebar a.active{background:#1d4ed8;color:#fff}
main{padding:32px 28px 80px;max-width:980px}
h1{font-size:30px;margin:0 0 18px;border-bottom:1px solid #1f2a3d;padding-bottom:12px}
h2{font-size:22px;margin:30px 0 10px}
h3{font-size:17px;margin:22px 0 8px}
p,li{line-height:1.65;color:#d3dbea}
code{background:#111a2c;border:1px solid #1f2a3d;border-radius:5px;padding:1px 5px;font-size:.88em;color:#a5f3fc}
pre{background:#0d1524;border:1px solid #1f2a3d;border-radius:12px;padding:14px;overflow:auto}
pre code{background:none;border:0;padding:0;color:#d8e6ff}
.table{overflow:auto;margin:12px 0}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{border:1px solid #223049;padding:7px 10px;text-align:left;vertical-align:top}
th{background:#111a2c;color:#e5eefc}
tr:nth-child(even) td{background:#0f1728}
blockquote{margin:12px 0;padding:8px 14px;border-left:3px solid #1d4ed8;background:#101a2c;color:#b9c6dd}
hr{border:0;border-top:1px solid #1f2a3d;margin:22px 0}
.index{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin:16px 0 28px}
.card{display:block;background:#111827;border:1px solid #223049;border-radius:14px;padding:16px}
.card:hover{border-color:#334155;text-decoration:none}
.card strong{display:block;margin-bottom:4px;color:#e5eefc}
.card p{color:#94a3b8;margin:0;font-size:13px}
.muted{color:#94a3b8;font-size:13px}
`;

function shell(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(
    title,
  )} · DukaanHub Docs</title><style>${STYLES}</style></head><body>${body}</body></html>`;
}

function sidebar(docs: DocEntry[], active?: string) {
  const sections = new Map<string, DocEntry[]>();
  for (const doc of docs) {
    const list = sections.get(doc.section) ?? [];
    list.push(doc);
    sections.set(doc.section, list);
  }
  const items = [...sections.entries()]
    .map(
      ([section, entries]) =>
        `<h2>${escapeHtml(section)}</h2>${entries
          .map(
            (doc) =>
              `<a class="${doc.path === active ? 'active' : ''}" href="/docs/view?doc=${encodeURIComponent(
                doc.path,
              )}">${escapeHtml(doc.title)}</a>`,
          )
          .join('')}`,
    )
    .join('');
  return `<aside class="sidebar"><a href="/docs" style="font-weight:800;font-size:16px;padding:4px 8px;display:block;color:#e5eefc">DukaanHub Docs</a>${items}</aside>`;
}

export function renderDocsIndexPage(docs: DocEntry[]): string {
  const body = `<div class="layout">${sidebar(docs)}<main>
<h1>DukaanHub Docs</h1>
<p class="muted">Repository documentation, rendered from the <code>docs/</code> folder.</p>
<h2>API surfaces</h2>
<div class="index">
<a class="card" href="/docs/api"><strong>API Docs</strong><p>REST API Swagger documentation.</p></a>
<a class="card" href="/docs/webhooks"><strong>Webhook Docs</strong><p>Inbound webhook endpoints and contracts.</p></a>
<a class="card" href="/docs/events"><strong>Events Docs</strong><p>Realtime Socket.IO events and event-related endpoints.</p></a>
</div>
<h2>Guides &amp; references</h2>
<div class="index">${docs
    .map(
      (doc) =>
        `<a class="card" href="/docs/view?doc=${encodeURIComponent(doc.path)}"><strong>${escapeHtml(
          doc.title,
        )}</strong><p>${escapeHtml(doc.path)}</p></a>`,
    )
    .join('')}</div>
</main></div>`;
  return shell('Index', body);
}

export function renderDocPage(
  title: string,
  html: string,
  docs: DocEntry[],
  active?: string,
): string {
  const body = `<div class="layout">${sidebar(docs, active)}<main>
<p><a href="/docs">← All docs</a></p>
${html}
</main></div>`;
  return shell(title, body);
}

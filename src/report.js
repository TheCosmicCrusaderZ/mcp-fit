import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import pkg from '../package.json' with { type: 'json' };

const css = readFileSync(new URL('./report.css', import.meta.url), 'utf8');
const client = readFileSync(new URL('./report-client.js', import.meta.url), 'utf8');
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const copy = '<button class="copy" type="button" aria-live="polite">Copy</button>';
const profile = r => `${esc(r.era)} ${esc(r.version ?? '')}`;
const labels = { spawn: 'Process spawn', handshake: 'Handshake', listing: 'List tools', inventory: 'Other lists', shutdown: 'Shutdown', validation: 'Compile schemas' };

function health(r, max) {
  const doctor = r.doctor;
  const bars = Object.entries(r.trace.timings ?? {}).map(([key, ms]) => `<div class="bar"><span>${esc(labels[key] ?? key)}</span><meter min="0" max="${max}" value="${ms}" aria-label="${esc(key)} milliseconds"></meter><code>${ms} ms</code></div>`).join('');
  return `<section class="profile"><div class="line"><h2>${profile(r)}</h2><strong class="${r.ok ? 'pass' : 'error'}">${r.ok ? 'Passed' : 'Failed'}</strong></div>
    <p>${r.tools ? `${r.tools.length} tools` : 'Check incomplete'} · ${r.trace.elapsedMs} ms total</p>
    ${r.inventory ? `<p>${r.inventory.prompts.length} prompts · ${r.inventory.resources.length} resources · ${r.inventory.resourceTemplates.length} templates</p>` : ''}
    ${r.coverage && r.cases.length ? `<p>${r.coverage.covered} of ${r.coverage.total} tools have passing examples.</p>` : ''}
    ${bars}${doctor ? `<p>${doctor.bytes.toLocaleString('en-US')} bytes · ~${doctor.estimatedTokens.toLocaleString('en-US')} tokens estimated</p>` : ''}
    ${r.comparison === 'protocol' ? `<p>Compared with protocol ${esc(r.baselineVersion)}, not a release.</p>` : ''}</section>`;
}

function findings(r) {
  const rows = [];
  const add = (kind, title, lines) => rows.push({ kind, title, lines, run: r });
  const d = r.diagnostic;
  if (d) add('Error', `${d.code} · ${d.problem}`, [d.evidence, d.action]);
  if (r.trace.fallback) add('Note', 'Legacy fallback', [r.trace.fallback, 'Use --era legacy to skip modern discovery.']);
  const failed = (r.cases ?? []).filter(c => c.reason);
  for (const c of failed) {
    const lines = c.issues.map(i => `${i.path || '(root)'}: ${i.problem}`);
    for (const diff of r.diffs ?? []) if (diff.name === c.name) {
      for (const hint of diff.hints) if (hint.passes.includes(c.id)) {
        lines.push(`A copy passed after changing ${hint.from} to ${hint.to}. Verify the field’s meaning before migrating.`);
      }
    }
    add('Error', `${c.name} · ${c.id} · ${c.status}`, lines);
  }
  const diffs = new Map((r.diffs ?? []).map(diff => [`Changed ${diff.schema}: ${diff.name}`, diff]));
  for (const [kind, messages] of [['Error', d ? [] : r.errors.slice(failed.length)], ['Warning', r.warnings], ['Note', r.changes]]) {
    for (const title of messages ?? []) {
      const diff = diffs.get(title);
      const lines = [];
      if (diff) {
        for (const hint of diff.hints) {
          lines.push(`Possible rename: ${hint.from} → ${hint.to}`);
          if (hint.passes.length) lines.push(`Validated after renaming a copy: ${hint.passes.join(', ')}. Verify meaning before migrating.`);
        }
        for (const f of diff.fields) lines.push(`${f.path}: ${f.change}`);
        if (!lines.length) lines.push('Annotation or ordering differences only.');
      } else if (title.startsWith('Removed tool:')) lines.push('Check whether the tool was renamed or disabled before updating consumers.');
      add(kind, title, lines);
    }
  }
  for (const f of r.doctor?.findings ?? []) add('Advisory', f.advice, [f.code, ...f.locations]);
  if (r.doctor?.descriptionsKnown === false) add('Note', 'Tool descriptions unavailable', ['Recapture this older snapshot to check descriptions.']);
  return rows;
}

function row({ kind, title, lines, run }) {
  return `<article data-entry data-kind="${kind}"><div class="content"><div class="meta"><b class="${kind.toLowerCase()}">${kind}</b> ${profile(run)}</div>
    <h3>${esc(title)}</h3>${lines.map(text => `<p>${esc(text)}</p>`).join('')}</div>${copy}</article>`;
}

function schema(tool, r) {
  const { name, description, inputSchema, outputSchema } = tool;
  return `<details data-entry data-kind="Schema"><summary><code>${esc(name)}</code> <small>${profile(r)}</small></summary>
    <div class="schema">${description ? `<p>${esc(description)}</p>` : ''}<div class="line"><b>Tool contract</b>${copy}</div>
    <pre>${esc(JSON.stringify({ inputSchema, outputSchema }, null, 2))}</pre></div></details>`;
}

export function report(runs, catalogs) {
  const nonce = randomBytes(18).toString('base64');
  const max = Math.max(1, ...runs.flatMap(r => Object.values(r.trace.timings ?? {})));
  const kinds = ['Error', 'Warning', 'Advisory', 'Note'];
  const items = runs.flatMap(findings).sort((a,b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
  const tools = runs.flatMap(r => (catalogs.get(r.era) ?? []).map(tool => schema(tool, r)));
  const passed = runs.filter(r => r.ok).length;
  const cases = runs.flatMap(r => r.cases ?? []);
  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const headline = passed === runs.length ? 'All profiles passed' : passed ? 'Partial compatibility' : 'Compatibility check failed';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>MCP Fit | ${headline}</title><style nonce="${nonce}">${css}</style></head>
  <body><header><div class="line wrap"><b>MCP Fit <span>/ Diagnostic report</span></b><time>${timestamp} UTC</time></div></header>
  <main class="wrap"><h1>${headline}</h1><p>${passed} of ${runs.length} profiles passed · ${cases.length ? `${cases.filter(c => !c.reason).length} of ${cases.length} examples accepted` : 'No consumer examples checked'} · No tools invoked</p>
  <div class="layout"><aside><h2>Performance</h2>${runs.map(r => health(r, max)).join('')}<small>Single run. Spawn and handshake can overlap. Failed stages show time spent attempting the check.</small></aside>
  <div class="review"><div class="controls"><input type="search" aria-label="Search report" placeholder="Search tools or issues"><select aria-label="Filter report"><option value="">All entries</option>${[...kinds,'Schema'].map(k => `<option>${k}</option>`).join('')}</select></div>
  <div id="empty" role="status" hidden>No matches. Clear your search or choose another filter.</div>
  <section data-group><h2>Findings <span>${items.length}</span></h2>${items.map(row).join('') || '<p>No issues or changes detected in the selected checks.</p>'}</section>
  <section data-group><h2>Tool schemas <span>${tools.length}</span></h2>${tools.join('') || '<p>No validated schemas available.</p>'}</section></div></div>
  <footer>MCP Fit ${pkg.version} · Offline report. Review schemas and descriptions before sharing.</footer></main>
  <script nonce="${nonce}">${client}</script></body></html>`;
}

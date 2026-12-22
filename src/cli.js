#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import pkg from '../package.json' with { type: 'json' };
import { compareExtras, extras } from './inventory.js';
import { coverage, parsePolicy, evaluate } from './policy.js';
import { probe } from './probe.js';
import { checkCases, compare, contract } from './contracts.js';
import { diagnose, fault } from './diagnostics.js';
import { inspectCatalog, doctorLines } from './doctor.js';
import { explainRun, guide, tutorial } from './guide.js';
import { inspectConfig, configText } from './config.js';

const help = `MCP Fit checks a server's tool definitions without calling its tools.

New here? Run mcp-fit start for a guided check, or mcp-fit learn for a demo.
Use mcp-fit check for a short explanation or mcp-fit doctor for technical details.
Check setup without starting any servers: mcp-fit config path/to/mcp.json [--json]

Choose one way to connect:
  mcp-fit doctor --era auto -- node server.js
  mcp-fit doctor --era auto --url https://example.org/mcp
  mcp-fit doctor --from snapshot.json

For a local server, put its start command after -- and all MCP Fit options before it.
Doctor checks timing and tool descriptions. Omit doctor for a basic check.

Connection options:
  --era auto|legacy|modern|both   Doctor tries both separately by default.
                                  Other checks use auto to find a working method.
  --timeout MS                   Wait up to this many milliseconds per request (5000)
  --token-env NAME               Read an HTTP token from this environment variable
  --all                          Include prompts, resources and templates

Check an update:
  --save FILE                    Save the current definitions (one live profile)
  --baseline FILE                Compare with definitions you saved earlier
  --cases FILE                   Check example inputs and optional saved responses
  --policy FILE                  Apply your project's pass/fail rules
  --strict                       Fail on any schema change during comparison

Share the results:
  --html FILE                    Create a report you can open in a browser
  --markdown FILE                Write a Markdown summary
  --github-summary               Add the summary to a GitHub Actions job
  --json                         Print results as JSON

  --version                      Show the installed version
  --help                         Show this help`;

async function load(file) {
  try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (e) { throw fault('FILE', `${e instanceof SyntaxError ? 'Invalid JSON' : 'Cannot read file'}: ${file}`); }
}
function render(run, doctor) {
  const lines = [`${run.ok ? 'PASS' : 'FAIL'}  ${run.era}  ${run.version ?? ''}`];
  const { trace, diagnostic } = run;
  if (doctor) lines.push(...doctorLines(run));
  if (trace.fallback) lines.push(`  Auto fallback: ${trace.fallback}. ${trace.protocol ? 'Legacy initialization succeeded.' : 'Tried legacy initialization instead.'}`);
  if (diagnostic) {
    lines.push(`  × [${diagnostic.code}] ${diagnostic.stage}: ${diagnostic.problem}`,
      `    Evidence: ${diagnostic.evidence}`, `    Next: ${diagnostic.action}`);
    if (trace.stderrBytes) lines.push(`    Server wrote ${trace.stderrBytes} bytes to stderr (contents hidden).`);
    if (trace.exitCode) lines.push(`    Server exit code: ${trace.exitCode}`);
    return lines.map(clean).join('\n');
  }
  if (run.comparison === 'protocol') lines.push(`  Protocol comparison: ${run.baselineVersion} → ${run.version} (not a release diff)`);
  const failed = run.cases.filter(c => c.reason);
  const count = (items, noun) => `${items.length} ${noun}${items.length === 1 ? '' : 's'}`;
  const coverage = run.cases.length ? `${failed.length}/${run.cases.length} cases failed` : 'no consumer examples checked';
  lines.push(`  ${count(run.tools, 'tool')} · ${coverage} · ${count(run.errors, 'error')} · ${count(run.warnings, 'warning')}`);
  if (run.tools.length && run.tools.length <= 8) lines.push(`  Tools: ${run.tools.join(', ')}`);
  if (run.inventory) lines.push(`  ${run.inventory.prompts.length} prompts · ${run.inventory.resources.length} resources · ${run.inventory.resourceTemplates.length} templates`);
  if (run.cases.length) {
    lines.push(`  Passing example coverage: ${run.coverage.covered}/${run.coverage.total} tools`);
    const outputs = run.cases.filter(c => c.outputChecked).length;
    if (outputs) lines.push(`  Structured response examples checked: ${outputs}`);
    const missing = run.coverage.missing;
    if (missing.length) lines.push(`  Uncovered: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ` (+${missing.length - 6} more)` : ''}`);
  }
  for (const item of failed) {
    lines.push(`  × ${item.id} (${item.name}) ${item.status}`);
    for (const issue of item.issues.slice(0, 5)) lines.push(`    ${issue.path || '(root)'} [${issue.keyword}] ${issue.problem}`);
    if (item.issues.length > 5) lines.push(`    ${item.issues.length - 5} more constraints; see --json.`);
  }
  for (const change of run.changes ?? []) lines.push(`  + ${change}`);
  for (const item of run.cases ?? []) if (!item.reason) lines.push(`  ✓ ${item.id} (${item.name}) ${item.status}`);
  const details = new Map((run.diffs ?? []).map(d => [`Changed ${d.schema}: ${d.name}`, d]));
  // Case failures are listed first in errors for API compatibility and rendered in detail above.
  for (const [symbol, list] of [['×', run.errors.slice(failed.length)], ['!', run.warnings]]) {
    for (const message of list) {
      const diff = details.get(message);
      lines.push(`  ${symbol} ${message}`);
      if (!diff) continue;
      if (!diff.fields.length) lines.push('    Annotation or ordering differences only');
      for (const field of diff.fields) lines.push(`    ${field.path}: ${field.change}`);
      for (const hint of diff.hints) {
        lines.push(`    Possible rename: ${hint.from} → ${hint.to}`);
        if (hint.passes.length) lines.push(`    Valid after local rename: ${hint.passes.join(', ')} (verify meaning)`);
      }
    }
  }
  return lines.map(clean).join('\n');
}
const clean = text => text.replace(/[\x00-\x1f\x7f-\x9f]/g, '?');

async function main(args) {
  if (args[0] === 'config') {
    const files = args.slice(1).filter(arg => arg !== '--json');
    const usage = 'Usage: mcp-fit config <file.json> [--json]';
    if (files[0] === '--help' || files[0] === '-h') return console.log(usage);
    if (files.length !== 1 || files[0].startsWith('-')) throw new Error(usage);
    const result = await inspectConfig(files[0]);
    console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : configText(result));
    process.exitCode = result.ok ? 0 : 1;
    return;
  }
  if (args.length === 1 && args[0] === 'start') return guide(main);
  if (args.length === 1 && args[0] === 'learn') return tutorial();
  const beginner = args[0] === 'check';
  if (beginner) args = args.slice(1);
  if (args[0] === '--json' && args[1] === 'doctor') args = ['doctor', '--json', ...args.slice(2)];
  const doctor = args[0] === 'doctor';
  if (doctor) args = args.slice(1);
  const split = args.indexOf('--');
  const cmd = split < 0 ? [] : args.slice(split + 1);
  const str = { type: 'string' }, flag = { type: 'boolean' };
  const { values: opts } = parseArgs({ args: split < 0 ? args : args.slice(0, split), options: {
    era: str, timeout: str, from: str, baseline: str, cases: str, save: str, html: str,
    url: str, 'token-env': str, policy: str, all: flag, markdown: str, 'github-summary': flag, version: flag,
    json: flag, strict: flag, help: { ...flag, short: 'h' }
  } });
  if (opts.help || !args.length) return console.log(help);
  if (opts.version) return console.log(pkg.version);
  for (const [key, value] of Object.entries(opts)) if (value === '') throw new Error(`Missing value for --${key}`);
  const era = opts.era ?? (doctor && !opts.from ? 'both' : 'auto'), timeout = Number(opts.timeout ?? 5000);
  if (!['auto', 'legacy', 'modern', 'both'].includes(era)) throw new Error('Invalid --era');
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300000) throw new Error('Timeout must be 1–300000 ms');
  if ([opts.from, opts.url, cmd.length].filter(Boolean).length !== 1) throw new Error('Specify exactly one of --from FILE, --url URL or -- <command>');
  const tokenName = opts['token-env'];
  if (tokenName && (!opts.url || !/^[A-Za-z_][A-Za-z_0-9]*$/.test(tokenName) || !process.env[tokenName])) throw new Error('--token-env needs an HTTP URL and a non-empty environment variable');
  const summaryPath = opts['github-summary'] && process.env.GITHUB_STEP_SUMMARY;
  if (opts['github-summary'] && !summaryPath) throw new Error('--github-summary needs GITHUB_STEP_SUMMARY');
  if (opts.from && (opts.era || opts.save || opts.timeout)) throw new Error('Offline mode does not use --era, --timeout or --save');
  if (era === 'both' && opts.save) throw new Error('Select a single era to save');
  if (opts.strict && !opts.baseline && era !== 'both') throw new Error('--strict needs --baseline or --era both');
  const cases = opts.cases ? checkCases(await load(opts.cases)) : [];
  const policy = opts.policy && parsePolicy(await load(opts.policy));
  const prior = opts.baseline ? await load(opts.baseline) : undefined;
  const baseline = opts.baseline ? contract(prior) : undefined;
  if (baseline && opts.all) {
    baseline.inventory = extras(prior);
    if (!baseline.inventory) throw new Error('Recapture the baseline with --all to compare prompts and resources');
  }
  const profiles = opts.from ? ['offline'] : era === 'both' ? ['legacy', 'modern'] : [era];
  const runs = [];
  const catalogs = new Map();
  let first;
  for (const profile of profiles) {
    const trace = { stage: 'snapshot' };
    const started = performance.now();
    try {
      const snapshot = opts.from ? await load(opts.from) : await probe(cmd, profile, timeout, trace, {
        url: opts.url, token: tokenName && process.env[tokenName], all: opts.all
      });
      trace.stage = 'schema validation';
      trace.timings ??= {};
      const validation = performance.now();
      const current = contract(snapshot);
      trace.timings.validation = Math.round(performance.now() - validation);
      trace.stage = 'comparison';
      const previous = baseline ?? first, matrix = Boolean(first && !baseline);
      const result = compare(current, previous, cases, opts.strict, matrix);
      if (opts.all) {
        current.inventory = extras(snapshot);
        if (!current.inventory) throw fault('INVENTORY', 'This snapshot lacks extended inventory. Capture it with --all.');
        const delta = compareExtras(current.inventory, previous?.inventory, matrix, opts.strict);
        for (const key of ['errors', 'warnings', 'changes']) result[key].push(...delta[key]);
        if (trace.templatesUnsupported) result.warnings.push('Server does not implement resources/templates/list. No templates verified.');
        // Report names and prompt argument contracts, not resource URIs or descriptions.
        result.inventory = {
          prompts: current.inventory.prompts.map(({name, arguments: args}) => ({ name, arguments: args.map(({name, required}) => ({name, required})) })),
          resources: current.inventory.resources.map(({name, mimeType}) => ({ name, mimeType })),
          resourceTemplates: current.inventory.resourceTemplates.map(({name, mimeType}) => ({ name, mimeType }))
        };
      }
      result.coverage = coverage(result);
      if (doctor || beginner || policy) result.doctor = inspectCatalog(snapshot, trace);
      if (policy) {
        result.policyFailures = evaluate(policy, result, trace);
        result.errors.push(...result.policyFailures);
      }
      if (profile === 'legacy') first = current;
      if (opts.save && !result.errors.length) {
        snapshot.tools.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        await writeFile(opts.save, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
      }
      trace.stage = 'complete';
      runs.push({ era: profile, version: current.version, ok: !result.errors.length, trace, ...result });
      if (opts.html) catalogs.set(profile, snapshot.tools);
    } catch (error) {
      if (error.syscall) throw error;
      if (error.kind === 'START') trace.stage = 'startup';
      runs.push({ era: profile, version: trace.protocol, ok: false, trace, diagnostic: diagnose(error, trace), errors: [error.message] });
    } finally {
      trace.elapsedMs = Math.round(performance.now() - started);
    }
  }
  const ok = runs.every(run => run.ok);
  if (opts.markdown || summaryPath) {
    const { markdown } = await import('./markdown.js');
    const text = markdown(runs);
    if (opts.markdown) await writeFile(opts.markdown, text, { flag: 'wx' });
    if (summaryPath) await appendFile(summaryPath, text);
  }
  if (opts.html) {
    const { report } = await import('./report.js');
    await writeFile(opts.html, report(runs, catalogs), { flag: 'wx' });
    if (!opts.json) console.log(`Report: ${clean(opts.html)}`);
  }
  const title = doctor ? `MCP FIT DOCTOR · ${runs.filter(r => r.ok).length}/${runs.length} profiles passed\n\n` : '';
  const describe = r => beginner ? (runs.length > 1 ? `${r.era}: ` : '') + explainRun(r) : render(r, doctor || policy);
  console.log(opts.json ? JSON.stringify({ ok, runs }, null, 2) : title + runs.map(describe).join('\n\n'));
  process.exitCode = ok ? 0 : 1;
}

const argv = process.argv.slice(2);
main(argv).catch(error => {
  const diagnostic = error.kind ? diagnose(error, { stage: 'setup' }) : undefined;
  if (argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length).includes('--json')) {
    console.log(JSON.stringify({ ok: false, error: error.message, diagnostic }));
  } else console.error(`mcp-fit: ${clean(error.message)}${diagnostic ? `\nNext: ${diagnostic.action}` : ''}`);
  process.exitCode = 2;
});

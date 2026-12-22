import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { contract, compare, checkCases } from './contracts.js';
import { probe } from './probe.js';

const example = name => fileURLToPath(new URL(`../examples/${name}`, import.meta.url));
const plain = text => text.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '?');

export async function tutorial(ask) {
  console.log('1. Check two requests\nThe weather tool accepts a city. The temperature unit is optional.');
  const command = [process.execPath, example('server.js')];
  const cases = checkCases(JSON.parse(await readFile(example('cases.json'), 'utf8')));
  const original = contract(await probe(command, 'auto', 5000));
  const first = compare(original, null, cases);
  if (first.errors.length) throw new Error('The original weather example did not pass. Check the installed examples.');
  for (const c of cases) console.log(`  Accepted: ${JSON.stringify(c.arguments)}`);
  console.log('\n2. Check the update\nThe new version requires units. We can test the same requests without calling the weather service.');
  const updated = contract(await probe([...command, '--breaking'], 'auto', 5000));
  const broken = compare(updated, original, cases);
  const failed = broken.cases.find(c => c.status === 'newly rejected');
  if (!failed || failed.issues[0]?.path !== '/units') throw new Error('The example no longer demonstrates a missing unit.');
  console.log(`  ${failed.id} failed: /units means the request needs a field called "units".`);
  console.log('  The other request already includes it. C means Celsius and F means Fahrenheit.');
  const copy = structuredClone(cases);
  const request = copy.find(c => c.id === failed.id);
  console.log('\n3. Fix a copy and check again');
  let unit = 'C';
  if (ask) {
    do {
      const choice = await ask('Choose C or F, or press Enter for C: ');
      if (choice === null) return;
      unit = choice.trim().toUpperCase() || 'C';
    } while (!['C', 'F'].includes(unit));
  }
  request.arguments.units = unit;
  const fixed = compare(updated, null, copy);
  if (fixed.errors.length) throw new Error('The corrected example did not pass.');
  console.log(`  Accepted: ${JSON.stringify(request.arguments)}\nBoth requests now match the new rules. No files were changed.`);
}

const guidance = {
  START: 'Your computer could not start the server. Check the program name and its location.',
  EXIT: 'The server stopped before it could finish. Start it on its own to see its error message.',
  AUTH: 'The server refused access. Check whether this address requires a sign-in or an access token.',
  DISCOVERY: 'The server did not accept the newer way of connecting. It may still work with older clients.',
  INIT: 'The server could not finish the older connection setup.',
  CURSOR: 'MCP Fit could not get to the next page of results. The list may be incomplete.',
  STDOUT: 'The app received text it could not read as a server message. A startup banner or debug log can cause this.',
  SCHEMA: 'At least one tool has rules MCP Fit cannot interpret. This does not mean every tool is broken.'
};

export function explainRun(r) {
  const lines = [];
  const d = r.diagnostic;
  if (d) {
    lines.push('Check incomplete', guidance[d.code] ?? d.problem, `Try this: ${d.action}`, `Details: ${d.code} · ${d.evidence}`);
  } else {
    const offline = r.era === 'offline';
    lines.push(r.ok ? 'Check passed' : 'Check failed');
    lines.push(offline ? 'MCP Fit checked the saved definitions. No server connection was tested.' : 'MCP Fit connected to the server.');
    if (r.trace.fallback) lines.push('The first connection method failed, but the older one worked.');
    if (r.tools.length) lines.push(`${r.tools.length} tool ${r.tools.length === 1 ? 'definition is' : 'definitions are'} readable: ${r.tools.slice(0, 5).join(', ')}${r.tools.length > 5 ? ' and more' : ''}.`);
    const failed = r.cases.filter(c => c.reason);
    if (r.cases.length) lines.push(`${r.cases.length - failed.length} of ${r.cases.length} examples match the rules.`);
    else lines.push('No example requests were checked. Use --cases to try your own inputs.');
    for (const c of failed) {
      lines.push('', `${c.name}: example "${c.id}" ${c.status}.`);
      for (const issue of c.issues.slice(0, 3)) lines.push(`  ${issue.path || 'Request'}: ${issue.problem}`);
      for (const diff of r.diffs) for (const hint of diff.hints) {
        if (hint.passes.includes(c.id)) lines.push(`  A copy passed after renaming ${hint.from} to ${hint.to}. Check that they mean the same thing.`);
      }
    }
    for (const error of r.errors.slice(failed.length)) lines.push(`Needs attention: ${error}`);
    for (const warning of r.warnings.slice(0, 3)) lines.push(`Check: ${warning}`);
    for (const finding of r.doctor?.findings.slice(0, 3) ?? []) lines.push(`Suggestion for ${finding.locations.slice(0, 2).join(', ')}: ${finding.advice}`);
    if (r.warnings.length > 3 || r.doctor?.findings.length > 3 || failed.some(c => c.issues.length > 3)) lines.push('More details available. Run again with --html report.html.');
    lines.push('', 'MCP Fit checked the published rules without calling any tools.');
  }
  return lines.map(plain).join('\n');
}

export async function guide(run) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity });
  const answers = terminal[Symbol.asyncIterator]();
  const ask = async label => {
    process.stdout.write(label);
    const answer = await answers.next();
    return answer.done ? null : answer.value.trim();
  };
  try {
    console.log('MCP Fit\n1. Learn with the weather example\n2. Check a server URL\n3. Check a saved snapshot (JSON)\n4. Start a local JavaScript server\n5. Check a client config without starting servers\nQ. Quit');
    let args;
    while (!args) {
      const choice = await ask('Choose 1–5 or press Enter for the example: ');
      if (choice === null || choice.toLowerCase() === 'q') return;
      if (choice === '' || choice === '1') return await tutorial(ask);
      if (!['2','3','4','5'].includes(choice)) continue;
      const remote = choice === '2', local = choice === '4';
      const value = await ask(remote ? 'Trusted MCP URL (no passwords or tokens): ' : 'File path (not a command): ');
      if (value === null) return;
      const path = value.replace(/^"(.*)"$/, '$1');
      if (!path) continue;
      if (remote && !/^https?:\/\//i.test(path)) { console.log('Use the full address starting with https:// or http://.'); continue; }
      if (local) {
        if (!/\.[cm]?js$/i.test(path)) { console.log('Choose a .js, .cjs or .mjs server file.'); continue; }
        const answer = await ask('This runs the file with your permissions. Type yes only if you trust it: ');
        if (answer?.toLowerCase() !== 'yes') return;
      }
      args = choice === '5' ? ['config', path] : local ? ['check', '--', process.execPath, '--', path] : ['check', remote ? '--url' : '--from', path];
    }
    do {
      try { await run(args); }
      catch (error) { console.log(plain(error.message)); process.exitCode = 2; }
      if (!process.exitCode) break;
    } while ((await ask('After fixing the problem, type r to retry or press Enter to exit: '))?.toLowerCase() === 'r');
  } finally { terminal.close(); }
}

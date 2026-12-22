import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
function run(t, status, ...args) {
  const result = spawnSync(process.execPath, [cli, '--json', ...args], {
    cwd: t, timeout: 45000, encoding: 'utf8'
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stdout + result.stderr);
  return JSON.parse(result.stdout).runs;
}
function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fit-live-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}
const server = entry => ['--', process.execPath, fileURLToPath(new URL(`node_modules/${entry}`, import.meta.url))];

test('real Playwright releases: old example fails, proposed migration validates', t => {
  const dir = sandbox(t);
  for (const release of ['before', 'after']) {
    run(dir, 0, '--timeout', '15000', '--save', `${release}.json`, ...server(`pw-${release}/cli.js`), '--isolated', '--headless');
  }
  const form = key => ({ id: key, name: 'browser_fill_form', arguments: {
    fields: [{ name: 'City', type: 'textbox', [key]: 'e1', value: 'Tokyo' }]
  } });
  writeFileSync(join(dir, 'cases.json'), JSON.stringify([form('ref'), form('target')]));
  const [report] = run(dir, 1, '--from', 'after.json', '--baseline', 'before.json', '--cases', 'cases.json');
  assert.deepEqual(report.cases.map(c => c.status), ['newly rejected', 'newly accepted']);
  const diff = report.diffs.find(d => d.name === 'browser_fill_form');
  assert.deepEqual(diff.hints, [{ from: 'fields[].ref', to: 'fields[].target', passes: ['ref'] }]);
  assert.doesNotMatch(JSON.stringify(report), /Tokyo/);
});
test('Everything: era-specific tools do not imply removal', t => {
  const runs = run(sandbox(t), 0, 'doctor', '--all', '--timeout', '15000', ...server('@modelcontextprotocol/server-everything/dist/index.js'));
  assert.deepEqual(runs.map(r => r.inventory.resourceTemplates.length), [4, 5]);
  assert.ok(runs.every(r => r.doctor.descriptionsKnown && r.doctor.bytes > 0));
  assert.ok(runs.every(r => !r.doctor.findings.some(f => f.code === 'TOOL_DESCRIPTION')));
  assert.equal(runs[1].comparison, 'protocol');
  assert.ok(runs[1].warnings.some(w => w.includes('toggle-simulated-logging')));
  assert.ok(runs[1].changes.some(c => c.includes('get-roots-list')));
});
test('Everything: real HTTP sessions and stateless discovery expose complete inventories', async t => {
  const child = fork(new URL('./http-server.js', import.meta.url), { silent: true });
  child.stdout.resume(); child.stderr.resume();
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode) return;
    const done = once(child, 'exit');
    if (child.connected) child.disconnect();
    const timer = setTimeout(() => child.kill(), 1500);
    try { await done; } finally { clearTimeout(timer); }
  });
  const [port] = await once(child, 'message', { signal: AbortSignal.timeout(12000) });
  const runs = run(sandbox(t), 0, 'doctor', '--url', `http://127.0.0.1:${port}/mcp`, '--all', '--timeout', '10000');
  assert.ok(runs[0].trace.sessionDeleted);
  assert.deepEqual(runs.map(r => r.tools.length), [16, 23]);
  for (const r of runs) {
    assert.equal(r.inventory.prompts.length, 4);
    assert.equal(r.inventory.resources.length, 8);
  }
});
test('Filesystem: inventory parity with an empty allowed directory', t => {
  const dir = sandbox(t);
  const runs = run(dir, 0, '--era', 'both', '--strict', '--timeout', '15000', ...server('@modelcontextprotocol/server-filesystem/dist/index.js'), dir);
  assert.ok(runs[0].tools.includes('edit_file'));
  assert.deepEqual(runs[0].tools, runs[1].tools);
});

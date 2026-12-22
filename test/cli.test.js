import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contract, compare, checkCases } from '../src/contracts.js';

function run(status, ...args) {
  const result = spawnSync(process.execPath, ['src/cli.js', '--json', ...args], { encoding: 'utf8', timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stdout + result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}
const demo = ['--', process.execPath, 'examples/server.js'];
const cases = ['--cases', 'examples/cases.json'];
const fixture = ['--', process.execPath, 'test/fixture.js'];

test('independent legacy and modern launches, saved cases stay local', () => {
  const { runs } = run(0, '--era', 'both', ...cases, ...demo);
  assert.deepEqual(runs.map(r => r.version), ['2025-11-25', '2026-07-28']);
  assert.equal(runs[1].cases[0].status, 'accepted both');
  assert.doesNotMatch(JSON.stringify(runs), /Makassar/);
});
test('save, offline replay, detect a newly required field, refuse overwrite', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp fit '));
  t.after(() => rmSync(dir, { recursive: true }));
  const old = join(dir, 'old.json'), next = join(dir, 'new.json');
  run(0, '--save', old, ...demo);
  run(2, '--save', old, ...demo);
  run(0, '--save', next, ...demo, '--breaking');
  const args = ['--baseline', old, '--from', next];
  assert.match(run(0, ...args).runs[0].warnings[0], /inputSchema/);
  run(1, '--strict', ...args);
  const report = run(1, ...args, ...cases).runs[0];
  assert.deepEqual(report.cases.map(c => c.status), ['newly rejected', 'accepted both']);
  assert.match(report.errors[0], /units/);
});
test('auto fallback, notification, stderr, empty page and empty cursor', () => {
  const report = run(0, ...fixture, 'ok').runs[0];
  assert.deepEqual(report.tools, ['read']);
  assert.match(report.trace.fallback, /method not found/);
  assert.equal(report.trace.page, 2);
  assert.ok(report.trace.stderrBytes > 0);
  assert.doesNotMatch(JSON.stringify(report), /private diagnostic/);
  const empty = run(0, ...fixture, 'none').runs[0];
  assert.deepEqual(empty.tools, []);
  assert.match(empty.warnings[0], /did not advertise tools/);
});
for (const [mode, pattern] of [['loop', /cursor/], ['version', /-32022/], ['junk', /Non-JSON/], ['wrong', /response ID/], ['silent', /timed out/]]) {
  test(`rejects ${mode}`, () => {
    const options = mode === 'silent' ? ['--timeout', '200'] : [];
    const report = run(1, ...options, ...fixture, mode).runs[0];
    assert.match(report.errors[0], pattern);
    const codes = { loop: 'CURSOR', version: 'VERSION', junk: 'STDOUT', wrong: 'ID', silent: 'TIMEOUT' };
    assert.equal(report.diagnostic.code, codes[mode]);
    assert.ok(report.diagnostic.action);
    assert.equal(report.diagnostic.evidence, report.errors[0]);
    assert.ok(report.trace.elapsedMs >= 0);
  });
}
test('bad options, launch failures and partial matrix are distinct', () => {
  run(2, '--era', 'typo', ...demo);
  assert.equal(run(1, '--', 'mcp-fit-no-such-executable-42').runs[0].diagnostic.code, 'START');
  assert.deepEqual(run(1, '--era', 'both', ...fixture, 'ok').runs.map(r => r.ok), [true, false]);
});
test('reports every invalid argument, escaping paths without exposing values', () => {
  const schema = contract({ tools: [{ name: 'lookup', inputSchema: {
    type: 'object', additionalProperties: false, required: ['a/b'],
    properties: { count: { type: 'integer' }, city: { type: 'string', minLength: 3 } }
  } }] });
  const report = compare(schema, null, [{ id: 'invalid', name: 'lookup', arguments: {
    count: 'private-value', city: 'x', extra: true
  } }]);
  const issues = report.cases[0].issues;
  assert.equal(issues.length, 4);
  assert.ok(issues.some(i => i.path === '/a~1b' && i.keyword === 'required'));
  assert.ok(issues.some(i => i.path === '/extra' && i.keyword === 'additionalProperties'));
  assert.match(issues.find(i => i.path === '/count').problem, /Expected integer; received string/);
  assert.doesNotMatch(JSON.stringify(report), /private-value/);
});
test('terminal identifies the failed method and suggests the matching protocol', () => {
  const result = spawnSync(process.execPath, ['src/cli.js', '--era', 'modern', ...fixture, 'ok'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[DISCOVERY\] server\/discover/);
  assert.match(result.stdout, /method not found/);
  assert.match(result.stdout, /Next: Try --era legacy/);
});
test('bad schemas, ambiguous tools and incomplete snapshots cannot pass', () => {
  const tool = { name: 'a', inputSchema: { type: 'object' } };
  assert.throws(() => contract({ tools: [], nextCursor: '' }));
  assert.throws(() => contract({ tools: [tool, tool] }));
  for (const bad of [{ type: 'number' }, { type: 'object', $schema: 'other' }, { type: 'object', required: 1 }]) {
    assert.throws(() => contract({ tools: [{ name: 'a', inputSchema: bad }] }));
  }
  assert.throws(() => checkCases([]));
  const a = contract({ tools: [tool] }), empty = contract({ tools: [] });
  const examples = [{ id: 'ex', name: 'a', arguments: {} }];
  assert.equal(compare(a, empty, examples).cases[0].status, 'newly accepted');
  assert.equal(compare(empty, empty, examples).cases[0].status, 'rejected both');
  assert.match(compare(empty, a, []).errors[0], /Removed/);
});

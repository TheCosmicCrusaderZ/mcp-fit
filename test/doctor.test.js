import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { inspectCatalog } from '../src/doctor.js';

function run(...args) {
  const p = spawnSync(process.execPath, ['src/cli.js', 'doctor', '--json', ...args], { encoding: 'utf8', timeout: 20000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return JSON.parse(p.stdout).runs;
}
const demo = ['--', process.execPath, 'examples/server.js'];
test('Doctor defaults to two independent profiles and measures all stages', () => {
  const runs = run(...demo);
  assert.deepEqual(runs.map(r => r.era), ['legacy', 'modern']);
  for (const r of runs) {
    for (const stage of ['spawn', 'handshake', 'listing', 'shutdown', 'validation']) assert.ok(r.trace.timings[stage] >= 0);
    assert.ok(r.doctor.findings.some(f => f.code === 'TOOL_DESCRIPTION'));
    assert.ok(r.ok);
  }
});
test('Doctor snapshots replay offline without inventing live timings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'capture.json');
  const [live] = run('--era', 'auto', '--save', file, ...demo);
  const [offline] = run('--from', file);
  assert.deepEqual(offline.doctor, live.doctor);
  assert.deepEqual(Object.keys(offline.trace.timings), ['validation']);
});
test('old snapshots do not report dropped tool descriptions as missing', () => {
  const result = inspectCatalog({ capabilities: ['tools'], tools: [{ name: 'a', inputSchema: { type: 'object' } }] });
  assert.equal(result.descriptionsKnown, false);
  assert.deepEqual(result.findings, []);
});
test('quality warnings identify nested fields, redundant descriptions and large schemas without leaking text', () => {
  const description = 'Internal catalog note';
  const inputSchema = { type: 'object', properties: { jobs: { type: 'array', description: 'jobs', items: {
    type: 'object', properties: { 'a/b': { type: 'string' } }
  } } } };
  const result = inspectCatalog({ tools: [
    { name: 'list', description, inputSchema },
    { name: 'find', description, inputSchema: { type: 'object', description: 'x'.repeat(34000) } }
  ] }, { timings: { listing: 1001 } });
  const codes = Object.fromEntries(result.findings.map(f => [f.code, f.locations]));
  assert.deepEqual(codes.PARAM_DESCRIPTION, ['list/jobs/*/a~1b']);
  assert.deepEqual(codes.PLACEHOLDER, ['list/jobs']);
  assert.deepEqual(codes.DUPLICATE, ['list / find']);
  assert.ok(codes.LARGE_SCHEMA && codes.LARGE_CATALOG && codes.SLOW_LIST);
  assert.equal(result.largest[0].name, 'find');
  assert.doesNotMatch(JSON.stringify(result), /Internal catalog note/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

function run(args, input = '', status = 0, cwd = process.cwd()) {
  const result = spawnSync(process.execPath, [resolve('src/cli.js'), ...args], { cwd, input, encoding: 'utf8', timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stdout + result.stderr);
  return result.stdout;
}

test('tutorial works outside the checkout, accepts a choice and leaves no files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fit guide '));
  t.after(() => rmSync(dir, {recursive:true}));
  const result = run(['start'], '\nwrong\nf\n', 0, dir);
  assert.match(result, /city-only failed/);
  assert.match(result, /"units":"F"/);
  assert.match(run(['learn'], '', 0, dir), /Both requests now match/);
  assert.deepEqual(readdirSync(dir), []);
});
test('local server launch requires an explicit yes', () => {
  assert.doesNotMatch(run(['start'], '4\nexamples/server.js\nno\n'), /Check passed|Check failed/);
  assert.match(run(['start'], '4\nexamples/server.js\nyes\n'), /connected to the server/);
});
test('guide retries failed checks and handles quoted snapshot paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fit guide '));
  t.after(() => rmSync(dir, {recursive:true}));
  const file = join(dir, 'example snapshot.json');
  const missing = run(['start'], `3\n"${file}"\nr\n\n`, 1);
  assert.equal(missing.match(/Cannot read file/g).length, 2);
  writeFileSync(file, '{"tools":[]}');
  assert.match(run(['start'], `3\n"${file}"\n`), /No server connection was tested/);
});
test('plain-language output explains a rejected request without printing input values', () => {
  const text = run(['check','--cases','examples/cases.json','--',process.execPath,'examples/server.js','--breaking'], '', 1);
  assert.match(text, /1 of 2 examples match/);
  assert.match(text, /\/units: Missing required field/);
  assert.doesNotMatch(text, /Makassar|Tokyo|\?weather/);
});

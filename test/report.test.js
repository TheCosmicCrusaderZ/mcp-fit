import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fit report '));
  t.after(() => rmSync(dir, { recursive: true }));
  const output = join(dir, 'report.html');
  function run(status, ...args) {
    const p = spawnSync(process.execPath, ['src/cli.js', 'doctor', '--json', '--html', output, ...args], { encoding: 'utf8', timeout: 15000 });
    assert.equal(p.status, status, p.stderr + p.stdout);
    return { json: JSON.parse(p.stdout), html: readFileSync(output, 'utf8') };
  }
  return { dir, run };
}
test('offline report escapes markup, omits consumer values and never overwrites', t => {
  const {dir, run} = setup(t);
  const inventory = join(dir, 'tools.json'), cases = join(dir, 'cases.json');
  const tag = '</pre><script>alert(1)</script>';
  writeFileSync(inventory, JSON.stringify({ tools: [{ name: 'sample', description: tag, inputSchema: { type: 'object', title: tag } }] }));
  writeFileSync(cases, JSON.stringify([{ id: 'normal', name: 'sample', arguments: { x: 'excluded-value' } }]));
  const args = ['--from', inventory, '--cases', cases];
  const {json, html} = run(0, ...args);
  assert.ok(json.ok);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>alert|excluded-value/);
  assert.equal(html.match(/<script /g).length, 1);
  assert.match(html, /default-src 'none'/);
  assert.equal(run(2, ...args).html, html);
});
test('a failed profile produces a report and preserves failure status', t => {
  const {run} = setup(t);
  const {html, json} = run(1, '--', process.execPath, 'test/fixture.js', 'ok');
  assert.equal(json.ok, false);
  assert.match(html, /Partial compatibility/);
  assert.match(html, /Try --era legacy/);
  assert.match(html, /<meter/);
  assert.doesNotMatch(html, /private diagnostic/);
});

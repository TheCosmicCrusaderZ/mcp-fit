import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectConfig, configText } from '../src/config.js';

function fixture(t, config) {
  const dir = mkdtempSync(join(tmpdir(), 'fit config '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'client settings.json');
  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config));
  return { dir, file };
}

test('config check neither launches a local script nor prints credentials', async t => {
  const { dir, file } = fixture(t, { mcpServers: {
    local: { command: process.execPath, args: ['probe.cjs', 'private-arg'], env: {API_KEY:'private-key'} },
    remote: { url: 'https://example.org/mcp?token=private-url', headers: { Authorization:'private-header' } }
  } });
  const flag = join(dir, 'executed');
  writeFileSync(join(dir,'probe.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(flag)},'ran')`);
  const report = await inspectConfig(file);
  assert.equal(report.ok, true);
  assert.equal(report.servers[0].issues[0].severity, 'warning');
  assert.doesNotMatch(JSON.stringify(report) + configText(report), /private-/);
  assert.equal(existsSync(flag), false);
});

test('servers layout reports missing working directories, launchers, scripts and malformed arguments', async t => {
  const { file } = fixture(t, { servers: {
    folder: { command:'node', cwd:'missing-dir' }, binary: { command:'no-such-command-fit' },
    script: { command:process.execPath, args:['missing.py'] }, wrong: {command:process.execPath,args:'private-arg'},
    mixed: {url:'https://example.org',command:'node'}, placeholder: {command:'${workspaceFolder}/bin/run'},
    off: {disabled:true}, unsecured: {serverUrl:'http://example.org/mcp'}
  } });
  const report = await inspectConfig(file, '');
  assert.equal(report.ok, false);
  assert.deepEqual(report.servers.map(s => s.issues[0]?.field), ['cwd','command','args[0]','args','url','command',undefined,'serverUrl']);
  assert.equal(report.servers[5].issues[0].severity, 'warning');
  assert.equal(report.servers[6].skipped, true);
  assert.equal(report.servers[7].issues[0].severity, 'warning');
});

test('broken JSON and mixed config formats give a setup error without leaking raw text', async t => {
  for (const raw of ['{"key": private-value}', {}, {mcpServers:{},servers:{}}, {servers:{}}]) {
    const { file } = fixture(t, raw);
    await assert.rejects(inspectConfig(file), e => !e.message.includes('private-value'));
  }
});

test('CLI and guided menu support config paths with spaces, error status and JSON', t => {
  const {file} = fixture(t, {servers:{broken:{command:'node server.js'}}});
  const run = (args, input = '') => spawnSync(process.execPath, ['src/cli.js', ...args], {encoding:'utf8',input,timeout:10000});
  const failure = run(['config',file,'--json']);
  assert.equal(failure.status, 1);
  assert.match(JSON.parse(failure.stdout).servers[0].issues[0].message, /full command line/);
  assert.equal(run(['config','examples/mcp.json']).status, 0);
  assert.equal(run(['config',file,'--','unexpected']).status, 2);
  assert.match(run(['start'], `5\n"${file}"\n\n`).stdout, /FIX  "broken"/);
});

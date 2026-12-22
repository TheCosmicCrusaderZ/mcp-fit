import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const modern = '2026-07-28';
const discovery = { resultType: 'complete', supportedVersions: [modern], capabilities: { tools: {}, prompts: {}, resources: {} } };
const tool = { name: 'hello', inputSchema: { type: 'object' } };

async function check(t, respond, status, ...args) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const message = data ? JSON.parse(data) : { method: req.method };
    calls.push({ ...message, headers: req.headers });
    res.setHeader('content-type', 'application/json');
    const reply = result => res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    respond(message, res, reply);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const result = await exec(process.execPath, ['src/cli.js', '--json', '--url', url, '--token-env', 'FIT_TEST_TOKEN', ...args], {
    env: { ...process.env, FIT_TEST_TOKEN: 'synthetic-marker' }, timeout: 10000
  }).catch(e => e);
  assert.equal(result.code ?? 0, status, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-marker|hidden-session|private-path/);
  return { calls, report: JSON.parse(result.stdout).runs[0] };
}

test('HTTP: modern JSON and streaming list, metadata only, no resource reads', async t => {
  const { calls, report } = await check(t, ({method, id}, res, reply) => {
    if (method === 'server/discover') return reply(discovery);
    if (method === 'tools/list') {
      res.setHeader('content-type', 'text/event-stream; charset=utf-8');
      res.write(': hello\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\n\n');
      const payload = JSON.stringify({ jsonrpc: '2.0', id, result: { tools: [tool], resultType: 'complete' } });
      res.write(`data: ${payload}\r\n\r\n`);
      return; // a correct client stops reading without waiting for stream EOF
    }
    if (method === 'prompts/list') return reply({ resultType: 'complete', prompts: [{ name: 'greeting' }] });
    if (method === 'resources/list') return reply({ resultType: 'complete', resources: [{ name: 'notes', uri: 'file:///private-path' }] });
    reply({ resultType: 'complete', resourceTemplates: [] });
  }, 0, '--all');
  assert.deepEqual(calls.map(c => c.method), ['server/discover','tools/list','prompts/list','resources/list','resources/templates/list']);
  for (const c of calls) {
    assert.equal(c.headers.authorization, 'Bearer synthetic-marker');
    assert.equal(c.headers['mcp-method'], c.method);
    assert.equal(c.headers['mcp-protocol-version'], modern);
    assert.equal(c.params._meta['io.modelcontextprotocol/protocolVersion'], modern);
  }
  assert.equal(report.inventory.resources[0].name, 'notes');
  assert.deepEqual(report.tools, ['hello']);
});
test('HTTP: fallback, legacy session lifecycle and cleanup', async t => {
  const {calls, report} = await check(t, ({method}, res, reply) => {
    if (method === 'server/discover') return res.writeHead(400).end('legacy');
    if (method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'hidden-session');
      return reply({ serverInfo: { name: 'mock', version: '1' }, protocolVersion: '2025-11-25', capabilities: { tools: {} } });
    }
    if (method === 'tools/list') return reply({ tools: [tool] });
    res.writeHead(method === 'DELETE' ? 204 : 202).end();
  }, 0);
  assert.deepEqual(calls.map(c => c.method), ['server/discover','initialize','notifications/initialized','tools/list','DELETE']);
  assert.ok(calls.slice(2).every(c => c.headers['mcp-session-id'] === 'hidden-session' && c.headers['mcp-protocol-version'] === '2025-11-25'));
  assert.equal(report.trace.sessionDeleted, true);
});
for (const [status, code] of [[401, 'AUTH'], [302, 'HTTP'], [500, 'HTTP'], [400, 'VERSION'], [0, 'HTTP_TIMEOUT']]) {
  test(`HTTP: ${status || 'timeout'} does not silently downgrade`, async t => {
    const { calls, report } = await check(t, (_, res) => {
      if (status) res.writeHead(status, { location: '/other' }).end('{"error":{"code":-32022,"message":"synthetic-marker"}}');
    }, 1, '--timeout', '700');
    assert.equal(calls.length, 1);
    assert.equal(report.diagnostic.code, code);
  });
}

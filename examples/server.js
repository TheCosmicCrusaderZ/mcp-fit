// Discovery fixture only. Pass --breaking to require units in the next release.
import { createInterface } from 'node:readline';

const version = '2026-07-28';
const serverInfo = { name: 'forecast-fixture', version: '1.0.0' };
const capabilities = { tools: {} };
const weather = {
  name: 'weather',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string' }, units: { enum: ['C', 'F'] } },
    required: process.argv.includes('--breaking') ? ['city', 'units'] : ['city']
  }
};
let initialized = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  const reply = fields => console.log(JSON.stringify({ jsonrpc: '2.0', id, ...fields }));
  const meta = params?._meta;
  const modern = meta?.['io.modelcontextprotocol/protocolVersion'] === version &&
    meta['io.modelcontextprotocol/clientInfo']?.name && meta['io.modelcontextprotocol/clientCapabilities'];
  if (method === 'initialize') reply({ result: { protocolVersion: '2025-11-25', serverInfo, capabilities } });
  else if (method === 'notifications/initialized' && id === undefined) initialized = true;
  else if (method === 'server/discover' && modern) reply({ result: {
    resultType: 'complete', supportedVersions: [version], capabilities,
    _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo }
  } });
  else if (method === 'tools/list' && (modern || initialized)) {
    reply({ result: { ...(modern ? { resultType: 'complete' } : {}), tools: [weather] } });
  } else reply({ error: { code: -32601, message: 'Unknown method' } });
}

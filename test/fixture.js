import { createInterface } from 'node:readline';
const mode = process.argv[2];
let ready = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  const send = fields => console.log(JSON.stringify({ jsonrpc: '2.0', id, ...fields }));
  if (mode === 'junk') { console.log('debug text'); break; }
  if (mode === 'silent') continue;
  if (mode === 'wrong') { send({ id: String(id), result: {} }); break; }
  if (method === 'server/discover') {
    send({ error: { code: mode === 'version' ? -32022 : -32601, message: 'not supported' } });
  } else if (method === 'initialize') {
    console.error('private diagnostic');
    send({ result: { protocolVersion: params.protocolVersion, serverInfo: { name: 'test', version: '1' },
      capabilities: mode === 'none' ? {} : { tools: {} } } });
  } else if (method === 'notifications/initialized') ready = true;
  else if (ready && method === 'tools/list' && mode !== 'none') {
    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'hey' } }));
    if (params.cursor === undefined || mode === 'loop') send({ result: { tools: [], nextCursor: '' } });
    else if (params.cursor === '') send({ result: { tools: [{ name: 'read', inputSchema: { type: 'object' } }] } });
  } else process.exit(3);
}

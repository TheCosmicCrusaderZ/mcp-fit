import { createApp } from './node_modules/@modelcontextprotocol/server-everything/dist/transports/streamableHttp.js';

// Keep the reference server's process.exit() shutdown isolated from node:test.
const { app, shutdown } = createApp();
const server = app.listen(0, '127.0.0.1', () => process.send(server.address().port));
process.once('disconnect', () => { server.close(); void shutdown(); });

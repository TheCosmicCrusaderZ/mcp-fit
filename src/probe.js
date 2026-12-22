import { connect, object } from './stdio.js';
import { fault } from './diagnostics.js';
import { connectHttp } from './http.js';
import { collectExtras } from './inventory.js';
import pkg from '../package.json' with { type: 'json' };

const modern = '2026-07-28';
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const clientInfo = { name: 'mcp-fit', version: pkg.version };
const meta = {
  'io.modelcontextprotocol/protocolVersion': modern,
  'io.modelcontextprotocol/clientInfo': clientInfo,
  'io.modelcontextprotocol/clientCapabilities': {}
};

async function discover(io, era, trace) {
  if (era !== 'legacy') {
    let result;
    try { result = await io.request('server/discover', { _meta: meta }); }
    catch (e) {
      const fallback = trace.transport === 'http' ? e.legacyFallback === true : (e.code === 'timeout' || Number.isInteger(e.code));
      if (era !== 'auto' || e.code === -32022 || !fallback) throw e;
      trace.fallback = e.message;
    }
    if (result) {
      if (result.resultType !== 'complete' || !Array.isArray(result.supportedVersions) || !result.supportedVersions.includes(modern)) {
        throw fault('DISCOVERY', `Invalid discovery result or missing ${modern} support`);
      }
      return { version: modern, capabilities: result.capabilities };
    }
  }
  io.legacy = true;
  const init = await io.request('initialize', { protocolVersion: legacy[0], capabilities: {}, clientInfo });
  if (!legacy.includes(init.protocolVersion)) throw fault('VERSION', 'Unsupported initialize protocolVersion');
  if (typeof init.serverInfo?.name !== 'string' || typeof init.serverInfo.version !== 'string' || !object(init.capabilities)) {
    throw fault('INIT', 'Invalid initialize serverInfo or capabilities');
  }
  await io.send({ method: 'notifications/initialized' });
  return { version: init.protocolVersion, capabilities: init.capabilities };
}

async function collect(io, era, trace) {
  const start = performance.now();
  let discovery;
  try { discovery = await discover(io, era, trace); }
  finally { trace.timings.handshake = Math.round(performance.now() - start); }
  const { version, capabilities } = discovery;
  if (!object(capabilities)) throw fault('DISCOVERY', 'Missing server capabilities');
  trace.protocol = version;
  const snapshot = { version, capture: 'tool-descriptions-v1', capabilities: Object.keys(capabilities).sort(), tools: [] };
  if (!('tools' in capabilities)) return snapshot;
  if (!object(capabilities.tools)) throw fault('LIST', 'Invalid tools capability');
  const listing = performance.now();
  try { return await listTools(io, snapshot, trace); }
  finally { trace.timings.listing = Math.round(performance.now() - listing); }
}

async function listTools(io, snapshot, trace) {
  const cursors = new Set();
  let cursor;
  for (let page = 1; page <= 100; page++) {
    trace.page = page;
    const params = io.legacy ? {} : { _meta: meta };
    if (cursor !== undefined) params.cursor = cursor;
    const result = await io.request('tools/list', params);
    if (!Array.isArray(result.tools) || (!io.legacy && result.resultType !== 'complete')) {
      throw fault('LIST', `Invalid tools/list page ${page}`);
    }
    for (const tool of result.tools) {
      if (!object(tool)) throw fault('LIST', `Malformed tool on page ${page}`);
      const { name, description, inputSchema, outputSchema } = tool;
      snapshot.tools.push({ name, ...(typeof description === 'string' ? { description } : {}), inputSchema, ...(outputSchema === undefined ? {} : { outputSchema }) });
    }
    cursor = result.nextCursor;
    if (cursor == null) return snapshot;
    if (typeof cursor !== 'string' || cursors.has(cursor)) throw fault('CURSOR', `Invalid or repeated pagination cursor on page ${page}`);
    cursors.add(cursor);
  }
  throw fault('LIMIT', 'Pagination exceeded 100 pages');
}

export async function probe(command, era, timeout, trace = {}, { url, token, all } = {}) {
  Object.assign(trace, { stage: 'startup', transport: url ? 'http' : 'stdio', stderrBytes: 0, page: 0, timings: {} });
  const io = url ? connectHttp(url, timeout, trace, token) : connect(command, timeout, trace);
  let snapshot;
  try {
    const captured = await collect(io, era, trace);
    if (all) {
      const start = performance.now();
      try { await collectExtras(io, meta, captured, trace); }
      finally { trace.timings.inventory = Math.round(performance.now() - start); }
    }
    snapshot = captured;
  }
  finally {
    // Preserve the original protocol error if cleanup also fails.
    if (snapshot) trace.stage = 'shutdown';
    const stop = performance.now();
    try { await io.close(); } catch (e) { if (snapshot) throw e; }
    finally { trace.timings.shutdown = Math.round(performance.now() - stop); }
  }
  return snapshot;
}

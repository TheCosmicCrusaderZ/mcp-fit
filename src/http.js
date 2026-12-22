import { fault } from './diagnostics.js';
import { object } from './stdio.js';

const modernErrors = new Map([
  [-32020, 'header mismatch'], [-32021, 'missing client capability'], [-32022, 'unsupported protocol version']
]);

function endpointFor(url, token) {
  let endpoint;
  try { endpoint = new URL(url); }
  catch { throw fault('HTTP', 'Invalid MCP endpoint URL'); }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash) {
    throw fault('HTTP', 'Expected an HTTP(S) endpoint without embedded credentials or a fragment');
  }
  const loopback = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(endpoint.hostname);
  if (token && endpoint.protocol !== 'https:' && !loopback) throw fault('AUTH', 'Bearer authentication requires HTTPS outside loopback');
  if (token && !/^[\x21-\x7e]+$/.test(token)) throw fault('AUTH', 'Invalid bearer token format');
  return endpoint;
}

// Incremental line splitting handles LF, CRLF and lone CR, including split CRLFs.
async function* events(chunks) {
  let skipLF = false, parts = [], data = [];
  for await (const chunk of chunks) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];
      if (skipLF) {
        skipLF = false;
        if (ch === '\n') { start = i + 1; continue; }
      }
      if (ch !== '\n' && ch !== '\r') continue;
      skipLF = ch === '\r';
      parts.push(chunk.slice(start, i));
      start = i + 1;
      const line = parts.join('');
      parts = [];
      if (line === '') {
        const payload = data.join('\n');
        data = [];
        // Empty events prime legacy streams. Comments and retry/id fields carry no JSON.
        if (payload) yield payload;
      } else if (line === 'data') data.push('');
      else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
    }
    if (start < chunk.length) parts.push(chunk.slice(start));
  }
}

async function text(chunks) {
  const parts = [];
  for await (const chunk of chunks) parts.push(chunk);
  return parts.join('');
}

function rpcError(method, code, status) {
  const meaning = modernErrors.get(code) ?? (code === -32601 ? 'method not found' : undefined);
  const error = fault('REMOTE', `${method}: HTTP ${status}, RPC error ${code}${meaning ? ` (${meaning})` : ''}`);
  error.code = code;
  error.legacyFallback = method === 'server/discover' &&
    ((status === 400 && !modernErrors.has(code)) || (status === 200 && code === -32601));
  return error;
}

export function connectHttp(url, timeout, trace, token) {
  const endpoint = endpointFor(url, token);
  const deadline = performance.now() + timeout * 5;
  let session, version, seq = 0;
  Object.assign(trace, { transport: 'http', responseBytes: 0 });

  async function* decoded(body) {
    if (!body) return;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for await (const bytes of body) {
      trace.responseBytes += bytes.byteLength;
      if (trace.responseBytes > 16 * 1024 * 1024) throw fault('LIMIT', 'HTTP responses exceeded 16 MiB');
      let chunk;
      try { chunk = decoder.decode(bytes, { stream: true }); }
      catch { throw fault('HTTP', 'Invalid UTF-8 in response'); }
      if (chunk) yield chunk;
    }
    try { decoder.decode(); } catch { throw fault('HTTP', 'Truncated UTF-8 in response'); }
  }

  async function exchange(message) {
    const cleanup = !message;
    const method = message?.method ?? 'DELETE';
    if (!cleanup) {
      trace.stage = trace.method = method;
      delete trace.httpStatus;
    }
    const ms = cleanup ? Math.min(timeout, 1000) : Math.min(timeout, Math.ceil(deadline - performance.now()));
    if (ms <= 0) throw fault('HTTP_TIMEOUT', 'HTTP session deadline exceeded');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    const headers = { Accept: 'application/json, text/event-stream' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (!cleanup) headers['Content-Type'] = 'application/json';
    if (io.legacy) {
      if (version) headers['MCP-Protocol-Version'] = version;
      if (session) headers['Mcp-Session-Id'] = session;
    } else {
      headers['MCP-Protocol-Version'] = message.params?._meta?.['io.modelcontextprotocol/protocolVersion'];
      headers['Mcp-Method'] = method;
    }
    try {
      const response = await fetch(endpoint, {
        method: cleanup ? 'DELETE' : 'POST', headers, redirect: 'manual', signal: controller.signal,
        body: cleanup ? undefined : JSON.stringify({ jsonrpc: '2.0', ...message })
      });
      const { status } = response;
      if (!cleanup) trace.httpStatus = status;
      if (status >= 300 && status < 400) throw fault('HTTP', `HTTP ${status}: redirect refused`);
      if (status === 401 || status === 403) throw fault('AUTH', `HTTP ${status}: endpoint denied access`);
      if (cleanup && (response.ok || status === 405)) {
        trace.sessionDeleted = response.ok;
        return;
      }
      const body = decoded(response.body);
      if (!response.ok) {
        if (!cleanup && (status === 400 || status === 404)) {
          const payload = await text(body);
          let error;
          try { error = JSON.parse(payload)?.error; } catch { /* Non-RPC legacy HTTP error. */ }
          if (Number.isInteger(error?.code)) throw rpcError(method, error.code, status);
          if (method === 'server/discover' && status === 400) {
            throw Object.assign(fault('HTTP', 'HTTP 400 during modern discovery'), { legacyFallback: true });
          }
        }
        throw fault('HTTP', `${method}: HTTP ${status}`);
      }
      if (!('id' in message)) {
        if (status !== 202 || (await text(body)).length) throw fault('HTTP', 'Expected HTTP 202 with no body for notification');
        return;
      }
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (type !== 'application/json' && type !== 'text/event-stream') {
        throw fault('HTTP', `HTTP ${status}: expected application/json or text/event-stream`);
      }
      const stream = type === 'text/event-stream';
      for await (const payload of stream ? events(body) : [await text(body)]) {
        let msg;
        try { msg = JSON.parse(payload); } catch { throw fault('RPC', 'Invalid JSON in HTTP response'); }
        if (!object(msg) || msg.jsonrpc !== '2.0') throw fault('RPC', 'Invalid JSON-RPC envelope');
        if ('method' in msg) {
          if ('id' in msg) throw fault('REQUEST', 'Server requests are unsupported over HTTP');
          if (!stream || typeof msg.method !== 'string' || 'result' in msg || 'error' in msg) throw fault('RPC', 'Unexpected notification');
          continue;
        }
        if (msg.id !== message.id) throw fault('ID', 'Unexpected JSON-RPC response ID');
        if (('result' in msg) === ('error' in msg)) throw fault('RPC', 'Expected exactly one result or error');
        if ('error' in msg) {
          if (!Number.isInteger(msg.error?.code) || typeof msg.error.message !== 'string') throw fault('RPC', 'Malformed RPC error');
          throw rpcError(method, msg.error.code, status);
        }
        if (!object(msg.result)) throw fault('RPC', 'Expected a JSON-RPC result object');
        if (method === 'initialize') {
          const id = response.headers.get('mcp-session-id');
          if (id !== null && !/^[\x21-\x7e]+$/.test(id)) throw fault('HTTP', 'Invalid MCP session header');
          session = id;
          if (!['2025-03-26', '2025-06-18', '2025-11-25'].includes(msg.result.protocolVersion)) {
            throw fault('VERSION', 'Unsupported Streamable HTTP protocol revision');
          }
          version = msg.result.protocolVersion;
        }
        return msg.result;
      }
      throw fault('RPC', 'SSE stream ended before a response arrived');
    } catch (error) {
      if (controller.signal.aborted) throw fault('HTTP_TIMEOUT', `${method} timed out after ${ms} ms`);
      if (error.kind) throw error;
      // Native errors can include the URL, headers or body. Only expose our own diagnostics.
      throw fault('HTTP', `${method}: connection failed or response interrupted`);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  const io = {
    legacy: false,
    request: (method, params) => exchange({ id: ++seq, method, params }),
    send: fields => exchange(fields),
    async close() {
      if (session && io.legacy) {
        try { await exchange(); } finally { session = undefined; }
      }
    }
  };
  return io;
}

import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { fault } from './diagnostics.js';

export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Sequential requests keep page ordering and error attribution deterministic.
export function connect([command, ...args], timeout, trace) {
  const start = performance.now();
  const child = spawn(command, args, { shell: false, windowsHide: true, stdio: 'pipe' });
  child.once('spawn', () => { trace.timings.spawn = Math.round(performance.now() - start); });
  const closed = new Promise(resolve => child.once('close', () => resolve(true)));
  const deadline = Date.now() + timeout * 5;
  let pending, failure, stopping = false, seq = 0, bytes = 0, partial = '';
  const expired = new Set();
  const decoder = new TextDecoder('utf-8', { fatal: true });

  function finish(error, result) {
    if (!pending) return;
    const { timer, resolve, reject } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (error) reject(error);
    else resolve(result);
  }
  function fail(message, kind = 'RPC') {
    failure ??= fault(kind, message);
    finish(failure);
  }
  function send(fields) {
    if (failure) throw failure;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...fields }) + '\n');
  }
  function receive(line) {
    let msg;
    try { msg = JSON.parse(line); }
    catch { return fail('Non-JSON stdout', 'STDOUT'); }
    if (!object(msg) || msg.jsonrpc !== '2.0') return fail('Invalid JSON-RPC envelope');
    if ('method' in msg) {
      if (typeof msg.method !== 'string' || 'result' in msg || 'error' in msg) return fail('Malformed RPC method');
      if (!('id' in msg)) return;
      if (!api.legacy || msg.method !== 'ping') return fail('Unexpected server request', 'REQUEST');
      return send({ id: msg.id, result: {} });
    }
    if (expired.delete(msg.id)) return;
    if (!pending || msg.id !== pending.id) return fail(`Unexpected JSON-RPC response ID (${typeof msg.id})`, 'ID');
    if (('result' in msg) === ('error' in msg)) return fail('Expected exactly one result or error');
    if ('error' in msg) {
      if (!Number.isInteger(msg.error?.code) || typeof msg.error.message !== 'string') return fail('Malformed RPC error');
      const { code } = msg.error;
      const meaning = new Map([[-32700, 'parse error'], [-32600, 'invalid request'], [-32601, 'method not found'],
        [-32602, 'invalid parameters'], [-32603, 'internal server error'], [-32022, 'unsupported protocol version']]).get(code);
      return finish(Object.assign(new Error(`${pending.method}: RPC error ${code}${meaning ? ` (${meaning})` : ''}`), { code }));
    }
    if (!object(msg.result)) return fail(`${pending.method}: expected a result object`);
    finish(null, msg.result);
  }
  child.on('error', e => fail(`Server process error: ${e.code}`, stopping ? 'STOP' : 'START'));
  child.stdin.on('error', () => { if (!stopping) fail('Server stopped reading stdin', 'EXIT'); });
  child.stderr.on('error', () => fail('Cannot read stderr', 'EXIT')).on('data', chunk => { trace.stderrBytes += chunk.length; });
  child.stdout.on('error', () => fail('Cannot read stdout'));
  child.stdout.on('data', chunk => {
    if (failure) return;
    bytes += chunk.length;
    if (bytes > 16 * 1024 * 1024) return fail('Exceeded 16 MiB stdout limit', 'LIMIT');
    try { partial += decoder.decode(chunk, { stream: true }); }
    catch { return fail('Invalid UTF-8 on stdout', 'STDOUT'); }
    const lines = partial.split('\n');
    partial = lines.pop();
    for (const line of lines) {
      receive(line);
      if (failure) break;
    }
  });
  child.stdout.once('end', () => {
    try { partial += decoder.decode(); } catch { fail('Truncated UTF-8', 'STDOUT'); }
    if (partial) fail('Unterminated stdout message', 'STDOUT');
    if (!stopping) fail('Server closed stdout before shutdown', 'EXIT');
  });
  child.once('close', code => {
    if (typeof code === 'number') trace.exitCode = code;
    if (!stopping) fail(`Server exited early (${code})`, 'EXIT');
    else if (code !== 0) fail(`Server exited abnormally (${code})`, 'STOP');
  });

  const api = {
    legacy: false, send,
    request(method, params) {
      if (failure) throw failure;
      trace.method = method;
      trace.stage = method;
      const ms = Math.min(timeout, deadline - Date.now());
      if (ms <= 0) throw fault('TIMEOUT', 'Session deadline exceeded');
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          expired.add(id);
          finish(Object.assign(fault('TIMEOUT', `${method} timed out after ${ms} ms`), { code: 'timeout' }));
        }, ms);
        pending = { id, method, resolve, reject, timer };
        send({ id, method, params });
      });
    },
    async close() {
      stopping = true;
      child.stdin.end();
      const exited = ms => Promise.race([closed, wait(ms, false, { ref: false })]);
      if (!await exited(1000)) {
        fail('Server did not stop within 1s of stdin EOF', 'STOP');
        child.kill();
        if (!await exited(500)) {
          child.kill('SIGKILL');
          child.stdout.destroy();
          child.stderr.destroy();
          child.stdin.destroy();
          child.unref();
        }
      }
      if (failure) throw failure;
    }
  };
  return api;
}

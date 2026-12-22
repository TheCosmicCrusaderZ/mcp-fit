// Keep transport evidence separate from the interpretation. Never copy server payloads.
const advice = {
  HTTP: ['The Streamable HTTP exchange failed.', 'Check the exact MCP endpoint, TLS configuration and server response type. Redirects are not followed.'],
  AUTH: ['The endpoint refused access.', 'Check your authorization and the environment variable supplied to --token-env. Do not put credentials in the URL.'],
  HTTP_TIMEOUT: ['The endpoint did not finish responding in time.', 'Check network latency and event stream buffering. Try a longer --timeout.'],
  INVENTORY: ['The extended inventory is invalid or incomplete.', 'Check advertised prompt and resource capabilities, list methods and cursor handling. Compare snapshots captured with --all.'],
  FILE: ['The input file could not be loaded.', 'Check the path and file permissions. Use UTF-8 JSON with double quotes and no trailing commas.'],
  START: ['The server process could not start.', 'Check the executable on PATH and run it directly. For Windows shims use node plus the script path.'],
  EXIT: ['The server stopped before the check finished.', 'Run the same command from this directory and check its stderr, dependencies and required configuration.'],
  STOP: ['The server did not shut down cleanly.', 'Close timers, watchers and connections when stdin ends; exit with status 0.'],
  STDOUT: ['The client cannot parse the server output.', 'Write one UTF-8 JSON-RPC object per line to stdout. Send banners, progress and logs to stderr.'],
  LIMIT: ['Discovery exceeded a safety limit.', 'Use smaller pages, remove oversized metadata and make sure pagination terminates.'],
  ID: ['The response cannot be matched to the request.', 'Echo the request ID unchanged, including its number or string type. Reply only once.'],
  RPC: ['The response is not a valid JSON-RPC exchange.', 'Use jsonrpc 2.0 with the original id and exactly one result or error.'],
  REQUEST: ['The server requested an unsupported client operation.', 'Check client capabilities before sending requests. This probe only answers legacy ping.'],
  TIMEOUT: ['No matching response arrived before the deadline.', 'Check that the server uses stdio and flushes each response. Try --timeout 15000 for slow startup.'],
  DISCOVERY: ['Modern discovery was not accepted.', 'Try --era legacy. For modern clients implement server/discover with supportedVersions, capabilities and resultType complete.'],
  VERSION: ['No supported protocol revision was negotiated.', 'Check the server’s supported revisions. Try --era legacy for initialize-based servers or --era modern for 2026-07-28.'],
  INIT: ['The legacy handshake did not complete.', 'Check initialize support and return protocolVersion, capabilities and serverInfo with string name and version.'],
  LIST: ['The advertised tool inventory could not be read.', 'If capabilities.tools is present, implement tools/list and return a tools array, even when empty. Modern pages need resultType complete.'],
  CURSOR: ['The next inventory page cannot be determined.', 'Return a fresh string cursor for each remaining page and omit nextCursor on the last page.'],
  REMOTE: ['The server returned an RPC error.', 'Inspect server-side logs for this method. Check the requested protocol version and required configuration.'],
  SNAPSHOT: ['The input inventory is missing or incomplete.', 'Supply a complete tools/list result, not an RPC envelope. Merge all pages or capture a new --save snapshot.'],
  SCHEMA: ['A tool contract could not be validated.', 'Use unique tool names, object input schemas and resolvable local references. Supported drafts: 2020-12 and draft-07.'],
  CHECK: ['The check could not finish.', 'Review the reported stage and retry with a minimal local example.']
};

export function fault(kind, message) {
  return Object.assign(new Error(message), { kind });
}

export function diagnose(error, trace) {
  let code = error.kind ?? 'CHECK';
  if (error.code === -32022) code = 'VERSION';
  else if (error.code === -32601) code = ({ 'server/discover': 'DISCOVERY', initialize: 'INIT', 'tools/list': 'LIST', 'prompts/list': 'INVENTORY', 'resources/list': 'INVENTORY', 'resources/templates/list': 'INVENTORY' })[trace.method] ?? 'REMOTE';
  else if (Number.isInteger(error.code)) code = 'REMOTE';
  const [problem, action] = advice[code] ?? advice.CHECK;
  return { code, stage: trace.stage, problem, evidence: error.message, action };
}

export function caseProblem({ instancePath, keyword, params }, args) {
  const key = params.missingProperty ?? params.additionalProperty;
  const path = key === undefined ? instancePath : `${instancePath}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
  let value = args;
  for (const part of instancePath.split('/').slice(1)) value = value?.[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const messages = {
    required: 'Missing required field. Supply it or check whether it was renamed.',
    additionalProperties: 'Unexpected field. Remove it or check its spelling.',
    type: `Expected ${params.type}; received ${actual}.`,
    enum: 'Value is outside the allowed choices. Check the field’s enum.',
    const: 'Value does not match the required constant.',
    pattern: 'String does not match the required pattern.',
    minLength: `Use at least ${params.limit} characters.`, maxLength: `Use at most ${params.limit} characters.`,
    minItems: `Provide at least ${params.limit} items.`, maxItems: `Provide at most ${params.limit} items.`,
    minimum: `Use a number ≥ ${params.limit}.`, maximum: `Use a number ≤ ${params.limit}.`,
    exclusiveMinimum: `Use a number > ${params.limit}.`, exclusiveMaximum: `Use a number < ${params.limit}.`,
    oneOf: 'Match exactly one schema branch.', anyOf: 'Match at least one schema branch.'
  };
  return { path, keyword, problem: Object.hasOwn(messages, keyword) ? messages[keyword] : `Check the ${keyword} constraint in the tool schema.` };
}

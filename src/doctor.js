import { object } from './stdio.js';

const rules = {
  TOOL_DESCRIPTION: 'Missing tool description. Explain when to use it and what it returns.',
  PARAM_DESCRIPTION: 'Missing parameter description. Specify meaning, units or format.',
  PLACEHOLDER: 'Description repeats the name or looks unfinished. Add an example or constraint.',
  DUPLICATE: 'Identical tool descriptions. Explain how to choose between these tools.',
  LARGE_SCHEMA: 'Over 8 KiB of schemas. Review repeated definitions and long examples.',
  LARGE_CATALOG: 'Over 32 KiB of tool definitions. Consider exposing only the tools needed for this task.',
  SLOW_LIST: 'Listing took over 1 second. Check slow metadata lookups and pagination.'
};
export const qualityCodes = Object.freeze(Object.keys(rules));
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
const escape = s => s.replaceAll('~', '~0').replaceAll('/', '~1');
const measure = value => Buffer.byteLength(JSON.stringify(value));

export function inspectCatalog(snapshot, trace = {}) {
  const groups = new Map(), seen = new Map();
  const descriptionsKnown = snapshot.capture === 'tool-descriptions-v1' || !Array.isArray(snapshot.capabilities)
    || snapshot.tools.some(tool => Object.hasOwn(tool, 'description'));
  function flag(code, location) {
    if (!groups.has(code)) groups.set(code, { code, advice: rules[code], locations: [] });
    groups.get(code).locations.push(location);
  }
  function describe(text, key, path, missing) {
    const normalized = normalize(text);
    if (!normalized) flag(missing, path);
    else if (normalized === normalize(key) || /^(todo|tbd|fixme|n\/a|placeholder)[.!]?$/.test(normalized)) flag('PLACEHOLDER', path);
    return normalized;
  }
  function visit(schema, path) {
    if (!object(schema)) return;
    for (const [key, field] of Object.entries(schema.properties ?? {})) {
      const location = `${path}/${escape(key)}`;
      // Referenced schemas may supply their own descriptions; never dereference externally.
      if (!field?.$ref) describe(field?.description, key, location, 'PARAM_DESCRIPTION');
      visit(field, location);
    }
    visit(schema.items, `${path}/*`);
  }
  const sizes = [];
  const catalog = snapshot.tools.map(({ name, description, inputSchema, outputSchema }) => {
    if (descriptionsKnown) {
      const text = describe(description, name, name, 'TOOL_DESCRIPTION');
      if (text && seen.has(text)) flag('DUPLICATE', `${seen.get(text)} / ${name}`);
      else if (text) seen.set(text, name);
    }
    visit(inputSchema, name);
    const schemaBytes = measure(inputSchema) + (outputSchema === undefined ? 0 : measure(outputSchema));
    if (schemaBytes > 8192) flag('LARGE_SCHEMA', `${name} (${schemaBytes} bytes)`);
    sizes.push({ name, schemaBytes });
    return { name, description, inputSchema, outputSchema };
  });
  const compact = JSON.stringify(catalog);
  const bytes = Buffer.byteLength(compact);
  if (bytes > 32768) flag('LARGE_CATALOG', `${bytes} bytes`);
  if (trace.timings?.listing > 1000) flag('SLOW_LIST', `${trace.timings.listing} ms`);
  return {
    descriptionsKnown, bytes, estimatedTokens: Math.ceil(compact.length / 4),
    largest: sizes.sort((a, b) => b.schemaBytes - a.schemaBytes).slice(0, 3),
    findings: [...groups.values()]
  };
}

export function doctorLines(run) {
  const { timings, page } = run.trace;
  const lines = [];
  if (timings) {
    lines.push('  Health · measured milliseconds');
    const stages = { spawn: 'Process spawn', handshake: 'Handshake incl. startup', listing: `Tool listing (${page} page${page === 1 ? '' : 's'})`, inventory: 'Prompts and resources', shutdown: 'Shutdown', validation: 'Schema compilation' };
    for (const [key, label] of Object.entries(stages)) {
      if (timings[key] !== undefined) lines.push(`    ${label.padEnd(27)} ${timings[key]} ms`);
    }
  }
  if (!run.doctor) return lines;
  const { bytes, estimatedTokens, largest, findings, descriptionsKnown } = run.doctor;
  lines.push(`  Inventory · ${run.tools.length} tool ${run.tools.length === 1 ? 'contract' : 'contracts'} validated · ${bytes} bytes · ~${estimatedTokens} tokens (estimate)`);
  if (largest.length) lines.push(`    Largest schemas: ${largest.map(s => `${s.name} (${s.schemaBytes} B)`).join(', ')}`);
  if (!descriptionsKnown) lines.push('    Older snapshot: tool descriptions unavailable. Recapture for a complete review.');
  lines.push(`  Quality · ${findings.length ? `${findings.length} advisory ${findings.length === 1 ? 'category' : 'categories'}` : 'no findings in checked fields'}`);
  for (const { code, advice, locations } of findings) {
    lines.push(`    [${code}] ${advice}`, `      ${locations.slice(0, 4).join(', ')}${locations.length > 4 ? ` (+${locations.length - 4} more; see --json)` : ''}`);
  }
  return lines;
}

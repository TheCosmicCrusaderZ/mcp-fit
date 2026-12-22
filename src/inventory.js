import { isDeepStrictEqual } from 'node:util';
import { fault } from './diagnostics.js';
import { object } from './stdio.js';

const lists = [
  { key: 'prompts', method: 'prompts/list', capability: 'prompts', id: 'name', label: 'prompt' },
  { key: 'resources', method: 'resources/list', capability: 'resources', id: 'uri', label: 'resource' },
  { key: 'resourceTemplates', method: 'resources/templates/list', capability: 'resources', id: 'uriTemplate', label: 'resource template' }
];

function invalid(path, detail) {
  throw fault('INVENTORY', `${path}: ${detail}`);
}

// Project metadata onto a small allowlist; never retain messages, contents, icons or _meta.
function normalize(rows, id, path) {
  if (!Array.isArray(rows)) invalid(path, 'expected an array');
  const seen = new Set();
  const entries = rows.map((row, index) => {
    const at = `${path}/${index}`;
    if (!object(row) || typeof row.name !== 'string' || !row.name.trim()) invalid(`${at}/name`, 'expected a nonempty name');
    const entry = { name: row.name };
    if (row.description !== undefined) {
      if (typeof row.description !== 'string') invalid(`${at}/description`, 'expected a string');
      entry.description = row.description;
    }
    if (id !== 'name') {
      const uri = row[id];
      if (typeof uri !== 'string' || !uri || /\s/.test(uri)) invalid(`${at}/${id}`, 'expected a URI without whitespace');
      if (id === 'uri' && (!URL.canParse(uri) || /[{}]/.test(uri))) invalid(`${at}/uri`, 'expected an absolute URI');
      if (id === 'uriTemplate' && /[{}]/.test(uri.replace(/\{[^{}]+\}/g, ''))) invalid(`${at}/uriTemplate`, 'malformed template expression');
      entry[id] = uri;
      if (row.mimeType !== undefined) {
        if (typeof row.mimeType !== 'string' || !row.mimeType.trim()) invalid(`${at}/mimeType`, 'expected a nonempty string');
        entry.mimeType = row.mimeType;
      }
    } else if (path === '/prompts') {
      entry.arguments = normalize(row.arguments === undefined ? [] : row.arguments, 'name', `${at}/arguments`);
    } else {
      if (row.required !== undefined && typeof row.required !== 'boolean') invalid(`${at}/required`, 'expected a boolean');
      entry.required = row.required === true;
    }
    if (seen.has(entry[id])) invalid(`${at}/${id}`, `duplicate ${id}`);
    seen.add(entry[id]);
    return entry;
  });
  return entries.sort((a, b) => a[id] < b[id] ? -1 : a[id] > b[id] ? 1 : 0);
}

export function extras(snapshot) {
  if (!lists.some(({ key }) => Object.hasOwn(snapshot, key))) return undefined;
  const result = {};
  for (const { key, id } of lists) {
    result[key] = normalize(snapshot[key] === undefined ? [] : snapshot[key], id, `/${key}`);
  }
  return result;
}

async function listPages(io, meta, { method, key }, trace) {
  const cursors = new Set(), rows = [];
  let cursor;
  for (let page = 1; page <= 100; page++) {
    trace.stage = trace.method = method;
    trace.inventoryPages[method] = page;
    const params = io.legacy ? {} : { _meta: meta };
    if (cursor !== undefined) params.cursor = cursor;
    let result;
    try { result = await io.request(method, params); }
    catch (e) {
      // Resources can be advertised by servers without template support. Never swallow a partial listing.
      if (key !== 'resourceTemplates' || page !== 1 || e.code !== -32601) throw e;
      trace.templatesUnsupported = true;
      return [];
    }
    if (!Array.isArray(result?.[key]) || (!io.legacy && result.resultType !== 'complete')) {
      invalid(`${method} page ${page}`, `expected a complete ${key} array`);
    }
    for (const row of result[key]) rows.push(row);
    cursor = result.nextCursor;
    if (cursor == null) return rows;
    if (typeof cursor !== 'string' || cursors.has(cursor)) throw fault('CURSOR', `${method} page ${page}: invalid or repeated cursor`);
    cursors.add(cursor);
  }
  throw fault('LIMIT', `${method} exceeded 100 pages`);
}

export async function collectExtras(io, meta, snapshot, trace) {
  const result = {};
  trace.inventoryPages = {};
  for (const list of lists) {
    const rows = snapshot.capabilities.includes(list.capability) ? await listPages(io, meta, list, trace) : [];
    result[list.key] = normalize(rows, list.id, `/${list.key}`);
  }
  return Object.assign(snapshot, result);
}

export function compareExtras(current, previous, matrix = false, strict = false) {
  const errors = [], warnings = [], changes = [];
  const result = { errors, warnings, changes };
  if (!current || !previous) return result;
  const lost = matrix && !strict ? warnings : errors;
  const added = matrix && strict ? errors : changes;
  const changed = strict ? errors : warnings;
  for (const { key, id, label } of lists) {
    const before = new Map(previous[key].map(item => [item[id], item]));
    const after = new Map(current[key].map(item => [item[id], item]));
    for (const [identifier, old] of before) {
      const item = after.get(identifier);
      // Use the display name in reports; resource URIs can include private paths and query strings.
      if (!item) {
        lost.push(`${matrix ? 'Legacy-only' : 'Removed'} ${label}: ${old.name}`);
        continue;
      }
      if (isDeepStrictEqual(old, item)) continue;
      if (key === 'prompts') {
        const prior = new Map(old.arguments.map(arg => [arg.name, arg]));
        const next = new Map(item.arguments.map(arg => [arg.name, arg]));
        for (const arg of item.arguments) {
          if (arg.required && !prior.get(arg.name)?.required) lost.push(`Required prompt argument: ${item.name}/${arg.name}`);
          else if (!prior.has(arg.name)) (strict ? errors : changes).push(`Added optional prompt argument: ${item.name}/${arg.name}`);
          else if (!isDeepStrictEqual(prior.get(arg.name), arg)) changed.push(`Changed prompt argument: ${item.name}/${arg.name}`);
        }
        for (const arg of old.arguments) if (!next.has(arg.name)) changed.push(`Removed prompt argument: ${item.name}/${arg.name}`);
      }
      if (item.mimeType !== old.mimeType) changed.push(`Changed ${label} MIME type: ${item.name}`);
      if (item.name !== old.name || item.description !== old.description) changed.push(`Changed ${label} metadata: ${item.name}`);
    }
    for (const [identifier, item] of after) {
      if (!before.has(identifier)) added.push(`${matrix ? 'Modern-only' : 'Added'} ${label}: ${item.name}`);
    }
  }
  return result;
}

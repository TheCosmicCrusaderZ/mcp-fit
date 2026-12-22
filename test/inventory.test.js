import test from 'node:test';
import assert from 'node:assert/strict';
import { collectExtras, compareExtras, extras } from '../src/inventory.js';

const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
const prompt = { name: 'search', arguments: [{ name: 'query' }] };
const resource = { name: 'record', uri: 'notes://private/one', mimeType: 'text/plain' };
const template = { name: 'by-id', uriTemplate: 'notes://private/{id}' };
const missing = () => Object.assign(new Error('method not found'), { code: -32601 });

test('lists only advertised metadata, with independent opaque cursors and modern metadata on every request', async () => {
  const pages = new Map([
    ['prompts/list', ['prompts', { ...prompt, messages: ['private body'] }]],
    ['resources/list', ['resources', { ...resource, contents: ['private body'] }]],
    ['resources/templates/list', ['resourceTemplates', { ...template, _meta: { secret: 'private body' } }]]
  ]);
  const calls = [], trace = { page: 9 };
  const io = { legacy: false, async request(method, params) {
    calls.push(method);
    assert.ok(pages.has(method));
    const [key, row] = pages.get(method);
    assert.equal(params._meta, meta);
    if (!('cursor' in params)) return { resultType: 'complete', [key]: [], nextCursor: '' };
    assert.equal(params.cursor, '');
    return { resultType: 'complete', [key]: [row] };
  } };
  const snapshot = { capabilities: ['prompts', 'resources'], tools: [] };
  assert.equal(await collectExtras(io, meta, snapshot, trace), snapshot);
  assert.deepEqual(calls, [...pages.keys()].flatMap(k => [k, k]));
  assert.deepEqual(Object.values(trace.inventoryPages), [2, 2, 2]);
  assert.equal(trace.page, 9);
  assert.deepEqual(extras(snapshot), { prompts: [{ name: 'search', arguments: [{ name: 'query', required: false }] }], resources: [resource], resourceTemplates: [template] });
  assert.doesNotMatch(JSON.stringify(snapshot), /private body/);
});

test('legacy resource-only servers can omit template support, but method errors on later pages fail', async () => {
  const trace = {};
  const io = { legacy: true, async request(method, params) {
    assert.ok(!('_meta' in params));
    if (method === 'resources/list') return { resources: [resource] };
    assert.equal(method, 'resources/templates/list');
    if (!('cursor' in params) && trace.next) return { resourceTemplates: [], nextCursor: 'more' };
    throw missing();
  } };
  const snapshot = await collectExtras(io, meta, { capabilities: ['resources'] }, trace);
  assert.equal(trace.templatesUnsupported, true);
  assert.deepEqual(snapshot.resourceTemplates, []);
  assert.deepEqual(snapshot.prompts, []);
  trace.next = true;
  await assert.rejects(collectExtras(io, meta, { capabilities: ['resources'] }, {}), { code: -32601 });
});

test('tools-only snapshots remain distinguishable from explicitly collected empty inventories', async () => {
  const old = extras({ tools: [] });
  assert.equal(old, undefined);
  const now = extras(await collectExtras({ request: () => assert.fail() }, meta, { capabilities: ['tools'] }, {}));
  assert.deepEqual(now, { prompts: [], resources: [], resourceTemplates: [] });
  assert.deepEqual(compareExtras(now, old), { errors: [], warnings: [], changes: [] });
});

test('bad pages, missing advertised methods, looping and endless cursors stop discovery', async () => {
  const run = request => collectExtras({ legacy: false, request }, meta, { capabilities: ['prompts'] }, {});
  await assert.rejects(run(() => ({ prompts: [] })), { kind: 'INVENTORY' });
  await assert.rejects(run(() => { throw missing(); }), { code: -32601 });
  for (const nextCursor of [5, 'same']) {
    await assert.rejects(run(() => ({ resultType: 'complete', prompts: [], nextCursor })), { kind: 'CURSOR' });
  }
  let count = 0;
  await assert.rejects(run(() => ({ resultType: 'complete', prompts: [], nextCursor: String(++count) })), { kind: 'LIMIT' });
  assert.equal(count, 100);
});

test('offline validation catches ambiguous identifiers, malformed arguments, URIs and templates', () => {
  const bad = [
    { prompts: null }, { prompts: [prompt, prompt] }, { prompts: [{ name: 'blank', arguments: [null] }] },
    { prompts: [{ name: 'a', arguments: [{ name: 'b', required: 'yes' }] }] },
    { prompts: [{ name: 'a', arguments: [{ name: 'b' }, { name: 'b' }] }] },
    { resources: [resource, resource] }, { resources: [{ ...resource, uri: 'relative' }] },
    { resourceTemplates: [{ ...template, uriTemplate: 'notes://{id' }] }
  ];
  for (const input of bad) assert.throws(() => extras(input), { kind: 'INVENTORY' });
});

test('comparison distinguishes required prompt changes, resource removals, metadata drift and protocol differences', () => {
  const before = extras({ prompts: [prompt], resources: [resource], resourceTemplates: [template] });
  const after = extras({ prompts: [{ name: 'search', arguments: [{ name: 'query', required: true }] }],
    resources: [{ ...resource, mimeType: 'text/markdown' }, { ...resource, uri: 'notes://private/two', name: 'new' }] });
  const result = compareExtras(after, before);
  assert.deepEqual(result.errors, ['Required prompt argument: search/query', 'Removed resource template: by-id']);
  assert.deepEqual(result.warnings, ['Changed resource MIME type: record']);
  assert.deepEqual(result.changes, ['Added resource: new']);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.deepEqual(compareExtras(after, before, true).errors, []);
  assert.equal(compareExtras(after, before, true, true).errors.length, 4);
  assert.equal(compareExtras(after, before, false, true).errors.length, 3);
});

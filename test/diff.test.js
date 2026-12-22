import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, contract } from '../src/contracts.js';

const string = { type: 'string' };
const make = (properties, required = [], outputSchema) => contract({ tools: [{
  name: 'form', inputSchema: { type: 'object', properties, required }, outputSchema
}] });
const nested = key => make({ fields: { type: 'array', items: {
  type: 'object', properties: { [key]: { ...string, description: key } }, required: [key]
} } });

test('nested rename replays copies only; rejects collisions and hides values', () => {
  const cases = [
    { id: 'old', name: 'form', arguments: { fields: [{ ref: 'private' }, { ref: 'second' }] } },
    { id: 'mixed', name: 'form', arguments: { fields: [{ ref: 'first', target: 'second' }, { ref: 'third' }] } }
  ];
  const original = structuredClone(cases);
  const result = compare(nested('target'), nested('ref'), cases);
  assert.deepEqual(result.diffs[0].affectedCases, ['old', 'mixed']);
  assert.deepEqual(result.diffs[0].hints, [{ from: 'fields[].ref', to: 'fields[].target', passes: ['old'] }]);
  assert.deepEqual(cases, original);
  assert.doesNotMatch(JSON.stringify(result), /private|second/);
});
test('ambiguous or incompatible replacements never get a rename hint', () => {
  for (const properties of [{ a: string, b: string }, { a: { type: 'integer' } }]) {
    const [diff] = compare(make(properties), make({ old: string }), []).diffs;
    assert.deepEqual(diff.hints, []);
  }
});
test('enum, type, bounds and output differences have explicit paths', () => {
  const before = make({ 'a.b': { type: 'integer', minimum: 1 } }, [], { enum: [1, 2] });
  const after = make({ 'a.b': { type: 'number', minimum: 2 } }, [], { enum: [2] });
  const [input, output] = compare(after, before, []).diffs;
  assert.equal(input.fields[0].path, '["a.b"]');
  assert.match(input.fields[0].change, /integer → number/);
  assert.equal(input.fields[1].change, 'minimum: 1 → 2');
  assert.match(output.fields[0].change, /1 removed/);
  assert.deepEqual(output.affectedCases, []);
});
test('matrix labels protocol differences but release baseline still enforces removals', () => {
  const old = { ...make({}), version: '2025-11-25' };
  const current = contract({ version: '2026-07-28', tools: [] });
  const matrix = compare(current, old, [], false, true);
  assert.equal(matrix.comparison, 'protocol');
  assert.deepEqual(matrix.errors, []);
  assert.match(matrix.warnings.at(-1), /Only in 2025-11-25/);
  assert.equal(compare(current, old, [], true, true).errors.length, 1);
  assert.equal(compare(old, current, [], true, true).errors.length, 1);
  assert.equal(compare(current, old, []).errors.length, 1);
});

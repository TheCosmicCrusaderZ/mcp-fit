import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { parsePolicy, evaluate, coverage } from '../src/policy.js';
import { contract, compare } from '../src/contracts.js';
import { markdown } from '../src/markdown.js';

test('policy validates configuration and rejects conflicting or misspelled rules', () => {
  for (const policy of [{}, { minTool: 1 }, { minCoveragePercent: 101 }, { maxWarnings: -1 }, {failOn: ['typo']},
    { requiredTools: ['a'], forbiddenTools: ['a'] }]) assert.throws(() => parsePolicy(policy));
});
test('saved responses are validated locally and assigned to output diffs only', () => {
  const tool = type => contract({ tools: [{ name: 'lookup', inputSchema: {type:'object'},
    outputSchema: type ? {type:'object', properties:{count:{type}}} : undefined }] });
  const cases = [{id:'query', name:'lookup', arguments:{}, structuredContent:{count:'private-example'}}];
  const result = compare(tool('number'), tool('string'), cases);
  assert.equal(result.cases[0].status, 'newly rejected');
  assert.equal(result.cases[0].issues[0].path, '/structuredContent/count');
  assert.deepEqual(result.diffs[0].affectedCases, ['query']);
  assert.doesNotMatch(JSON.stringify(result), /private-example/);
  assert.match(compare(tool(), null, cases).errors[0], /outputSchema missing/);
});
test('Markdown keeps server strings inside one literal line', () => {
  const text = markdown([{ok:false,era:'auto',diagnostic:{code:'LIST',problem:'error',evidence:'`\n## fake title\n<img>',action:'retry'}}]);
  assert.doesNotMatch(text, /\n## fake title/);
});
test('coverage counts distinct accepted tools only; offline latency is not a pass', () => {
  const result = { tools: ['a','b'], warnings: [], cases: [{name:'a'}, {name:'a'}, {name:'b',reason:'wrong'}], doctor: { findings: [], descriptionsKnown: true, bytes: 42 } };
  result.coverage = coverage(result);
  assert.deepEqual(result.coverage, { covered: 1, total: 2, missing: ['b'] });
  assert.equal(evaluate({ minCoveragePercent: 50 }, result, { timings:{} }).length, 0);
  assert.equal(evaluate({ minCoveragePercent: 51, maxListingMs: 50, maxCatalogBytes: 20, requiredTools: ['x'], forbiddenTools: ['b'] }, result, { timings:{} }).length, 5);
});
test('policy failure survives Markdown, GitHub and JSON output without exposing arguments', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fit ci '));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = name => join(dir, name);
  writeFileSync(file('policy'), JSON.stringify({ failOn: ['TOOL_DESCRIPTION'] }));
  writeFileSync(file('summary'), 'previous\n');
  const run = spawnSync(process.execPath, ['src/cli.js','--json','--markdown',file('notes'),'--github-summary','--policy',file('policy'),'--cases','examples/cases.json','--',process.execPath,'examples/server.js'], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: file('summary') }, encoding: 'utf8', timeout: 15000
  });
  assert.equal(run.status, 1, run.stdout);
  const report = JSON.parse(run.stdout).runs[0];
  assert.equal(report.policyFailures.length, 1);
  const notes = readFileSync(file('notes'),'utf8');
  assert.equal(readFileSync(file('summary'),'utf8'), 'previous\n' + notes);
  assert.match(notes, /TOOL_DESCRIPTION/);
  assert.doesNotMatch(notes, /Tokyo|Makassar/);
});

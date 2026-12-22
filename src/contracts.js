import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import { isDeepStrictEqual } from 'node:util';
import { object } from './stdio.js';
import { explain } from './diff.js';
import { caseProblem, fault } from './diagnostics.js';

export function checkCases(cases) {
  if (!Array.isArray(cases) || !cases.length) throw new Error('Expected a non-empty cases array');
  const ids = new Set();
  for (const c of cases) {
    if (typeof c?.id !== 'string' || !c.id || ids.has(c.id) || typeof c.name !== 'string' || !object(c.arguments)) {
      throw new Error('Each case needs a unique string id, tool name and arguments object');
    }
    ids.add(c.id);
  }
  return cases;
}

export function contract(snapshot) {
  if (!Array.isArray(snapshot?.tools) || snapshot.nextCursor != null ||
      (snapshot.resultType !== undefined && snapshot.resultType !== 'complete')) {
    throw fault('SNAPSHOT', 'Expected a complete tools/list result, not a partial page');
  }
  const options = { allErrors: true, strict: false, validateFormats: false, ownProperties: true, addUsedSchema: false, logger: false };
  const draft7 = new Ajv(options), current = new Ajv2020(options);
  function compile(schema, label) {
    if (!object(schema)) throw fault('SCHEMA', `${label}: expected a JSON Schema object`);
    let engine = current;
    if (schema.$schema === 'http://json-schema.org/draft-07/schema#') engine = draft7;
    else if (schema.$schema !== undefined && schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') {
      throw fault('SCHEMA', `${label}: unsupported schema dialect`);
    }
    if (!engine.validateSchema(schema)) {
      const issue = engine.errors[0];
      throw fault('SCHEMA', `${label}${issue.instancePath}: ${issue.message}`);
    }
    try {
      const validate = engine.compile(schema);
      if (validate.$async) throw new Error();
      return validate;
    } catch { throw fault('SCHEMA', `${label}: invalid schema or unresolved reference`); }
  }
  const tools = new Map(), warnings = [];
  for (const [index, tool] of snapshot.tools.entries()) {
    if (typeof tool?.name !== 'string' || !tool.name) throw fault('SCHEMA', `Missing tool name at /tools/${index}/name`);
    const { name, inputSchema, outputSchema } = tool;
    if (tools.has(name)) throw fault('SCHEMA', `Ambiguous duplicate tool: ${name}`);
    if (!/^[\w.-]{1,128}$/.test(name)) warnings.push(`Nonportable tool name: ${name}. Use 1–128 letters, digits, dots, underscores or hyphens.`);
    if (inputSchema?.type !== 'object') throw fault('SCHEMA', `${name}: inputSchema.type must be object`);
    const validate = compile(inputSchema, `${name} input`);
    const validateOutput = outputSchema !== undefined ? compile(outputSchema, `${name} output`) : undefined;
    tools.set(name, { inputSchema, outputSchema, validate, validateOutput });
  }
  if (!tools.size) warnings.push(Array.isArray(snapshot.capabilities) && !snapshot.capabilities.includes('tools')
    ? 'Server did not advertise tools. Listing skipped; this is valid for a resources-only or prompts-only server.'
    : 'No tools found. Check tool registration and any filters if you expected tools.');
  return { tools, warnings, version: typeof snapshot.version === 'string' ? snapshot.version : undefined };
}

function problems(tool, sample) {
  if (!tool) return [{ path: '', keyword: 'tool missing', problem: 'Check the tool name and whether this protocol exposes it.' }];
  const args = sample.arguments;
  const issues = tool.validate(args) ? [] : tool.validate.errors.map(error => caseProblem(error, args));
  if (Object.hasOwn(sample, 'structuredContent')) {
    if (!tool.validateOutput) {
      issues.push({ target: 'output', path: '/structuredContent', keyword: 'outputSchema missing', problem: 'Cannot check this example without an outputSchema.' });
    } else if (!tool.validateOutput(sample.structuredContent)) {
      for (const error of tool.validateOutput.errors) {
        const issue = caseProblem(error, sample.structuredContent);
        issues.push({ ...issue, target: 'output', path: `/structuredContent${issue.path}` });
      }
    }
  }
  return issues;
}

export function compare(current, previous, cases, strict, matrix = false) {
  const errors = [], warnings = [...current.warnings], changes = [], diffs = [];
  const cross = Boolean(previous?.version && current.version && previous.version !== current.version);
  const comparison = !previous ? 'none' : cross ? 'protocol' : 'baseline';
  const rejected = new Map();
  const results = cases.map(sample => {
    const { id, name, arguments: args } = sample;
    const issues = problems(current.tools.get(name), sample);
    const reason = issues.length ? `${issues[0].path || '(root)'}: ${issues[0].keyword}` : null;
    const before = previous && problems(previous.tools.get(name), sample).length;
    const status = !previous ? (reason ? 'rejected' : 'accepted')
      : reason ? (before ? 'rejected both' : 'newly rejected') : (before ? 'newly accepted' : 'accepted both');
    if (reason) errors.push(`${id} (${name}) ${status} — ${reason}`);
    if (status === 'newly rejected') {
      if (!rejected.has(name)) rejected.set(name, []);
      rejected.get(name).push({ id, arguments: args, input: issues.some(i => !i.target), output: issues.some(i => i.target === 'output') });
    }
    return { id, name, status, reason, issues, outputChecked: Object.hasOwn(sample, 'structuredContent') && Boolean(current.tools.get(name)?.validateOutput) };
  });
  if (previous) {
    for (const [name, old] of previous.tools) {
      const tool = current.tools.get(name);
      if (!tool) {
        const label = cross ? `Only in ${previous.version}` : 'Removed tool';
        (matrix && !strict ? warnings : errors).push(`${label}: ${name}`);
        continue;
      }
      for (const key of ['inputSchema', 'outputSchema']) {
        if (isDeepStrictEqual(old[key], tool[key])) continue;
        const impacted = (rejected.get(name) ?? []).filter(c => key === 'inputSchema' ? c.input : c.output);
        const detail = explain(old[key], tool[key], impacted.filter(c => !c.output), key === 'inputSchema' ? tool.validate : undefined);
        diffs.push({ name, schema: key, affectedCases: impacted.map(c => c.id), ...detail });
        (strict ? errors : warnings).push(`Changed ${key}: ${name}`);
      }
    }
    for (const name of current.tools.keys()) if (!previous.tools.has(name)) {
      const label = cross ? `Only in ${current.version}` : 'Added tool';
      (matrix && strict ? errors : changes).push(`${label}: ${name}`);
    }
  }
  return { comparison, baselineVersion: previous?.version, tools: [...current.tools.keys()].sort(), cases: results, changes, warnings, errors, diffs };
}

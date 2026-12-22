import { object } from './stdio.js';
import { qualityCodes } from './doctor.js';

const budgets = ['minTools', 'maxCatalogBytes', 'maxListingMs', 'maxWarnings', 'minCoveragePercent'];
const lists = ['requiredTools', 'forbiddenTools', 'failOn'];

export function parsePolicy(raw) {
  if (!object(raw) || !Object.keys(raw).length) throw new Error('Policy must be a non-empty JSON object');
  for (const [key, value] of Object.entries(raw)) {
    if (budgets.includes(key)) {
      if (!Number.isSafeInteger(value) || value < 0 || (key === 'minCoveragePercent' && value > 100)) {
        throw new Error(`Invalid policy threshold: ${key}`);
      }
    } else if (lists.includes(key)) {
      if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) throw new Error(`Expected a string array: ${key}`);
    } else throw new Error(`Unknown policy rule: ${key}`);
  }
  for (const code of raw.failOn ?? []) if (!qualityCodes.includes(code)) throw new Error(`Unknown Doctor finding: ${code}`);
  for (const name of raw.requiredTools ?? []) if (raw.forbiddenTools?.includes(name)) throw new Error(`Conflicting rules for ${name}`);
  return raw;
}

export function coverage(result) {
  const covered = new Set(result.cases.filter(c => !c.reason).map(c => c.name));
  const missing = result.tools.filter(name => !covered.has(name));
  return { covered: covered.size, total: result.tools.length, missing };
}

export function evaluate(policy, result, trace) {
  const failures = [];
  const reject = message => failures.push(`Policy: ${message}`);
  const { tools, warnings, doctor, coverage: { covered, total } } = result;
  for (const name of policy.requiredTools ?? []) if (!tools.includes(name)) reject(`Missing required tool: ${name}`);
  for (const name of policy.forbiddenTools ?? []) if (tools.includes(name)) reject(`Unexpected tool exposed: ${name}`);
  if (total < policy.minTools) reject(`Found ${total} tools; need at least ${policy.minTools}`);
  if (warnings.length > policy.maxWarnings) reject(`${warnings.length} warnings exceed limit ${policy.maxWarnings}`);
  if (policy.minCoveragePercent && (!total || covered * 100 < total * policy.minCoveragePercent)) {
    reject(`${covered}/${total} tools have a passing example; need ${policy.minCoveragePercent}%`);
  }
  if (policy.maxListingMs !== undefined) {
    if (trace.timings.listing === undefined) reject('Listing latency unavailable; run a live check with tools enabled');
    else if (trace.timings.listing > policy.maxListingMs) reject(`Tool listing took ${trace.timings.listing} ms; limit ${policy.maxListingMs} ms`);
  }
  const selected = policy.failOn ?? [];
  if (!doctor.descriptionsKnown && (policy.maxCatalogBytes !== undefined || selected.some(code => ['TOOL_DESCRIPTION', 'DUPLICATE', 'PLACEHOLDER', 'LARGE_CATALOG'].includes(code)))) {
    reject('Old snapshot lacks descriptions. Recapture it to evaluate catalog rules.');
  }
  if (selected.includes('SLOW_LIST') && trace.timings.listing === undefined) reject('SLOW_LIST needs live tool discovery');
  if (doctor.bytes > policy.maxCatalogBytes) reject(`Catalog is ${doctor.bytes} bytes; limit ${policy.maxCatalogBytes}`);
  for (const finding of doctor.findings) if (selected.includes(finding.code)) reject(`${finding.code}: ${finding.locations.length} affected. ${finding.advice}`);
  return failures;
}

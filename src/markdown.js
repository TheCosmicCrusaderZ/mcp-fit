// Render server-provided strings as single-line literal text, not Markdown instructions.
const literal = text => '`' + String(text).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
  .replaceAll('`', 'ʼ').replaceAll('|', '¦').slice(0, 600) + '`';

export function markdown(runs) {
  const lines = ['', `## MCP Fit: ${runs.filter(r => r.ok).length}/${runs.length} profiles passed`, ''];
  for (const r of runs) {
    lines.push(`### ${r.ok ? 'Pass' : 'Fail'} · ${literal(r.era)} ${r.version ? literal(r.version) : ''}`, '');
    if (r.diagnostic) {
      const d = r.diagnostic;
      lines.push(`**${literal(d.code)}** ${literal(d.problem)}`, '', `Evidence: ${literal(d.evidence)}`, '', `Next: ${literal(d.action)}`, '');
      continue;
    }
    lines.push(`${r.tools.length} tools · ${r.coverage.covered}/${r.coverage.total} with passing examples · ${r.errors.length} errors · ${r.warnings.length} warnings`, '');
    if (r.inventory) lines.push(`${r.inventory.prompts.length} prompts · ${r.inventory.resources.length} resources · ${r.inventory.resourceTemplates.length} templates`, '');
    if (r.trace.fallback) lines.push(`Legacy fallback: ${literal(r.trace.fallback)}`, '');
    if (r.comparison === 'protocol') lines.push(`Compared with protocol ${literal(r.baselineVersion)}, not a release.`, '');
    const hints = r.diffs.flatMap(diff => diff.hints.map(h => `${diff.name}: ${h.from} → ${h.to}${h.passes.length ? ` (validated on copies: ${h.passes.join(', ')})` : ''}`));
    const findings = r.doctor?.findings.map(f => `${f.code}: ${f.advice} (${f.locations.length})`) ?? [];
    for (const [label, entries] of [['Errors', r.errors], ['Possible renames', hints], ['Warnings', r.warnings], ['Advisories', findings], ['Changes', r.changes]]) {
      if (!entries.length) continue;
      lines.push(`**${label}**`, '');
      for (const entry of entries.slice(0, 20)) lines.push(`- ${literal(entry)}`);
      if (entries.length > 20) lines.push(`- ${entries.length - 20} more; see the full report.`);
      lines.push('');
    }
  }
  let output = '';
  for (const line of lines) {
    if (Buffer.byteLength(output) + Buffer.byteLength(line) > 65000) return output + '\nSummary truncated. See full report.\n';
    output += line + '\n';
  }
  return output;
}

import { affected, causeSentence, commitLabel, lockCommit, rootCauses, type RootCause } from './causes.js';
import { compareLock, createLock, LOCK_FILE, readLock, type LockChange } from './lock.js';
import { loadPolicies, evaluatePolicies, type PolicyResult } from './policies.js';
import { compareProject, type ProjectDiff } from './project-diff.js';
import { analyzeProject, type ProjectAnalysis } from './project.js';
import { siblingAnomalies, type SiblingAnomaly } from './siblings.js';
import type { SupportNotice } from './support.js';

export const LIMITS = 'Static observations from source. They do not establish runtime access, and global middleware or infrastructure policy may not be evaluated.';

export interface CheckResult {
  /** `PASS` means no difference was observed, not that access is established. */
  status: 'PASS' | 'REVIEW_REQUIRED' | 'UNKNOWN';
  lock: { present: boolean; changes: LockChange[] };
  causes: RootCause[]; anomalies: SiblingAnomaly[]; support: SupportNotice[];
  diff?: ProjectDiff; policies: PolicyResult[]; limits: string;
}

/** Compare the working tree with `cress.lock`, a Git revision, or both. Reads only. */
export function checkProject(inputPath: string, base?: string): CheckResult {
  const locked = readLock(inputPath);
  if (!locked && base === undefined) throw new Error(`No ${LOCK_FILE} in ${inputPath}. Run \`cress lock ${inputPath}\` first, or pass --base <git-ref>.`);
  const policies = loadPolicies(inputPath);
  let after: ProjectAnalysis; let before: ProjectAnalysis | undefined; let diff: ProjectDiff | undefined;
  if (base === undefined) after = analyzeProject(inputPath);
  else ({ after, before, diff } = compareProject(inputPath, base));
  const current = createLock(after);
  const reference = locked ?? createLock(before!);
  const changes = compareLock(reference, current);
  const results = evaluatePolicies(policies, after, before);
  const review = (locked !== null && changes.length > 0) || results.some(r => r.status === 'REVIEW_REQUIRED');
  return {
    status: review ? 'REVIEW_REQUIRED' : after.support.some(n => n.level === 'none') ? 'UNKNOWN' : 'PASS',
    lock: { present: locked !== null, changes: locked ? changes : [] },
    causes: rootCauses(inputPath, base ?? lockCommit(inputPath), changes, current),
    anomalies: siblingAnomalies(after), support: after.support,
    ...(diff && { diff }), policies: results, limits: LIMITS,
  };
}

const route = (method: string, path: string | null) => `${method} ${path ?? '<unresolved>'}`;
const changeLine = (c: LockChange) => `${c.type} ${c.application} ${c.method === 'GLOBAL' ? 'GLOBAL' : route(c.method, c.path)}${c.previousPath !== undefined ? ` (was ${c.previousPath ?? '<unresolved>'})` : ''}${c.previousHandler ? ` (handler was ${c.previousHandler})` : ''}${c.guard ? ` ${c.guard.expression}` : ''} [${c.file}]`;
const headline: Record<CheckResult['status'], string> = { PASS: 'No differences that require review were observed.', REVIEW_REQUIRED: 'Review required.', UNKNOWN: 'Evidence unknown: part of this project was not read.' };

export function formatCheck(result: CheckResult): string {
  const lines = ['cress — authorization check', '', `${result.status}: ${headline[result.status]}`];
  for (const notice of result.support) lines.push('', `${notice.level === 'none' ? 'Not read' : 'Partially read'}: ${notice.framework ?? 'project'} ${notice.application}`, ...notice.reasons.map(r => `  ${r}`));
  if (result.lock.present) lines.push('', result.lock.changes.length ? `${result.lock.changes.length} difference(s) from ${LOCK_FILE}` : `No differences from ${LOCK_FILE}.`, ...[...new Set(result.lock.changes.map(c => `  ${changeLine(c)}`))]);
  if (result.causes.length) lines.push('', 'Root causes', ...result.causes.flatMap(c => [`  ${causeSentence(c)}`, `    ${commitLabel(c.commit)}`]));
  if (result.anomalies.length) lines.push('', 'Sibling routes: review required', ...result.anomalies.map(a => `  ${route(a.method, a.path)} does not declare ${a.expression}; ${a.declaring} of ${a.siblings} sibling routes under ${a.resource} do. [${a.source.file}:${a.source.line}]`));
  if (result.diff) lines.push('', `${result.diff.changes.length} change(s) against ${result.diff.base}`, ...result.diff.changes.map(c => `  ${c.type} ${c.framework} ${c.application} ${route(c.method, c.path)}`));
  lines.push('', `Policies: ${result.policies.length}`, ...result.policies.flatMap(r => [`${r.status} ${r.policy.framework} ${r.policy.method} ${r.policy.path}: ${r.reason}${r.missing.length ? ` Missing: ${r.missing.join(', ')}` : ''}`, ...r.evidence.map(d => `  ${d.expression} [${d.source.file}:${d.source.line}]`)]));
  lines.push('', LIMITS);
  return `${lines.join('\n')}\n`;
}

/** Source text is untrusted: keep it inside code spans, where Markdown and mentions are inert. */
const code = (text: string) => `\`${text.replace(/\s+/g, ' ').replaceAll('`', "'").replaceAll('|', '\\|').slice(0, 200) || ' '}\``;
export const COMMENT_MARKER = '<!-- cress-authorization-diff -->';

export function formatCheckMarkdown(result: CheckResult): string {
  const lines = [COMMENT_MARKER, '### Cress authorization diff', '', `**${headline[result.status]}**`];
  const section = (title: string, rows: string[]) => {
    if (!rows.length) return;
    lines.push('', `#### ${title}`, '', ...rows.slice(0, 50));
    if (rows.length > 50) lines.push(`- ${rows.length - 50} more not shown; run \`cress check\` locally.`);
  };
  section('Not fully read', result.support.map(n => `- ${n.level === 'none' ? 'Not read' : 'Partially read'}: ${code(n.application)} ${n.framework ?? ''}: ${n.reasons.slice(0, 3).map(code).join(', ')}`));
  section('Root causes', result.causes.map(c => `- ${c.global ? 'Global declaration' : 'Declaration'} ${code(c.expression)} ${c.direction === 'removed' ? 'removed from' : 'added in'} ${code(c.file)}: ${affected(c)} (${c.commit.state === 'committed' ? `${code(c.commit.hash)} ${code(c.commit.subject)}` : commitLabel(c.commit)})`));
  section(result.lock.present ? 'Differences from cress.lock' : 'Route changes', result.lock.present
    ? result.lock.changes.map(c => `- ${c.type} ${code(c.application)} ${c.method} ${code(c.path ?? '<unresolved>')}${c.guard ? ` ${code(c.guard.expression)}` : ''} in ${code(c.file)}`)
    : (result.diff?.changes ?? []).map(c => `- ${c.type} ${code(c.application)} ${c.method} ${code(c.path ?? '<unresolved>')}`));
  section('Sibling routes: review required', result.anomalies.map(a => `- ${a.method} ${code(a.path)} does not declare ${code(a.expression)}; ${a.declaring} of ${a.siblings} sibling routes do.`));
  section('Policies', result.policies.map(r => `- ${r.status} ${r.policy.method} ${code(r.policy.path)}`));
  lines.push('', `_${LIMITS}_`);
  return `${lines.join('\n')}\n`;
}

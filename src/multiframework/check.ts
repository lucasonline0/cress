import { affected, causeSentence, commitLabel, committedLock, lockCommit, rootCauses, type RootCause } from './causes.js';
import { compareLock, createLock, LOCK_FILE, readLock, serializeLock, type Lock, type LockChange } from './lock.js';
import { REDACTED } from './redact.js';
import { loadPolicies, evaluatePolicies, type PolicyResult } from './policies.js';
import { compareProject, type ProjectDiff } from './project-diff.js';
import { analyzeProject, type ProjectAnalysis } from './project.js';
import { siblingAnomalies, type SiblingAnomaly } from './siblings.js';
import type { SupportNotice } from './support.js';

export const LIMITS = 'Static observations from source. They do not establish runtime access, and global middleware or infrastructure policy may not be evaluated.';

/**
 * The lock keeps redacted text only, so a change inside a literal is found by reading the source of the
 * commit that wrote the lock and comparing in memory. Nothing derived from a literal is stored.
 */
function redactedChanges(inputPath: string, locked: Lock): { changes: LockChange[]; note: string | null } {
  const guards = [...locked.routes.flatMap(r => r.guards), ...locked.global];
  if (!guards.some(g => g.expression.includes(REDACTED))) return { changes: [], note: null };
  const unchecked = { changes: [], note: `Changes inside redacted arguments could not be checked: no commit holds this ${LOCK_FILE} to compare with.` };
  try {
    const commit = lockCommit(inputPath);
    if (!commit || committedLock(inputPath, commit) !== serializeLock(locked)) return unchecked;
    const { before, after, diff } = compareProject(inputPath, commit);
    const changes: LockChange[] = [];
    for (const change of diff.changes) {
      if (change.type !== 'DECLARATION_MODIFIED' || change.before?.expression !== change.after?.expression) continue;
      const route = after.routes.find(r => r.framework === change.framework && r.application === change.application && r.method === change.method && r.path === change.path)
        ?? before.routes.find(r => r.framework === change.framework && r.application === change.application && r.method === change.method && r.path === change.path);
      const file = change.after!.source.file;
      changes.push({ type: 'REDACTED_ARGUMENT_CHANGED', application: change.application, framework: change.framework, method: change.method, path: change.path, handler: route?.handler ?? '', file,
        guard: { expression: change.after!.expression!, kind: change.declarationKind ?? 'declaration', scope: 'handler', file } });
    }
    return { changes, note: `Redacted arguments are compared with the commit that wrote ${LOCK_FILE} (${commit.slice(0, 7)}). A change committed together with the lock is not detected.` };
  } catch { return unchecked; }
}

export interface CheckResult {
  /** `PASS` means no difference was observed, not that access is established. */
  status: 'PASS' | 'REVIEW_REQUIRED' | 'UNKNOWN';
  lock: { present: boolean; changes: LockChange[] };
  causes: RootCause[]; anomalies: SiblingAnomaly[]; support: SupportNotice[];
  diff?: ProjectDiff; policies: PolicyResult[]; limits: string;
  /** What could not be compared because of redaction, or how it was. */
  redaction: string | null;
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
  const hidden = locked && base === undefined ? redactedChanges(inputPath, locked) : { changes: [], note: null };
  const changes = [...compareLock(reference, current), ...hidden.changes];
  const results = evaluatePolicies(policies, after, before);
  const review = (locked !== null && changes.length > 0) || results.some(r => r.status === 'REVIEW_REQUIRED');
  return {
    status: review ? 'REVIEW_REQUIRED' : after.support.some(n => n.level === 'none') ? 'UNKNOWN' : 'PASS',
    lock: { present: locked !== null, changes: locked ? changes : [] },
    causes: rootCauses(inputPath, base ?? lockCommit(inputPath), changes, current),
    anomalies: siblingAnomalies(after), support: after.support,
    ...(diff && { diff }), policies: results, limits: LIMITS, redaction: hidden.note,
  };
}

export interface LockStatus {
  present: boolean;
  /** Why an existing lock could not be compared. */
  error?: string;
  changes: LockChange[]; causes: RootCause[]; anomalies: SiblingAnomaly[]; support: SupportNotice[]; routes: number; limits: string;
  redaction?: string | null;
}
/** Everything the lock views need, including when there is no lock yet. Reads only. */
export function lockStatus(inputPath: string): LockStatus {
  const analysis = analyzeProject(inputPath); const current = createLock(analysis);
  const status: LockStatus = { present: false, changes: [], causes: [], anomalies: siblingAnomalies(analysis), support: analysis.support, routes: analysis.routes.length, limits: LIMITS };
  try {
    const locked = readLock(inputPath);
    if (!locked) return status;
    const hidden = redactedChanges(inputPath, locked);
    const changes = [...compareLock(locked, current), ...hidden.changes];
    return { ...status, present: true, redaction: hidden.note, changes, causes: rootCauses(inputPath, lockCommit(inputPath), changes, current) };
  } catch (error) { return { ...status, present: true, error: error instanceof Error ? error.message : String(error) }; }
}

const route = (method: string, path: string | null) => `${method} ${path ?? '<unresolved>'}`;
const changeLine = (c: LockChange) => `${c.type} ${c.application} ${c.method === 'GLOBAL' ? 'GLOBAL' : route(c.method, c.path)}${c.previousPath !== undefined ? ` (was ${c.previousPath ?? '<unresolved>'})` : ''}${c.previousHandler ? ` (handler was ${c.previousHandler})` : ''}${c.guard ? ` ${c.guard.expression}` : ''} [${c.file}]`;
const headline: Record<CheckResult['status'], string> = { PASS: 'No differences that require review were observed.', REVIEW_REQUIRED: 'Review required.', UNKNOWN: 'Evidence unknown: part of this project was not read.' };

/** A passing exit code must not read as "nothing to look at" when something below asks for review. */
function summary(result: CheckResult): string {
  if (result.status !== 'PASS') return headline[result.status];
  const pending = [
    result.diff?.changes.length && `${result.diff.changes.length} change(s) against the base need reading`,
    result.anomalies.length && `${result.anomalies.length} sibling difference(s) need reading`,
  ].filter(Boolean);
  return pending.length ? `No lock or policy divergence, but ${pending.join(' and ')}.` : headline.PASS;
}

export function formatCheck(result: CheckResult): string {
  const lines = ['cress — authorization check', '', `${result.status}: ${summary(result)}`];
  for (const notice of result.support) lines.push('', `${notice.level === 'none' ? 'Not read' : 'Partially read'}: ${notice.framework ?? 'project'} ${notice.application}`, ...notice.reasons.map(r => `  ${r}`));
  if (result.lock.present) lines.push('', result.lock.changes.length ? `${result.lock.changes.length} difference(s) from ${LOCK_FILE}` : `No differences from ${LOCK_FILE}.`, ...[...new Set(result.lock.changes.map(c => `  ${changeLine(c)}`))]);
  if (result.causes.length) lines.push('', 'Root causes', ...result.causes.flatMap(c => [`  ${causeSentence(c)}`, `    ${commitLabel(c.commit)}`]));
  if (result.anomalies.length) lines.push('', 'Sibling routes: review required', ...result.anomalies.map(a => `  ${route(a.method, a.path)} does not declare ${a.expression}; ${a.declaring} of ${a.siblings} sibling routes under ${a.resource} do. [${a.source.file}:${a.source.line}]`));
  if (result.diff) lines.push('', `${result.diff.changes.length} change(s) against ${result.diff.base}`, ...result.diff.changes.map(c => `  ${c.type} ${c.framework} ${c.application} ${route(c.method, c.path)}`));
  lines.push('', `Policies: ${result.policies.length}`, ...result.policies.flatMap(r => [`${r.status} ${r.policy.framework} ${r.policy.method} ${r.policy.path}: ${r.reason}${r.missing.length ? ` Missing: ${r.missing.join(', ')}` : ''}`, ...r.evidence.map(d => `  ${d.expression} [${d.source.file}:${d.source.line}]`)]));
  if (result.redaction) lines.push('', result.redaction);
  lines.push('', LIMITS);
  return `${lines.join('\n')}\n`;
}

/** Source text is untrusted: keep it inside code spans, where Markdown and mentions are inert. */
const code = (text: string) => `\`${text.replace(/\s+/g, ' ').replaceAll('`', "'").replaceAll('|', '\\|').slice(0, 200) || ' '}\``;
export const COMMENT_MARKER = '<!-- cress-authorization-diff -->';

export function formatCheckMarkdown(result: CheckResult): string {
  const lines = [COMMENT_MARKER, '### Cress authorization diff', '', `**${summary(result)}**`];
  const section = (title: string, rows: string[]) => {
    if (!rows.length) return;
    lines.push('', `#### ${title}`, '', ...rows.slice(0, 50));
    if (rows.length > 50) lines.push(`- ${rows.length - 50} more not shown; run \`cress check\` locally.`);
  };
  section('Not fully read', result.support.map(n => `- ${n.level === 'none' ? 'Not read' : 'Partially read'}: ${code(n.application)} ${n.framework ?? ''}: ${n.reasons.slice(0, 3).map(code).join(', ')}`));
  section('Root causes', result.causes.map(c => `- ${c.global ? 'Global declaration' : 'Declaration'} ${code(c.expression)} ${c.direction === 'removed' ? 'removed from' : 'added in'} ${code(c.file)}: ${affected(c)} (${c.commit.state === 'committed' ? `${code(c.commit.hash)} ${code(c.commit.subject)}` : commitLabel(c.commit)})`));
  section('Differences from cress.lock', result.lock.changes.map(c => `- ${c.type} ${code(c.application)} ${c.method} ${code(c.path ?? '<unresolved>')}${c.guard ? ` ${code(c.guard.expression)}` : ''} in ${code(c.file)}`));
  section('Changes against the base', (result.diff?.changes ?? []).map(c => `- ${c.type} ${code(c.application)} ${c.method} ${code(c.path ?? '<unresolved>')}${c.before?.expression && c.method !== 'GLOBAL' && c.type.startsWith('DECLARATION') ? ` ${code(c.before.expression)}` : ''}`));
  section('Sibling routes: review required', result.anomalies.map(a => `- ${a.method} ${code(a.path)} does not declare ${code(a.expression)}; ${a.declaring} of ${a.siblings} sibling routes do.`));
  section('Policies', result.policies.map(r => `- ${r.status} ${r.policy.method} ${code(r.policy.path)}`));
  if (result.redaction) lines.push('', `_${result.redaction}_`);
  lines.push('', `_${LIMITS}_`);
  return `${lines.join('\n')}\n`;
}

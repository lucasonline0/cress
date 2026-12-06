import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { affected, causeSentence, commitLabel, committedFile, committedLock, lockCommit, rootCauses, type RootCause } from './causes.js';
import { compareLock, createLock, LOCK_FILE, parseLock, readLock, serializeLock, type Lock, type LockChange } from './lock.js';
import { REDACTED } from './redact.js';
import { APPROVALS_FILE, applyApprovals, findRemovals, parseApprovals, readApprovals, type Removal } from './gate.js';
import { DEFAULT_OPT_OUTS } from './opt-outs.js';
import { loadPolicies, parseOptOuts, parsePolicies, readConfigFile, evaluatePolicies, type PolicyResult } from './policies.js';
import { compareProject, type ProjectDiff } from './project-diff.js';
import { analyzeProject, type ProjectAnalysis } from './project.js';
import { siblingAnomalies, type SiblingAnomaly } from './siblings.js';
import type { SupportNotice } from './support.js';

export const LIMITS = 'Static observations from source. They do not establish runtime access, and global middleware or infrastructure policy may not be evaluated. Cress reads source and does not run it: a protection that stays written but stops applying, a changed import of a guard and a changed guard body are not detected.';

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

/** The base is read at the physical path, so a directory turned into a link would compare against nothing. */
function refuseLinkedDirectory(inputPath: string): void {
  for (let current = path.resolve(inputPath); !existsSync(path.join(current, '.git')) && current !== path.dirname(current); current = path.dirname(current)) {
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Cannot compare through a symbolic link: ${current}. Pass the real directory.`);
  }
}

export interface CheckResult {
  /** `PASS` means nothing requires review, not that access is established. Anything else exits 3. */
  status: 'PASS' | 'REVIEW_REQUIRED' | 'UNKNOWN';
  lock: { present: boolean; changes: LockChange[] };
  causes: RootCause[]; anomalies: SiblingAnomaly[]; support: SupportNotice[];
  diff?: ProjectDiff; policies: PolicyResult[]; limits: string;
  /** What could not be compared because of redaction, or how it was. */
  redaction: string | null;
  /** Declarations the base had and this change no longer shows. Empty without a base. */
  removals: Removal[];
}

/** Compare the working tree with `cress.lock`, a Git revision, or both. Reads only. */
export function checkProject(inputPath: string, base?: string): CheckResult {
  if (base !== undefined) refuseLinkedDirectory(inputPath);
  const locked = readLock(inputPath);
  if (!locked && base === undefined) throw new Error(`No ${LOCK_FILE} in ${inputPath}. Run \`cress lock ${inputPath}\` first, or pass --base <git-ref>.`);
  let policies = loadPolicies(inputPath);
  let after: ProjectAnalysis; let before: ProjectAnalysis | undefined; let diff: ProjectDiff | undefined;
  if (base === undefined) after = analyzeProject(inputPath);
  else ({ after, before, diff } = compareProject(inputPath, base));
  const current = createLock(after);
  const reference = locked ?? createLock(before!);
  const hidden = locked && base === undefined ? redactedChanges(inputPath, locked) : { changes: [], note: null };
  const changes = [...compareLock(reference, current), ...hidden.changes];
  let removals: Removal[] = [];
  if (base !== undefined) {
    const baseLock = committedFile(inputPath, base, LOCK_FILE);
    const baseApprovals = committedFile(inputPath, base, APPROVALS_FILE);
    const basePolicies = committedFile(inputPath, base, '.cress.json');
    const optOuts = [...new Set([...DEFAULT_OPT_OUTS, ...[basePolicies, readConfigFile(inputPath)].flatMap(c => c === null ? [] : parseOptOuts(c))])];
    removals = applyApprovals(findRemovals(before!, after, baseLock === null ? null : parseLock(baseLock), optOuts), readApprovals(inputPath), baseApprovals === null ? [] : parseApprovals(baseApprovals));
    // A change cannot drop the policy it would violate.
    const known = new Set(policies.map(p => JSON.stringify(p)));
    if (basePolicies !== null) policies = [...policies, ...parsePolicies(basePolicies).filter(p => !known.has(JSON.stringify(p)))];
  }
  const results = evaluatePolicies(policies, after, before);
  const review = (locked !== null && changes.length > 0) || removals.some(r => !r.approval) || results.some(r => r.status === 'REVIEW_REQUIRED');
  const unknown = after.support.some(n => n.level === 'none') || results.some(r => r.status === 'UNKNOWN');
  return {
    status: review ? 'REVIEW_REQUIRED' : unknown ? 'UNKNOWN' : 'PASS',
    lock: { present: locked !== null, changes: locked ? changes : [] },
    causes: rootCauses(inputPath, base ?? lockCommit(inputPath), changes, current),
    anomalies: siblingAnomalies(after), support: after.support,
    ...(diff && { diff }), policies: results, limits: LIMITS, redaction: hidden.note, removals,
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
const headline: Record<CheckResult['status'], string> = { PASS: 'No differences that require review were observed.', REVIEW_REQUIRED: 'Review required.', UNKNOWN: 'Evidence unknown: part of this project or an expected declaration could not be established.' };

/** A passing exit code must not read as "nothing to look at" when something below asks for review. */
function summary(result: CheckResult): string {
  if (result.status !== 'PASS') return headline[result.status];
  const partly = result.support.length ? 'In what was read, ' : '';
  const pending = [
    result.removals.length && `${result.removals.length} approved removal(s) need reading`,
    result.diff?.changes.length && `${result.diff.changes.length} change(s) against the base need reading`,
    result.anomalies.length && `${result.anomalies.length} sibling difference(s) need reading`,
  ].filter(Boolean);
  if (pending.length) return `${partly}${partly ? 'no' : 'No'} lock or policy divergence, but ${pending.join(' and ')}.`;
  return partly ? 'In what was read, no differences that require review were observed. Parts of this project were not read.' : headline.PASS;
}

export function formatCheck(result: CheckResult): string {
  const lines = ['cress — authorization check', '', `${result.status}${result.status === 'PASS' && result.support.length ? ' (partially read)' : ''}: ${summary(result)}`];
  for (const notice of result.support) lines.push('', `${notice.level === 'none' ? 'Not read' : 'Partially read'}: ${notice.framework ?? 'project'} ${notice.application}`, ...notice.reasons.map(r => `  ${r}`));
  if (result.lock.present) lines.push('', result.lock.changes.length ? `${result.lock.changes.length} difference(s) from ${LOCK_FILE}` : `No differences from ${LOCK_FILE}.`, ...[...new Set(result.lock.changes.map(c => `  ${changeLine(c)}`))]);
  if (result.removals.length) lines.push('', 'Removed against the base', ...result.removals.map(r => `  ${r.id} ${r.type} ${route(r.method, r.path)} ${r.declaration} [${r.file}] ${r.approval ? `approved: ${r.approval.reason.replace(/\s+/g, ' ')}` : 'not approved'}`));
  if (result.removals.some(r => !r.approval)) lines.push(`  Approve with: cress approve <path> --base <ref> --id <id> --reason "<why>". Entries are written to ${APPROVALS_FILE}.`);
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
const SECTION_BUDGET = 8_000;

export function formatCheckMarkdown(result: CheckResult): string {
  const lines = [COMMENT_MARKER, '### Cress authorization diff', '', `**${result.status === 'PASS' && result.support.length ? 'Partially read. ' : ''}${summary(result)}**`];
  const section = (title: string, rows: string[]) => {
    if (!rows.length) return;
    // GitHub refuses comments over 65536 characters: every section gets its own share, so none hides another.
    const shown: string[] = []; let size = 0;
    for (const row of rows.slice(0, 50)) { size += row.length + 1; if (size > SECTION_BUDGET) break; shown.push(row); }
    lines.push('', `#### ${title}`, '', ...shown);
    if (rows.length > shown.length) lines.push(`- ${rows.length - shown.length} more not shown; run \`cress check\` locally.`);
  };
  section('Not fully read', result.support.map(n => `- ${n.level === 'none' ? 'Not read' : 'Partially read'}: ${code(n.application)} ${n.framework ? code(n.framework) : ''}: ${n.reasons.slice(0, 3).map(code).join(', ')}`));
  section('Removed against the base', [...result.removals].sort((a, b) => Number(!!a.approval) - Number(!!b.approval)).map(r => `- ${code(r.id)} ${r.type} ${code(r.method)} ${code(r.path ?? '<unresolved>')} ${r.declaration ? code(r.declaration) : ''} in ${code(r.file)}: ${r.approval ? `approved, ${code(r.approval.reason)}` : '**not approved**'}`));
  section('Root causes', result.causes.map(c => `- ${c.global ? 'Global declaration' : 'Declaration'} ${code(c.expression)} ${c.direction === 'removed' ? 'removed from' : 'added in'} ${code(c.file)}: ${affected(c)} (${c.commit.state === 'committed' ? `${code(c.commit.hash)} ${code(c.commit.subject)}` : commitLabel(c.commit)})`));
  section('Differences from cress.lock', result.lock.changes.map(c => `- ${c.type} ${code(c.application)} ${code(c.method)} ${code(c.path ?? '<unresolved>')}${c.guard ? ` ${code(c.guard.expression)}` : ''} in ${code(c.file)}`));
  section('Changes against the base', (result.diff?.changes ?? []).map(c => `- ${c.type} ${code(c.application)} ${code(c.method)} ${code(c.path ?? '<unresolved>')}${c.before?.expression && c.method !== 'GLOBAL' && c.type.startsWith('DECLARATION') ? ` ${code(c.before.expression)}` : ''}`));
  section('Sibling routes: review required', result.anomalies.map(a => `- ${code(a.method)} ${code(a.path)} does not declare ${code(a.expression)}; ${a.declaring} of ${a.siblings} sibling routes do.`));
  section('Policies', result.policies.map(r => `- ${r.status} ${code(r.policy.method)} ${code(r.policy.path)}`));
  if (result.redaction) lines.push('', `_${result.redaction}_`);
  lines.push('', `_${LIMITS}_`);
  return `${lines.join('\n')}\n`;
}

import { REDACTED } from './redact.js';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Lock, LockChange } from './lock.js';
import { LOCK_FILE } from './lock.js';

export type Commit = { state: 'committed'; hash: string; subject: string } | { state: 'uncommitted' } | { state: 'unavailable' };
export interface CauseRoute { method: string; path: string | null }
export interface RootCause {
  direction: 'removed' | 'added'; expression: string; application: string; framework: string; file: string;
  /** The declaration is registered for the whole application. */
  global: boolean;
  /** False when the registration limits itself to routes Cress does not match, so no count is claimed. */
  scopeKnown: boolean; routes: CauseRoute[]; commit: Commit;
}

function git(root: string, ...args: string[]): string | null {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

/** The newest commit after `since` that changed how often the expression appears; never a guess. */
function commitFor(root: string, since: string | null, file: string, expression: string, direction: RootCause['direction']): Commit {
  // Observed expressions are whitespace-collapsed and may be truncated, so the file is compared the same way.
  const needle = expression.replace(/…$/, '').replace(/\s+/g, ' ');
  // A redacted literal matches whatever stood there. The match happens in memory and nothing of it is kept.
  const pattern = new RegExp(needle.split(REDACTED).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^"\'`\\n]*?'), 'g');
  const occurrences = (text: string) => text.match(pattern)?.length ?? 0;
  const count = (revision: string) => occurrences((git(root, 'show', `${revision}:./${file}`) ?? '').replace(/\s+/g, ' '));
  const matches = (after: number, before: number) => direction === 'removed' ? after < before : after > before;
  if (git(root, 'rev-parse', '--git-dir') === null) return { state: 'unavailable' };
  let working = '';
  try { working = readFileSync(path.join(root, file), 'utf8').replace(/\s+/g, ' '); } catch { /* A deleted file holds no occurrences. */ }
  if (matches(occurrences(working), count('HEAD'))) return { state: 'uncommitted' };
  if (!since) return { state: 'unavailable' };
  const log = git(root, 'log', '-n50', '--format=%h%x00%s', `${since}..HEAD`, '--', file) ?? '';
  for (const entry of log.split('\n').filter(Boolean)) {
    const [hash, subject] = entry.split('\0');
    if (hash && matches(count(hash), count(`${hash}^`))) return { state: 'committed', hash, subject: subject ?? '' };
  }
  return { state: 'unavailable' };
}

/** The reference point of a lock: the commit that last wrote it. */
export function lockCommit(root: string): string | null {
  return git(root, 'log', '-n1', '--format=%H', '--', LOCK_FILE)?.trim() || null;
}

/** cress.lock as it was committed, or null. */
export const committedLock = (root: string, revision: string): string | null => committedFile(root, revision, LOCK_FILE);
/** A project file at a revision that the caller has already resolved, or null when it did not exist. */
export const committedFile = (root: string, revision: string, file: string): string | null => git(root, 'show', `${revision}:./${file}`);

/** Group declaration changes that share one origin, so one edit reads as one finding. */
export function rootCauses(root: string, since: string | null, changes: LockChange[], current: Lock): RootCause[] {
  const groups = new Map<string, RootCause>();
  for (const change of changes) {
    if (!change.guard || (change.type !== 'GUARD_ADDED' && change.type !== 'GUARD_REMOVED')) continue;
    const direction = change.type === 'GUARD_REMOVED' ? 'removed' : 'added';
    const { expression, file } = change.guard;
    const key = JSON.stringify([direction, expression, change.application, change.framework, file]);
    const cause = groups.get(key) ?? { direction, expression, application: change.application, framework: change.framework, file, global: false, scopeKnown: true, routes: [], commit: { state: 'unavailable' } as Commit };
    if (change.method === 'GLOBAL') {
      cause.global = true;
      if (!/^(?:APP_GUARD|useGlobalGuards)$/.test(change.guard.kind)) cause.scopeKnown = false;
    } else if (!cause.routes.some(r => r.method === change.method && r.path === change.path)) cause.routes.push({ method: change.method, path: change.path });
    groups.set(key, cause);
  }
  return [...groups.values()].map(cause => {
    // A global declaration without per-route entries covers the application's routes by registration.
    if (cause.global && cause.scopeKnown && !cause.routes.length) cause.routes = current.routes.filter(r => r.application === cause.application && r.framework === cause.framework).map(r => ({ method: r.method, path: r.path }));
    return { ...cause, commit: commitFor(root, since, cause.file, cause.expression, cause.direction) };
  }).sort((a, b) => Number(a.direction === 'added') - Number(b.direction === 'added') || b.routes.length - a.routes.length || a.expression.localeCompare(b.expression));
}

export function causeSentence(cause: RootCause): string {
  const expression = cause.expression.length > 90 ? `${cause.expression.slice(0, 87)}…` : cause.expression;
  return `${cause.global ? 'Global declaration' : 'Declaration'} ${expression} ${cause.direction === 'removed' ? 'removed from' : 'added in'} ${cause.file}: ${affected(cause)}`;
}
export function commitLabel(commit: Commit): string {
  if (commit.state === 'committed') return `commit ${commit.hash} ${commit.subject}`;
  return commit.state === 'uncommitted' ? 'uncommitted change in the working tree' : 'commit unavailable';
}
export function affected(cause: RootCause): string {
  if (!cause.scopeKnown) return 'affected routes unavailable';
  return `${cause.routes.length} route${cause.routes.length === 1 ? '' : 's'} affected`;
}

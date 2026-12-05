import { spawnSync } from 'node:child_process';
import type { Lock, LockChange } from './lock.js';
import { LOCK_FILE } from './lock.js';

export type Commit = { state: 'committed'; hash: string; subject: string } | { state: 'uncommitted' } | { state: 'unavailable' };
export interface CauseRoute { method: string; path: string | null }
export interface RootCause {
  direction: 'removed' | 'added'; expression: string; application: string; framework: string; file: string;
  /** The declaration is registered for the whole application. */
  global: boolean; routes: CauseRoute[]; commit: Commit;
}

function git(root: string, ...args: string[]): string | null {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

/** The commit that last changed this expression after `since`; never a guess. */
function commitFor(root: string, since: string | null, file: string, expression: string, direction: RootCause['direction']): Commit {
  const head = git(root, 'show', `HEAD:./${file}`);
  if (head === null && git(root, 'rev-parse', '--git-dir') === null) return { state: 'unavailable' };
  const working = git(root, 'diff', '--quiet', 'HEAD', '--', file) === null;
  const inHead = head?.includes(expression) ?? false;
  // Removed but still committed, or added and not yet committed: the change is only in the working tree.
  if (working && (direction === 'removed' ? inHead : !inHead)) return { state: 'uncommitted' };
  if (!since) return { state: 'unavailable' };
  const log = git(root, 'log', '-n1', '--format=%h%x00%s', `-S${expression}`, `${since}..HEAD`, '--', file);
  const [hash, subject] = log?.trim().split('\0') ?? [];
  return hash ? { state: 'committed', hash, subject: subject ?? '' } : { state: 'unavailable' };
}

/** The reference point of a lock: the commit that last wrote it. */
export function lockCommit(root: string): string | null {
  return git(root, 'log', '-n1', '--format=%H', '--', LOCK_FILE)?.trim() || null;
}

/** Group declaration changes that share one origin, so one edit reads as one finding. */
export function rootCauses(root: string, since: string | null, changes: LockChange[], current: Lock): RootCause[] {
  const groups = new Map<string, RootCause>();
  for (const change of changes) {
    if (!change.guard || (change.type !== 'GUARD_ADDED' && change.type !== 'GUARD_REMOVED')) continue;
    const direction = change.type === 'GUARD_REMOVED' ? 'removed' : 'added';
    const { expression, file } = change.guard;
    const key = JSON.stringify([direction, expression, change.application, change.framework, file]);
    const cause = groups.get(key) ?? { direction, expression, application: change.application, framework: change.framework, file, global: false, routes: [], commit: { state: 'unavailable' } as Commit };
    if (change.method === 'GLOBAL') cause.global = true;
    else cause.routes.push({ method: change.method, path: change.path });
    groups.set(key, cause);
  }
  return [...groups.values()].map(cause => {
    // A global declaration without per-route entries covers the application's routes by registration.
    if (cause.global && !cause.routes.length) cause.routes = current.routes.filter(r => r.application === cause.application && r.framework === cause.framework).map(r => ({ method: r.method, path: r.path }));
    return { ...cause, commit: commitFor(root, since, cause.file, cause.expression, cause.direction) };
  }).sort((a, b) => Number(a.direction === 'added') - Number(b.direction === 'added') || b.routes.length - a.routes.length || a.expression.localeCompare(b.expression));
}

export function causeSentence(cause: RootCause): string {
  const count = `${cause.routes.length} route${cause.routes.length === 1 ? '' : 's'} affected`;
  return `${cause.global ? 'Global declaration' : 'Declaration'} ${cause.expression} ${cause.direction === 'removed' ? 'removed from' : 'added in'} ${cause.file}: ${count}`;
}
export function commitLabel(commit: Commit): string {
  if (commit.state === 'committed') return `commit ${commit.hash} ${commit.subject}`;
  return commit.state === 'uncommitted' ? 'uncommitted change in the working tree' : 'commit unavailable';
}

import { isFramework } from './catalog.js';
import { isMethod } from './project.js';
import { unrelatedToAccess } from './noise.js';
import { closeSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ProjectAnalysis, ProjectDeclaration } from './project.js';

export const LOCK_FILE = 'cress.lock';
export const LOCK_VERSION = 1;

export interface LockGuard { expression: string; kind: string; scope: string; file: string }
export interface LockRoute { application: string; framework: string; method: string; path: string | null; handler: string; file: string; guards: LockGuard[] }
export interface LockGlobal extends LockGuard { application: string; framework: string }
export interface LockApplication { application: string; framework: string; coverage: 'read' | 'partial' | 'none' }
export interface Lock { lockVersion: typeof LOCK_VERSION; applications: LockApplication[]; routes: LockRoute[]; global: LockGlobal[] }

export interface LockChange {
  type: 'ROUTE_ADDED' | 'ROUTE_REMOVED' | 'ROUTE_MOVED' | 'HANDLER_CHANGED' | 'GUARD_ADDED' | 'GUARD_REMOVED' | 'REDACTED_ARGUMENT_CHANGED' | 'GUARDS_REORDERED';
  application: string; framework: string; method: string; path: string | null; handler: string; file: string;
  previousPath?: string | null; previousHandler?: string; guard?: LockGuard;
}

/** Code-unit order: `localeCompare` would depend on the machine that writes the lock. */
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sorted = <T>(items: T[]) => [...items].sort((a, b) => order(JSON.stringify(a), JSON.stringify(b)));
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const guardOf = (d: ProjectDeclaration): LockGuard => ({ expression: flat(d.expression ?? '<unresolved>'), kind: d.kind, scope: d.scope, file: d.source.file });

/** `text` is replaced only to compare two sources in memory; a lock that is written always uses the redacted expression. */
export function createLock(analysis: ProjectAnalysis, text: (declaration: ProjectDeclaration) => string | null = d => d.expression): Lock {
  const guard = (d: ProjectDeclaration) => guardOf({ ...d, expression: text(d) });
  return {
    lockVersion: LOCK_VERSION,
    applications: sorted(analysis.applications.map(app => ({
      application: app.root, framework: app.framework,
      coverage: analysis.support.find(n => n.application === app.root && n.framework === app.framework && !n.routesRead)?.level ?? 'read' as const,
    }))),
    routes: sorted(analysis.routes.map(route => ({
      application: route.application, framework: route.framework, method: route.method, path: route.path,
      handler: flat(route.handler), file: route.source.file, guards: route.declarations.filter(d => !unrelatedToAccess(d)).map(guard),
    }))),
    global: sorted(analysis.globalDeclarations.filter(item => !unrelatedToAccess(item.declaration)).map(item => ({ application: item.application, framework: item.framework, ...guard(item.declaration) }))),
  };
}

export const serializeLock = (lock: Lock): string => `${JSON.stringify(lock, null, 2)}\n`;

const isText = (value: unknown): value is string => typeof value === 'string';
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hasText = (value: unknown, ...keys: string[]) => isObject(value) && keys.every(key => isText(value[key]));
const isGuard = (value: unknown) => hasText(value, 'expression', 'kind', 'scope', 'file');

export function parseLock(text: string): Lock {
  const rewrite = 'Review the project, then run `cress lock <path>` to write a new lock.';
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error(`${LOCK_FILE} is not valid JSON. ${rewrite}`); }
  const version = isObject(value) ? value.lockVersion : undefined;
  if (typeof version === 'number' && version > LOCK_VERSION) throw new Error(`${LOCK_FILE} was written by a newer version of Cress (lockVersion ${version}). Update Cress.`);
  if (version !== LOCK_VERSION) throw new Error(`${LOCK_FILE} uses an older format. ${rewrite}`);
  const lock = value as unknown as Lock;
  const valid = Array.isArray(lock.applications) && lock.applications.every(a => hasText(a, 'application', 'framework', 'coverage') && isFramework(a.framework))
    && Array.isArray(lock.global) && lock.global.every(g => isGuard(g) && hasText(g, 'application', 'framework') && isFramework(g.framework))
    && Array.isArray(lock.routes) && lock.routes.every(r => hasText(r, 'application', 'framework', 'method', 'handler', 'file') && isFramework(r.framework) && isMethod(r.method)
      && (r.path === null || isText(r.path)) && Array.isArray(r.guards) && r.guards.every(isGuard));
  if (!valid) throw new Error(`${LOCK_FILE} is not a valid lock. ${rewrite}`);
  return lock;
}

function lockPath(root: string): string { return path.join(path.resolve(root), LOCK_FILE); }
function refuseLink(file: string): boolean {
  try {
    if (!lstatSync(file).isFile()) throw new Error(`${LOCK_FILE} must be a regular file, not a link or directory.`);
    return true;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}
export function readLock(root: string): Lock | null {
  const file = lockPath(root);
  return refuseLink(file) ? parseLock(readFileSync(file, 'utf8')) : null;
}
/** The only write Cress makes for the lock; callers must run it on an explicit request. */
export function writeLock(root: string, lock: Lock): string {
  const file = lockPath(root); refuseLink(file);
  const temporary = `${file}.${randomUUID()}.tmp`;
  const descriptor = openSync(temporary, 'wx', 0o644);
  try {
    try { writeFileSync(descriptor, serializeLock(lock), 'utf8'); } finally { closeSync(descriptor); }
    renameSync(temporary, file);
  } finally {
    try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return file;
}

const identity = (r: LockRoute) => JSON.stringify([r.application, r.framework, r.method, r.path, r.path === null ? [r.file, r.handler] : null]);
const guardKey = (g: LockGuard) => JSON.stringify([g.expression, g.kind, g.scope]);
const about = (r: LockRoute) => ({ application: r.application, framework: r.framework, method: r.method, path: r.path, handler: r.handler, file: r.file });
const anonymous = /^(?:inline handler|closure)$/;

/** Items of `from` that have no counterpart left in `other`, counting repetitions. */
function missing<T>(from: T[], other: T[], key: (item: T) => string): T[] {
  const available = new Map<string, number>();
  for (const item of other) available.set(key(item), (available.get(key(item)) ?? 0) + 1);
  return from.filter(item => { const left = available.get(key(item)) ?? 0; if (left) available.set(key(item), left - 1); return !left; });
}

function compareRoute(before: LockRoute, after: LockRoute): LockChange[] {
  const changes: LockChange[] = [];
  for (const guard of missing(before.guards, after.guards, guardKey)) changes.push({ type: 'GUARD_REMOVED', ...about(after), guard });
  for (const guard of missing(after.guards, before.guards, guardKey)) changes.push({ type: 'GUARD_ADDED', ...about(after), guard });
  if (!changes.length && before.guards.map(guardKey).join() !== after.guards.map(guardKey).join()) changes.push({ type: 'GUARDS_REORDERED', ...about(after) });
  if (before.handler !== after.handler) changes.push({ type: 'HANDLER_CHANGED', ...about(after), previousHandler: before.handler });
  return changes;
}

export function compareLock(locked: Lock, current: Lock): LockChange[] {
  const changes: LockChange[] = [];
  // Identical routes cancel first, so repeated identities that did not change stay quiet.
  const exact = (r: LockRoute) => JSON.stringify([identity(r), r.handler, r.guards.map(guardKey)]);
  const before = missing(locked.routes, current.routes, exact);
  const after = missing(current.routes, locked.routes, exact);
  const unpaired: LockRoute[] = [];
  for (const old of before) {
    const same = after.filter(r => identity(r) === identity(old));
    const match = same.find(r => r.handler === old.handler) ?? same[0];
    if (!match) { unpaired.push(old); continue; }
    after.splice(after.indexOf(match), 1);
    changes.push(...compareRoute(old, match));
  }
  for (const old of unpaired) {
    // A moved route keeps its method, application and handler; anonymous handlers also need identical guards.
    const candidates = after.filter(r => r.application === old.application && r.framework === old.framework && r.method === old.method && r.handler === old.handler
      && (!anonymous.test(old.handler) || (r.file === old.file && old.guards.length > 0 && r.guards.map(guardKey).join() === old.guards.map(guardKey).join())));
    const moved = candidates.length === 1 ? candidates[0]! : undefined;
    if (!moved) { changes.push({ type: 'ROUTE_REMOVED', ...about(old) }); continue; }
    after.splice(after.indexOf(moved), 1);
    changes.push({ type: 'ROUTE_MOVED', ...about(moved), previousPath: old.path }, ...compareRoute(old, moved));
  }
  changes.push(...after.map(r => ({ type: 'ROUTE_ADDED' as const, ...about(r) })));

  const globalKey = (g: LockGlobal) => JSON.stringify([g.application, g.framework, guardKey(g)]);
  const global = (type: 'GUARD_ADDED' | 'GUARD_REMOVED', g: LockGlobal): LockChange => ({
    type, application: g.application, framework: g.framework, method: 'GLOBAL', path: null, handler: '', file: g.file,
    guard: { expression: g.expression, kind: g.kind, scope: g.scope, file: g.file },
  });
  changes.push(...missing(locked.global, current.global, globalKey).map(g => global('GUARD_REMOVED', g)));
  changes.push(...missing(current.global, locked.global, globalKey).map(g => global('GUARD_ADDED', g)));

  const priority: LockChange['type'][] = ['GUARD_REMOVED', 'GUARDS_REORDERED', 'HANDLER_CHANGED', 'ROUTE_MOVED', 'ROUTE_REMOVED', 'ROUTE_ADDED', 'GUARD_ADDED'];
  return changes.sort((a, b) => priority.indexOf(a.type) - priority.indexOf(b.type) || order(JSON.stringify(a), JSON.stringify(b)));
}

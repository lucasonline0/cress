import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compareLock, createLock, type Lock, type LockGuard, type LockRoute } from './lock.js';
import { addedOptOuts, DEFAULT_OPT_OUTS, removedRequirements, type OptOut } from './opt-outs.js';
import { sourcesOf, type ProjectAnalysis } from './project.js';
import { findProtections, removedProtections } from './protections.js';
import { redact, written } from './redact.js';

export const APPROVALS_FILE = 'cress.approvals.json';

export interface Removal {
  /** Identifies this removal. Derived only from redacted text. */
  id: string;
  type: 'DECLARATION_REMOVED' | 'ROUTE_REMOVED' | 'ROUTE_SHADOWED' | 'ROUTE_UNREAD' | 'OPT_OUT_ADDED';
  application: string; framework: string; method: string; path: string | null; declaration: string; file: string;
  approval?: { reason: string };
}
interface Found { removal: Omit<Removal, 'id' | 'approval'>; key: string }

const anonymous = /^(?:inline handler|closure)$/;
const identity = (r: LockRoute) => JSON.stringify([r.application, r.framework, r.method, r.path]);

function found(type: Removal['type'], route: Pick<LockRoute, 'application' | 'framework' | 'method' | 'path' | 'file'>, guard?: LockGuard): Found {
  const removal = { type, application: route.application, framework: route.framework, method: route.method, path: route.path, declaration: guard ? redact(guard.expression) : '', file: guard?.file ?? route.file };
  return { removal, key: JSON.stringify([type, removal.application, removal.framework, removal.method, removal.path, guard?.kind ?? '', guard?.scope ?? '', removal.declaration]) };
}

/**
 * What `reference` protected and the head no longer shows. A route that had a declaration, its own,
 * inherited or global, and is no longer read where it was counts: Cress cannot tell a deleted route
 * from one registered in a way it does not read.
 */
function removalsBetween(reference: Lock, current: Lock): Found[] {
  const result: Found[] = [];
  const unread = (r: { application: string; framework: string }) => current.applications.find(a => a.application === r.application && a.framework === r.framework)?.coverage !== 'read';
  const had = new Set(reference.routes.map(r => JSON.stringify([identity(r), r.handler])));
  result.push(...registrationRemovals(reference, current, unread));
  const reported = new Set(result.map(item => item.key));
  for (const change of compareLock(reference, current)) {
    if (change.type === 'GUARD_REMOVED') {
      result.push(found('DECLARATION_REMOVED', change.method === 'GLOBAL' ? { ...change, path: null } : change, change.guard));
    } else if (change.type === 'ROUTE_MOVED' && change.path === null) {
      result.push(found('ROUTE_UNREAD', { ...change, path: change.previousPath ?? null }));
    } else if (change.type === 'ROUTE_REMOVED') {
      if (unread(change)) { const item = found('ROUTE_UNREAD', change); if (!reported.has(item.key)) result.push(item); continue; }
      const old = reference.routes.find(r => identity(r) === JSON.stringify([change.application, change.framework, change.method, change.path]) && r.handler === change.handler);
      if (!old) continue;
      // The same handler under a new route with fewer declarations is a removal, not a deleted route.
      const reappeared = current.routes.filter(r => r.framework === old.framework && !had.has(JSON.stringify([identity(r), r.handler])) && r.handler === old.handler
        && (!anonymous.test(old.handler) || (r.file === old.file && r.method === old.method)));
      for (const next of reappeared) {
        const left = next.guards.map(g => JSON.stringify([g.expression, g.kind, g.scope]));
        for (const guard of old.guards) {
          const at = left.indexOf(JSON.stringify([guard.expression, guard.kind, guard.scope]));
          if (at >= 0) left.splice(at, 1); else result.push(found('DECLARATION_REMOVED', old, guard));
        }
      }
    }
  }
  return result;
}

/** One removal for a whole route, naming everything that protected it. */
function routeRemoval(type: 'ROUTE_REMOVED' | 'ROUTE_SHADOWED', reference: Lock, route: LockRoute): Found {
  const protection = protectionOf(reference, route);
  return found(type, route, { expression: protection.map(g => g.expression).join(', '), kind: 'route', scope: 'route', file: route.file });
}
const protectionOf = (lock: Lock, route: LockRoute): LockGuard[] => [...route.guards, ...lock.global.filter(g => g.application === route.application && g.framework === route.framework)];
const guardsKey = (r: LockRoute) => JSON.stringify(r.guards.map(g => [g.expression, g.kind, g.scope]));
function grouped(routes: LockRoute[], key: (route: LockRoute) => string): Map<string, LockRoute[]> {
  const groups = new Map<string, LockRoute[]>();
  for (const route of routes) groups.set(key(route), [...(groups.get(key(route)) ?? []), route]);
  return groups;
}

/**
 * Registrations compared where they are written: a route in another file, or an equal one beside it,
 * does not stand for one that is no longer read.
 */
function registrationRemovals(reference: Lock, current: Lock, unread: (r: LockRoute) => boolean): Found[] {
  const result: Found[] = [];
  const place = (r: LockRoute) => JSON.stringify([identity(r), r.file]);
  const now = grouped(current.routes, place);
  for (const [key, before] of grouped(reference.routes, place)) {
    const here = now.get(key) ?? [];
    let deficit = before.length - here.length;
    if (deficit <= 0) continue;
    const left = here.map(guardsKey);
    for (const route of before) {
      const at = left.indexOf(guardsKey(route));
      if (at >= 0) { left.splice(at, 1); continue; }
      if (deficit > 0 && protectionOf(reference, route).length) {
        // A partial read cannot tell where it went, and a route elsewhere does not answer for it.
        result.push(unread(route) ? found('ROUTE_UNREAD', route) : routeRemoval('ROUTE_REMOVED', reference, route));
        deficit--;
      }
    }
  }
  // An extra registration answering the same requests, with less on it, may be the one that runs.
  const spelled = (r: LockRoute) => JSON.stringify([r.application, r.framework, r.path?.replace(/:\w+|\{[^}]*\}|\[[^\]]*\]/g, ':') ?? null]);
  const exact = (r: LockRoute) => JSON.stringify([identity(r), r.file, r.handler, guardsKey(r)]);
  const heads = grouped(current.routes, spelled);
  for (const [key, before] of grouped(reference.routes, spelled)) {
    const here = heads.get(key) ?? [];
    const remaining = before.map(exact);
    const extra = here.filter(r => { const at = remaining.indexOf(exact(r)); if (at >= 0) remaining.splice(at, 1); return at < 0; });
    for (const route of before.filter(r => r.guards.length && here.some(h => exact(h) === exact(r)))) {
      const answers = (e: LockRoute) => e.method === route.method || e.method === 'ANY' || route.method === 'ANY';
      if (extra.some(e => answers(e) && route.guards.some(g => !e.guards.some(x => x.expression === g.expression)))) result.push(routeRemoval('ROUTE_SHADOWED', reference, route));
    }
  }
  return result;
}

/** Opt-outs the head adds, whether or not a route reader associates them with a route. */
function optOutRemovals(before: ProjectAnalysis, after: ProjectAnalysis, names: string[]): Found[] {
  const source = (type: 'OPT_OUT_ADDED' | 'DECLARATION_REMOVED') => (o: OptOut): Found => ({
    removal: { type, application: '.', framework: '', method: 'SOURCE', path: o.file, declaration: `${o.name}: ${o.line}${o.context ? ` ${o.context}` : ''}`, file: o.file },
    key: JSON.stringify([type, o.file, o.name, o.line, o.context]),
  });
  return [...addedOptOuts(sourcesOf(before), sourcesOf(after), names).map(source('OPT_OUT_ADDED')), ...removedRequirements(sourcesOf(before), sourcesOf(after)).map(source('DECLARATION_REMOVED'))];
}

/** Known protections that no read route carried and that are gone from their file. */
function sourceRemovals(before: ProjectAnalysis, after: ProjectAnalysis): Found[] {
  const base = findProtections(sourcesOf(before), before); const head = findProtections(sourcesOf(after), after);
  return removedProtections(base, head).map(p => ({
    removal: { type: 'DECLARATION_REMOVED', application: '.', framework: '', method: 'SOURCE', path: p.file, declaration: redact(p.text), file: p.file },
    key: JSON.stringify(['PROTECTION_REMOVED', p.file, p.name, redact(p.text), p.anchor]),
  }));
}

/**
 * Removals against the base: its source compared as written, plus its cress.lock when it has one.
 * The lock of the change under review is never the reference.
 */
export function findRemovals(before: ProjectAnalysis, after: ProjectAnalysis, baseLock: Lock | null, optOuts: string[] = DEFAULT_OPT_OUTS): Omit<Removal, 'approval'>[] {
  const groups = [removalsBetween(createLock(before, written), createLock(after, written))];
  if (baseLock) groups.push(removalsBetween(baseLock, createLock(after)));
  groups.push(optOutRemovals(before, after, optOuts));
  groups.push(sourceRemovals(before, after));
  const merged = new Map<string, Found[]>();
  for (const group of groups) {
    const byKey = new Map<string, Found[]>();
    for (const item of group) byKey.set(item.key, [...(byKey.get(item.key) ?? []), item]);
    for (const [key, items] of byKey) if (items.length > (merged.get(key)?.length ?? 0)) merged.set(key, items);
  }
  return [...merged].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([key, items]) => items.map((item, ordinal) => ({
    id: createHash('sha256').update(JSON.stringify([key, ordinal])).digest('hex').slice(0, 16), ...item.removal,
  })));
}

export interface Approval { id: string; route: string; declaration: string; reason: string; base: string }

export function parseApprovals(content: string): Approval[] {
  let value: unknown;
  try { value = JSON.parse(content); } catch { throw new Error(`${APPROVALS_FILE} is not valid JSON.`); }
  const list = (value as { approvals?: unknown } | null)?.approvals;
  const text = (v: unknown) => typeof v === 'string';
  if (!Array.isArray(list) || !list.every(a => !!a && text(a.id) && text(a.route) && text(a.declaration) && text(a.reason) && a.reason.trim() && text(a.base))) throw new Error(`${APPROVALS_FILE} is not a valid approvals file.`);
  return list as Approval[];
}

function approvalsPath(root: string): { file: string; exists: boolean } {
  const file = path.join(root, APPROVALS_FILE);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error(`${APPROVALS_FILE} must be a regular file.`);
  return { file, exists: !!stat };
}
export function readApprovals(root: string): Approval[] {
  const { file, exists } = approvalsPath(root);
  return exists ? parseApprovals(readFileSync(file, 'utf8')) : [];
}

/** Mark removals approved by entries that the base did not already hold. */
export function applyApprovals(removals: Omit<Removal, 'approval'>[], head: Approval[], base: Approval[]): Removal[] {
  const serialize = (a: Approval) => JSON.stringify([a.id, a.route, a.declaration, a.reason, a.base]);
  const old = new Set(base.map(serialize));
  const fresh = new Map(head.filter(a => !old.has(serialize(a))).map(a => [a.id, a]));
  return removals.map(removal => {
    const approval = fresh.get(removal.id);
    return approval ? { ...removal, approval: { reason: approval.reason } } : removal;
  });
}

/** Write entries for the given removals, replacing earlier entries with the same id. */
export function writeApprovals(root: string, removals: Removal[], reason: string, base: string): string {
  const entries = new Map(readApprovals(root).map(a => [a.id, a]));
  for (const r of removals) entries.set(r.id, { id: r.id, route: `${r.method} ${r.path ?? '<unresolved>'}`, declaration: r.declaration || '(route not read)', reason, base });
  const { file } = approvalsPath(root);
  const temporary = `${file}.${process.pid}.tmp`;
  const descriptor = openSync(temporary, 'wx', 0o644);
  try {
    try { writeFileSync(descriptor, `${JSON.stringify({ approvals: [...entries.values()].sort((a, b) => a.id < b.id ? -1 : 1) }, null, 2)}\n`, 'utf8'); } finally { closeSync(descriptor); }
    renameSync(temporary, file);
  } finally {
    try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return file;
}

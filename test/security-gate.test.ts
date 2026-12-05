import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const pkg = '{"dependencies":{"express":"1"}}';
const app = (body: string) => `const express = require("express"); const app = express();\n${body}\n`;
const guarded = 'app.get("/a", requireUser, list);\napp.post("/b", requireRole("admin"), create);';

describe('check --base fails on removed declarations', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli.ts'), ...args], { encoding: 'utf8' });
  function project(body = guarded, extra: Record<string, string> = {}, lock = true) {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-gate-')); roots.push(root);
    const write = (file: string, content: string) => writeFileSync(path.join(root, file), content);
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
    write('package.json', pkg); write('app.js', app(body));
    for (const [file, content] of Object.entries(extra)) write(file, content);
    git('init', '-q', '-b', 'main'); if (lock) run('lock', root);
    git('add', '.'); git('commit', '-qm', 'base'); git('switch', '-qc', 'change');
    const change = (next: string, relock = true) => { write('app.js', app(next)); if (relock) run('lock', root); };
    const check = () => { const r = run('check', root, '--base', 'main', '--format', 'json'); return { status: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr }; };
    return { root, write, git, change, check };
  }
  const ids = (json: { removals: Array<{ id: string; approval?: unknown }> }) => json.removals.filter(r => !r.approval).map(r => r.id);

  it.each([
    ['a removed guard with the lock updated', 'app.get("/a", list);\napp.post("/b", requireRole("admin"), create);'],
    ['a replaced guard', 'app.get("/a", optionalUser, list);\napp.post("/b", requireRole("admin"), create);'],
    ['a changed role argument', 'app.get("/a", requireUser, list);\napp.post("/b", requireRole("anyone"), create);'],
  ])('fails on %s', (_, next) => {
    const p = project(); p.change(next);
    const result = p.check();
    expect([result.status, result.json.status, ids(result.json).length]).toEqual([3, 'REVIEW_REQUIRED', 1]);
  }, 60_000);

  // Two removals each: the protected route is gone from where it was, and its handler lost a declaration.
  it.each([
    ['a handler moved to a new path with fewer guards', 'app.get("/moved", list);\napp.post("/b", requireRole("admin"), create);'],
    ['a handler moved to another method with fewer guards', 'app.put("/a2", list);\napp.post("/b", requireRole("admin"), create);'],
  ])('fails on %s', (_, next) => {
    const p = project(); p.change(next);
    const result = p.check();
    expect([result.status, result.json.removals.map((r: { type: string }) => r.type).sort()]).toEqual([3, ['DECLARATION_REMOVED', 'ROUTE_REMOVED']]);
  }, 60_000);

  it('fails when the lock is deleted, and when the project had no lock at the base', () => {
    const deleted = project(); deleted.change('app.get("/a", list);\napp.post("/b", requireRole("admin"), create);'); rmSync(path.join(deleted.root, 'cress.lock'));
    expect(deleted.check().status).toBe(3);
    const none = project(guarded, {}, false); none.change('app.get("/a", list);\napp.post("/b", requireRole("admin"), create);', false);
    expect(none.check().status).toBe(3);
  }, 60_000);

  it('fails on a removed global registration and on a changed redacted argument', () => {
    const global = project('app.use(requireUser);\napp.get("/a", list);'); global.change('app.get("/a", list);');
    expect(global.check().status).toBe(3);
    const secret = project('app.get("/a", jwt({ secret: "one" }), list);'); secret.change('app.get("/a", jwt({ secret: "two" }), list);');
    const result = secret.check();
    expect([result.status, JSON.stringify(result.json).includes('two')]).toEqual([3, false]);
  }, 60_000);

  it('fails on a removed protected route, and passes an added guard, a reorder and a removed open route', () => {
    const removed = project(); removed.change('app.post("/b", requireRole("admin"), create);');
    expect(removed.check().status).toBe(3);
    const added = project(); added.change('app.get("/a", requireUser, list);\napp.post("/b", audit, requireRole("admin"), create);');
    expect(added.check().status).toBe(0);
    const unprotected = project('app.get("/a", list);\napp.get("/c", other);'); unprotected.change('app.get("/a", list);');
    expect(unprotected.check().status).toBe(0);
    const reorder = project('app.get("/a", requireUser, audit, list);'); reorder.change('app.get("/a", audit, requireUser, list);');
    expect(reorder.check().status).toBe(0);
  }, 60_000);

  it('fails when a route disappears from an application that is now only partly read', () => {
    const p = project(); p.change('app.post("/b", requireRole("admin"), create);\napp.get(prefix + "/a", requireUser, list);');
    const result = p.check();
    expect([result.status, result.json.removals[0].type]).toEqual([3, 'ROUTE_UNREAD']);
  }, 60_000);

  it('does not exit 0 when the result is unknown', () => {
    const p = project(); p.write('package.json', '{}'); p.write('app.js', 'module.exports = 1;');
    const unread = p.check();
    expect(unread.status).toBe(3);
    const policy = project('app.get("/a", list);', { '.cress.json': JSON.stringify({ policies: [{ framework: 'express', method: 'GET', path: '/a', requiredDeclarations: ['requireUser'] }] }) });
    const result = policy.check();
    expect([result.status, result.json.status]).toEqual([3, 'UNKNOWN']);
  }, 60_000);

  it('keeps a policy that the change deletes', () => {
    const p = project(guarded, { '.cress.json': JSON.stringify({ policies: [{ framework: 'express', method: 'GET', path: '/a', requiredDeclarations: ['requireUser'] }] }) });
    p.write('.cress.json', '{"policies":[]}');
    expect(p.check().json.policies).toHaveLength(1);
  }, 60_000);

  it('accepts an explicit approval once, shows its reason, and never reuses it', () => {
    const p = project(); const without = 'app.get("/a", list);\napp.post("/b", requireRole("admin"), create);';
    p.change(without);
    const [id] = ids(p.check().json);
    expect(run('approve', p.root, '--base', 'main', '--id', 'ffffffffffffffff', '--reason', 'x').status).toBe(1);
    expect(run('approve', p.root, '--base', 'main', '--id', id, '--reason', '  ').status).toBe(2);
    expect(run('approve', p.root, '--base', 'main', '--id', id, '--reason', 'public listing').status).toBe(0);
    const approved = p.check();
    expect([approved.status, approved.json.removals[0].approval.reason]).toEqual([0, 'public listing']);
    // Merge, restore the guard, then remove it again: the entry already at the base does not count.
    p.git('add', '.'); p.git('commit', '-qm', 'approved'); p.git('switch', '-q', 'main'); p.git('merge', '-q', 'change');
    p.change(guarded); p.git('commit', '-qam', 'restore'); p.git('switch', '-qc', 'again'); p.change(without);
    const again = p.check();
    expect([again.status, ids(again.json)]).toEqual([3, [id]]);
    expect(run('approve', p.root, '--base', 'main', '--id', id, '--reason', 'decided again').status).toBe(0);
    expect(p.check().status).toBe(0);
  }, 120_000);

  it('does not let one approval cover another removal, and never writes through a link', () => {
    const p = project('app.get("/a", requireUser, list);\napp.get("/c", requireUser, other);');
    p.change('app.get("/a", list);\napp.get("/c", other);');
    const [first] = ids(p.check().json);
    run('approve', p.root, '--base', 'main', '--id', first, '--reason', 'one only');
    expect([p.check().status, ids(p.check().json).length]).toEqual([3, 1]);
    rmSync(path.join(p.root, 'cress.approvals.json'));
    p.write('victim', 'keep'); symlinkSync(path.join(p.root, 'victim'), path.join(p.root, 'cress.approvals.json'));
    expect(run('approve', p.root, '--base', 'main', '--id', first, '--reason', 'r').status).toBe(1);
    expect(readFileSync(path.join(p.root, 'victim'), 'utf8')).toBe('keep');
  }, 120_000);
});

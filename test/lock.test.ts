import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { causeSentence, rootCauses } from '../src/multiframework/causes.js';
import { compareLock, createLock, parseLock, serializeLock } from '../src/multiframework/lock.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';

type Files = Record<string, string>;
const pkg = JSON.stringify({ dependencies: { express: '1' } });
const app = (body: string) => `const express = require("express");\nconst app = express();\n${body}\n`;
const scan = (files: Files) => analyzeProjectSources('/project', Object.entries(files).map(([file, content]) => ({ file, content })));
const lockOf = (body: string, extra: Files = {}) => createLock(scan({ 'package.json': pkg, 'app.js': app(body), ...extra }));
const types = (before: string, after: string) => compareLock(lockOf(before), lockOf(after)).map(c => `${c.type} ${c.method} ${c.path} ${c.guard?.expression ?? ''}`.trim()).sort();

describe('cress.lock', () => {
  it('records route, method, guards and origin without line numbers or absolute paths', () => {
    const lock = lockOf('app.get("/a", requireUser, list);');
    expect(lock.lockVersion).toBe(1);
    expect(lock.routes).toEqual([{ application: '.', framework: 'express', method: 'GET', path: '/a', handler: 'list', file: 'app.js',
      guards: [{ expression: 'requireUser', kind: 'middleware', scope: 'handler', file: 'app.js' }] }]);
    expect(serializeLock(lock)).not.toMatch(/"line"|\/project/);
  });
  it('is byte-identical across file order, line shifts and CRLF', () => {
    const one = serializeLock(lockOf('app.get("/a", requireUser, list);\napp.post("/b", create);'));
    const two = serializeLock(createLock(scan({ 'app.js': app('\n\napp.post("/b", create);\napp.get("/a",\n requireUser, list);').replaceAll('\n', '\r\n'), 'package.json': pkg })));
    expect(two).toBe(one);
  });
  it('reports guard removal, route addition and removal', () => {
    expect(types('app.get("/a", requireUser, list); app.get("/old", h);', 'app.get("/a", list); app.post("/new", g);'))
      .toEqual(['GUARD_REMOVED GET /a requireUser', 'ROUTE_ADDED POST /new', 'ROUTE_REMOVED GET /old']);
  });
  it('reports a renamed path once, with its guard changes', () => {
    expect(types('app.get("/users", requireUser, list);', 'app.get("/people", list);'))
      .toEqual(['GUARD_REMOVED GET /people requireUser', 'ROUTE_MOVED GET /people']);
  });
  it('lists reordered guards and ignores duplicate identities that did not change', () => {
    expect(types('app.get("/a", one, two, h);', 'app.get("/a", two, one, h);')).toEqual(['GUARDS_REORDERED GET /a']);
    expect(types('app.get("/d", x); app.get("/d", requireUser, y);', 'app.get("/d", requireUser, y); app.get("/d", x);')).toEqual([]);
  });
  it('keeps applications of a monorepo apart', () => {
    const files = (guard: string): Files => ({ 'a/package.json': pkg, 'a/app.js': app('app.get("/x", requireUser, h);'), 'b/package.json': pkg, 'b/app.js': app(`app.get("/x", ${guard}h);`) });
    const changes = compareLock(createLock(scan(files('requireUser, '))), createLock(scan(files(''))));
    expect(changes.map(c => `${c.application} ${c.type}`)).toEqual(['b GUARD_REMOVED']);
  });
  it('records partial coverage so a missing route is not read as a certain removal', () => {
    const lock = createLock(scan({ 'package.json': pkg, 'app.js': app('app.get(prefix + "/x", h);') }));
    expect(lock.applications).toEqual([{ application: '.', framework: 'express', coverage: 'partial' }]);
  });
  it('rejects unreadable, older and newer locks with the next step', () => {
    expect(() => parseLock('{')).toThrow(/not valid JSON.*cress lock/);
    expect(() => parseLock('{"routes":[]}')).toThrow(/older format.*cress lock/);
    expect(() => parseLock('{"lockVersion":99}')).toThrow(/newer version/);
    expect(() => parseLock('{"lockVersion":1,"routes":[{}],"applications":[],"global":[]}')).toThrow(/not a valid lock/);
  });
});

describe('cress lock and check commands', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  const project = (body: string) => {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-lock-')); roots.push(root);
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'package.json'), pkg); writeFileSync(path.join(root, 'src/app.js'), app(body));
    return root;
  };
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli.ts'), ...args], { encoding: 'utf8' });

  it('writes only on lock, then exits 0, 3 and 1 consistently', () => {
    const root = project('app.get("/a", requireUser, list);');
    const missing = run('check', root);
    expect([missing.status, missing.stderr]).toEqual([1, expect.stringContaining('cress lock')]);
    expect(run('scan', root).status).toBe(0);
    expect(() => readFileSync(path.join(root, 'cress.lock'))).toThrow();
    expect(run('lock', root).status).toBe(0);
    const clean = run('check', root);
    expect([clean.status, clean.stdout]).toEqual([0, expect.stringContaining('No differences from cress.lock')]);
    writeFileSync(path.join(root, 'src/app.js'), app('app.get("/a", list);'));
    const changed = run('check', root, '--format', 'json');
    expect(changed.status).toBe(3);
    const json = JSON.parse(changed.stdout);
    expect([json.status, json.lock.changes[0].type]).toEqual(['REVIEW_REQUIRED', 'GUARD_REMOVED']);
  }, 60_000);

  it('never says there is nothing to review when the base comparison lists changes, even with an updated lock', () => {
    const root = project('app.get("/a", requireUser, list);');
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { encoding: 'utf8' });
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
    expect(run('check', root, '--base', 'HEAD').stdout).toContain('No differences that require review');
    writeFileSync(path.join(root, 'src/app.js'), app('app.get("/a", list);'));
    for (const locked of [false, true]) {
      if (locked) expect(run('lock', root).status).toBe(0);
      const text = run('check', root, '--base', 'HEAD');
      // A declaration removed against the base requires approval, updated lock or not.
      expect(text.status).toBe(3);
      expect(text.stdout).toContain('Removed against the base');
      expect(text.stdout).toContain('1 change(s) against HEAD');
      expect(text.stdout).not.toContain('No differences that require review');
      const markdown = run('check', root, '--base', 'HEAD', '--format', 'markdown').stdout;
      expect(markdown).toContain('DECLARATION_REMOVED');
      expect(markdown).not.toContain('No differences that require review');
    }
  }, 60_000);

  it('never writes through a symbolic link', () => {
    const root = project('app.get("/a", list);');
    const outside = path.join(root, 'src/target'); writeFileSync(outside, 'keep');
    symlinkSync(outside, path.join(root, 'cress.lock'));
    expect(run('lock', root).status).toBe(1);
    expect(readFileSync(outside, 'utf8')).toBe('keep');
  }, 60_000);

  it('claims no route count for a registration limited to listed routes', () => {
    const module = (body: string) => createLock(scan({ 'package.json': '{"dependencies":{"@nestjs/core":"1"}}', 'a.controller.ts': "@Controller('a') class A { @Get() x() {} }", 'a.module.ts': body }));
    const before = module('class M { configure(consumer) { consumer.apply(Auth).forRoutes("a"); } }');
    const [cause] = rootCauses(tmpdir(), null, compareLock(before, module('')), module(''));
    expect([cause?.scopeKnown, cause?.routes, causeSentence(cause!)]).toEqual([false, [], expect.stringContaining('affected routes unavailable')]);
  });

  it('names the file, route count and commit of a root cause, and escapes the Markdown comment', () => {
    const root = project('app.use("/a", requireAdmin);\napp.get("/a/1", one);\napp.get("/a/2", two);');
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { encoding: 'utf8' });
    git('init', '-q'); expect(run('lock', root).status).toBe(0); git('add', '.'); git('commit', '-qm', 'base');
    writeFileSync(path.join(root, 'src/app.js'), app('app.get("/a/1", one);\napp.get("/a/2", two);\napp.get("/a/`@team|x", three);'));
    const dirty = JSON.parse(run('check', root, '--format', 'json').stdout);
    expect(dirty.causes[0]).toMatchObject({ direction: 'removed', expression: 'requireAdmin', file: 'src/app.js', routes: expect.any(Array), commit: { state: 'uncommitted' } });
    expect(dirty.causes[0].routes).toHaveLength(2);
    git('commit', '-qam', 'drop the admin check');
    const committed = JSON.parse(run('check', root, '--format', 'json').stdout);
    expect(committed.causes[0].commit).toMatchObject({ state: 'committed', subject: 'drop the admin check' });
    const markdown = run('check', root, '--format', 'markdown').stdout;
    expect(markdown).toContain('`requireAdmin`');
    expect(markdown).toContain("`/a/'@team\\|x`");
    expect(markdown).toContain('do not establish runtime access');
    expect(markdown).not.toMatch(/\bsecure\b|vulnerab/i);
  }, 60_000);
});

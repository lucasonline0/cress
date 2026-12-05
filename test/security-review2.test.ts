import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatCheckMarkdown, type CheckResult } from '../src/multiframework/check.js';
import { createLock, serializeLock } from '../src/multiframework/lock.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';
import { redact } from '../src/multiframework/redact.js';

const pkg = '{"dependencies":{"express":"4"}}';
const app = (body: string) => `const express = require("express");\nconst app = express();\n${body}\n`;

describe.skipIf(process.platform === 'win32')('gate bypasses', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  function repo(sub: string, files: Record<string, string>) {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-r2-')); roots.push(root);
    const dir = path.join(root, sub); mkdirSync(dir, { recursive: true });
    for (const [file, content] of Object.entries(files)) writeFileSync(path.join(dir, file), content);
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
    git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'base');
    const check = () => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli.ts'), 'check', dir, '--base', 'main'], { encoding: 'utf8' });
    return { root, dir, git, check };
  }

  it('fails when a source file becomes a symbolic link and its route is lost', () => {
    const p = repo('.', { 'package.json': pkg, 'app.js': app('app.get("/a", list);'), 'admin.js': app('app.delete("/admin", requireAuth, deleteAll);') });
    renameSync(path.join(p.dir, 'admin.js'), path.join(p.dir, 'admin.impl'));
    writeFileSync(path.join(p.dir, 'admin.impl'), app('app.delete("/admin", deleteAll);'));
    symlinkSync('admin.impl', path.join(p.dir, 'admin.js'));
    const result = p.check();
    expect(result.status).toBe(3);
    expect(result.stdout).toContain('ROUTE_UNREAD');
  }, 60_000);

  it('refuses a project directory replaced by a symbolic link', () => {
    const p = repo('api', { 'package.json': pkg, 'app.js': app('app.delete("/admin", requireAuth, deleteAll);') });
    p.git('mv', 'api', 'api2');
    writeFileSync(path.join(p.root, 'api2/app.js'), app('app.delete("/admin", deleteAll);'));
    symlinkSync('api2', p.dir);
    const result = p.check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('symbolic link');
  }, 60_000);

  it('fails when a guarded handler moves onto a path that already existed', () => {
    const p = repo('.', { 'package.json': pkg, 'app.js': app('app.get("/admin", requireAuth, deleteAll);\napp.get("/open", ping);') });
    writeFileSync(path.join(p.dir, 'app.js'), app('app.get("/open", deleteAll);'));
    const result = p.check();
    expect(result.status).toBe(3);
    expect(result.stdout).toContain('requireAuth');
  }, 60_000);
});

describe('literals the tokenizer cannot parse', () => {
  it.each([
    ['a regex holding a quote', `auth(/'/, 'REGEXPW', "x")`],
    ['a regex literal', 'auth(/^Bearer REGEXPW$/)'],
    ['a Python comment holding a quote', "Depends(check(  # don't\n 'COMMENTPW'))"],
    ['a C# verbatim string', 'new KeyFilter(@"C:\\", "CSHARPPW")'],
    ['an interpolated verbatim string', 'new KeyFilter($@"C:\\", "CSHARPPW")'],
    ['a raw string ending in a backslash', 'check(r"C:\\", "RAWPW")'],
    ['a Go raw string ending in a backslash', 'check(`C:\\`, "GOPW", `x`)'],
    ['a Rust hashed raw string', 'check(r#"say "RUSTPW" now"#)'],
    ['a PHP heredoc', 'check(<<<EOT\nHEREPW\nEOT)'],
    ['a Ruby heredoc', 'check(<<~EOT\n HEREPW\nEOT\n)'],
    ['a line comment', "check(1, # HASHPW\n x)"],
  ])('redacts %s', (_, expression) => {
    expect(redact(expression)).not.toMatch(/[A-Z]+PW/);
  });
  it('keeps attributes and ordinary declarations readable', () => {
    for (const text of ['#[IsGranted(x)]', 'requireRole("admin")', 'app.use("/auth/*", requireUser)', '[Authorize]']) expect(redact(text)).toContain(text.slice(0, 8));
    expect(redact('requireRole("admin")')).toBe('requireRole("admin")');
  });

  it.each([
    ['express', pkg, 'app.js', app("app.get('/h', requireAuth, proxy('https://admin:HANDLERPW@internal'));")],
    ['express options', pkg, 'app.js', app("app.get('/h', requireAuth, createHandler({apiKey:'HANDLERPW'}));")],
  ])('never writes a literal from a handler: %s', (_, manifest, file, content) => {
    const analysis = analyzeProjectSources(tmpdir(), [{ file: 'package.json', content: manifest }, { file, content }]);
    expect(analysis.routes).toHaveLength(1);
    expect(JSON.stringify(analysis) + serializeLock(createLock(analysis))).not.toContain('HANDLERPW');
  });
});

describe('a cut comment', () => {
  it('shows removals still waiting for approval first', () => {
    const at = { application: '.', framework: 'express', method: 'GET', path: '/a', file: 'f', type: 'DECLARATION_REMOVED', declaration: 'd' };
    const removals = [...Array.from({ length: 60 }, (_, i) => ({ ...at, id: `ok${i}`, approval: { reason: 'fine' } })), { ...at, id: 'waiting' }];
    const result = { status: 'REVIEW_REQUIRED', support: [], causes: [], removals, lock: { present: false, changes: [] }, anomalies: [], policies: [], redaction: null } as unknown as CheckResult;
    expect(formatCheckMarkdown(result)).toContain('`waiting`');
  });
});

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLock, serializeLock } from '../src/multiframework/lock.js';
import { compareProjectAnalyses } from '../src/multiframework/project-diff.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';
import { redact, REDACTED } from '../src/multiframework/redact.js';

const R = REDACTED;
describe('literal redaction', () => {
  it.each([
    ["basicAuth({ username: 'hono', password: 'acoolproject' })", `basicAuth({ username: '${R}', password: '${R}' })`],
    ["apiKey('k_live_9f8a7b6c5d')", `apiKey('${R}')`],
    ["bearerAuth({ token: 'honoiscool' })", `bearerAuth({ token: '${R}' })`],
    ["jwt({ secret: 'it-is-very-secret' })", `jwt({ secret: '${R}' })`],
    ["getRoleConfig('hunter2')", `getRoleConfig('${R}')`],
    ["roleSecret(['hunter2'])", `roleSecret(['${R}'])`],
    // A listed name only keeps a string, or an array of strings, passed directly in identifier form.
    ["requireRole({ key: 'hunter2' })", `requireRole({ key: '${R}' })`],
    ["requireRole('hun' + 'ter2')", `requireRole('${R}' + '${R}')`],
    ["requireRole(`hunter2`)", `requireRole(\`${R}\`)`],
    ["requireRole(wrap('hunter2'))", `requireRole(wrap('${R}'))`],
    ["requireRole([['hunter2']])", `requireRole([['${R}']])`],
    ["requireRole('two words')", `requireRole('${R}')`],
    [`requireRole('${'a'.repeat(41)}')`, `requireRole('${R}')`],
    ["requireRole('sk_live_4eC39HqLyjWZ')", `requireRole('${R}')`],
    ["xrequireRole('hunter2')", `xrequireRole('${R}')`],
    ["guard('a \\' requireRole(', 'hunter2')", `guard('${R}', '${R}')`],
    ["auth(/* requireRole( */ 'hunter2')", `auth( '${R}')`],
    ["check(r\"hunter2\", \"\"\"hunter2\"\"\", %w[hunter2], 12345678)", `check(r"${R}", """${R}""", %w[${R}], ${R})`],
  ])('redacts %s', (input, expected) => { expect(redact(input)).toBe(expected); });

  it.each([
    "@Roles('ADMIN', 'EDITOR')", "requireRole(['admin', 'editor'])", "auth.requirePermission('orders:write')",
    "$this->middleware('auth:api')", "require_role(\"admin\")", 'before_action :authenticate_user', 'requireUser', "hasRole('ROLE_ADMIN')",
  ])('keeps the role names in %s', input => { expect(redact(input)).toBe(input); });
});

const secrets = ['acoolproject', 'topsecretjwt', 'k_live_9f8a7b6c5d', 'honoiscool', 'rolehunter2'];
const source = (jwtSecret = 'topsecretjwt') => `const express = require("express"); const app = express();
app.get("/a", basicAuth({ username: 'u', password: 'acoolproject' }), h);
app.get("/b", jwt({ secret: '${jwtSecret}' }), apiKey('k_live_9f8a7b6c5d'), h);
app.get("/c", bearerAuth({ token: 'honoiscool' }), getRoleConfig('rolehunter2'), requireRole('admin'), h);
`;
const pkg = '{"dependencies":{"express":"1"}}';
const scan = (code: string) => analyzeProjectSources('/p', [{ file: 'package.json', content: pkg }, { file: 'app.js', content: code }]);
const leaks = (text: string) => secrets.filter(secret => text.includes(secret));

describe('no output carries a literal secret', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli.ts'), ...args], { encoding: 'utf8' });
  function project() {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-redact-')); roots.push(root);
    writeFileSync(path.join(root, 'package.json'), pkg); writeFileSync(path.join(root, 'app.js'), source());
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
    return { root, git };
  }

  it('in the analysis the desktop receives, the lock and the diff', () => {
    const before = scan(source()); const after = scan(source('rotated'));
    expect(leaks(JSON.stringify(before) + serializeLock(createLock(before)))).toEqual([]);
    const diff = compareProjectAnalyses(before, after, 'main');
    expect(diff.changes.map(c => c.type)).toEqual(['DECLARATION_MODIFIED']);
    expect(leaks(JSON.stringify(diff))).toEqual([]);
  });

  it('in a NestJS scan', () => {
    const analysis = analyzeProjectSources('/p', [{ file: 'package.json', content: '{"dependencies":{"@nestjs/core":"1"}}' },
      { file: 'a.controller.ts', content: "@Controller('a') class A { @UseGuards(new KeyGuard('k_live_9f8a7b6c5d')) @SetMetadata('x', { secret: 'topsecretjwt' }) @Get() x() {} }" }]);
    expect(analysis.routes[0]!.declarations.length).toBeGreaterThan(0);
    expect(leaks(JSON.stringify(analysis) + serializeLock(createLock(analysis)))).toEqual([]);
  });

  it('in any command output, written file or log', () => {
    const { root, git } = project();
    const report = path.join(root, '..', `${path.basename(root)}.html`); roots.push(report);
    let all = '';
    const take = (...args: string[]) => { const r = run(...args); all += r.stdout + r.stderr; return r; };
    take('scan', root); take('scan', root, '--format', 'json'); take('lock', root); all += readFileSync(path.join(root, 'cress.lock'), 'utf8');
    git('add', '.'); git('commit', '-qm', 'lock');
    writeFileSync(path.join(root, 'app.js'), source('rotated').replace("requireRole('admin'), ", ''));
    for (const format of ['terminal', 'json', 'markdown']) { take('check', root, '--format', format); take('check', root, '--base', 'HEAD', '--format', format); }
    take('diff', root, '--base', 'HEAD', '--format', 'json'); take('diff', root, '--base', 'HEAD'); take('coverage', root);
    take('report', root, '--base', 'HEAD', '--output', report); all += readFileSync(report, 'utf8');
    expect(leaks(all)).toEqual([]);
    expect(all).toContain(REDACTED);
  }, 120_000);

  it('check without --base reports a change inside a redacted argument and says what it cannot see', () => {
    const { root, git } = project();
    run('lock', root);
    const uncommitted = run('check', root);
    expect(uncommitted.stdout).toContain('Changes inside redacted arguments could not be checked');
    git('add', '.'); git('commit', '-qm', 'lock');
    const clean = run('check', root);
    expect([clean.status, clean.stdout.includes('REDACTED_ARGUMENT_CHANGED')]).toEqual([0, false]);
    expect(clean.stdout).toContain('Redacted arguments are compared with the commit that wrote cress.lock');
    writeFileSync(path.join(root, 'app.js'), source('rotated'));
    const changed = run('check', root);
    expect([changed.status, changed.stdout.includes('REDACTED_ARGUMENT_CHANGED')]).toEqual([3, true]);
    expect(changed.stdout).not.toContain('rotated');
  }, 120_000);
});

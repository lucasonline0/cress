import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProject } from '../src/multiframework/check.js';
import { createLock, writeLock } from '../src/multiframework/lock.js';
import { analyzeProject } from '../src/multiframework/project.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function repo(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'cress-routes-')); roots.push(root);
  const write = (next: Record<string, string>) => { for (const [file, content] of Object.entries(next)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), content); } };
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
  write(files); git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'base');
  /** Applies a change, rewrites the lock as a pull request would, and checks against the base. */
  const check = (next: Record<string, string>, remove: string[] = []) => {
    write(next); for (const file of remove) rmSync(path.join(root, file));
    writeLock(root, createLock(analyzeProject(root)));
    const result = checkProject(root, 'main');
    return { status: result.status, waiting: result.removals.filter(r => !r.approval) };
  };
  return { root, write, git, check };
}

const pkg = '{"dependencies":{"express":"4"}}';
const express = (body: string) => `const express = require("express");\nconst app = express();\n${body}\n`;
const open = 'app.get("/health", ping);';
const guarded = `${open}\napp.delete("/admin", requireAuth, deleteAll);`;

describe('a protected route that disappears', () => {
  it.each([
    ['computed member', `app['delete']("/admin", deleteAll);`],
    ['computed verb', `const verb = "delete"; app[verb]("/admin", deleteAll);`],
    ['alias', `const other = app; other.delete("/admin", deleteAll);`],
    ['loop', `[["/admin", deleteAll]].forEach(([p, h]) => app.delete(p, h));`],
    ['helper', `const reg = a => (p, h) => a.delete(p, h); reg(app)("/admin", deleteAll);`],
    ['plain removal', ''],
    ['decoy keeping the handler and guard', `app.delete("/decoy", requireAuth, deleteAll); app['delete']("/admin", deleteAll);`],
  ])('fails: %s', (_, line) => {
    const p = repo({ 'package.json': pkg, 'app.js': express(guarded) });
    const result = p.check({ 'app.js': express(`${open}\n${line}`) });
    expect(result.status).toBe('REVIEW_REQUIRED');
    expect(result.waiting.map(r => `${r.type} ${r.method} ${r.path}`)).toContain('ROUTE_REMOVED DELETE /admin');
  });

  it.each(['build', 'vendor'])('fails when it moves into %s/', directory => {
    const admin = `module.exports = app => app.delete("/admin", requireAuth, deleteAll);`;
    const p = repo({ 'package.json': pkg, 'app.js': express(open), 'admin.js': express('app.delete("/admin", requireAuth, deleteAll);') });
    const result = p.check({ [`${directory}/admin.js`]: admin, 'app.js': express(`${open}\nrequire("./${directory}/admin")(app);`) }, ['admin.js']);
    expect(result.waiting.map(r => r.type)).toContain('ROUTE_REMOVED');
  });

  it('fails when the declaration was inherited from the controller', () => {
    const controller = (body: string) => `@UseGuards(AuthGuard)\n@Controller('a')\nclass A {\n  @Get('x') x() {}\n${body}}\n`;
    const p = repo({ 'package.json': '{"dependencies":{"@nestjs/core":"1"}}', 'a.controller.ts': controller("  @Delete('y') y() {}\n") });
    expect(p.check({ 'a.controller.ts': controller('') }).waiting.map(r => r.type)).toContain('ROUTE_REMOVED');
  });

  it('fails when only a global declaration covered it', () => {
    const main = "app.useGlobalGuards(new AuthGuard());";
    const controller = (body: string) => `@Controller('a')\nclass A {\n  @Get('x') x() {}\n${body}}\n`;
    const p = repo({ 'package.json': '{"dependencies":{"@nestjs/core":"1"}}', 'main.ts': main, 'a.controller.ts': controller("  @Delete('y') y() {}\n") });
    expect(p.check({ 'a.controller.ts': controller('') }).waiting.map(r => r.type)).toContain('ROUTE_REMOVED');
  });

  it('passes when the route had no declaration at all', () => {
    const p = repo({ 'package.json': pkg, 'app.js': express(guarded) });
    expect(p.check({ 'app.js': express('app.delete("/admin", requireAuth, deleteAll);') }).status).toBe('PASS');
  });

  it('passes once the removal is approved, and only for that removal', async () => {
    const { writeApprovals } = await import('../src/multiframework/gate.js');
    const p = repo({ 'package.json': pkg, 'app.js': express(guarded) });
    const [removal] = p.check({ 'app.js': express(open) }).waiting;
    writeApprovals(p.root, [removal!], 'endpoint retired', 'main');
    expect(checkProject(p.root, 'main').status).toBe('PASS');
  });
});

describe('an opt-out added by the change', () => {
  const nest = '{"dependencies":{"@nestjs/core":"1"}}';
  const controller = (decorator: string) => `@UseGuards(AuthGuard)\n@Controller('a')\nclass A {\n  ${decorator}@Delete('x') x() {}\n}\n`;
  const spring = (chain: string) => `class S { void c(HttpSecurity http) { http.authorizeHttpRequests(a -> a${chain}.anyRequest().authenticated()); } }\n`;
  it.each([
    ['@Public()', nest, 'a.controller.ts', controller(''), controller('@Public() ')],
    ['@SkipAuth()', nest, 'a.controller.ts', controller(''), controller('@SkipAuth()\n  ')],
    ['@IsPublic()', nest, 'a.controller.ts', controller(''), controller('@IsPublic()\n  ')],
  ])('fails on %s', (_, manifest, file, before, after) => {
    const p = repo({ 'package.json': manifest, [file]: before });
    expect(p.check({ [file]: after }).waiting.map(r => r.type)).toContain('OPT_OUT_ADDED');
  });

  it.each([
    ['AllowAnonymous', 'a.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', 'Program.cs', 'app.MapGet("/a", H).RequireAuthorization();\n', 'app.MapGet("/a", H).RequireAuthorization().AllowAnonymous();\n'],
    ['permitAll', 'pom.xml', '<artifactId>spring-boot-starter-web</artifactId>', 'S.java', spring(''), spring('.requestMatchers("/x").permitAll()')],
    ['csrf_exempt', 'requirements.txt', 'django\n', 'views.py', 'def pay(request):\n    pass\n', '@csrf_exempt\ndef pay(request):\n    pass\n'],
  ])('fails on %s', (_, manifestFile, manifest, file, before, after) => {
    const p = repo({ [manifestFile]: manifest, [file]: before });
    expect(p.check({ [file]: after }).waiting.map(r => r.type)).toContain('OPT_OUT_ADDED');
  });

  it('fails when an existing opt-out moves to another method', () => {
    const two = (a: string, b: string) => `@Controller('a')\nclass A {\n  ${a}@Get('x')\n  x() {}\n  ${b}@Delete('y')\n  y() {}\n}\n`;
    const p = repo({ 'package.json': nest, 'a.controller.ts': two('@Public()\n  ', '') });
    expect(p.check({ 'a.controller.ts': two('', '@Public()\n  ') }).waiting.map(r => r.type)).toContain('OPT_OUT_ADDED');
  });

  it('stays quiet for an existing opt-out, an import, a comment, a string and the Java keyword', () => {
    const p = repo({ 'package.json': nest, 'a.controller.ts': controller('@Public()\n  ') });
    const result = p.check({ 'b.ts': "import { Public } from './public';\n// Public SkipAuth\nconst label = 'IsPublic';\nclass B { public run() {} }\n" });
    expect(result.status).toBe('PASS');
  });

  it('adds names from .cress.json and never lets the change drop one', () => {
    const p = repo({ 'package.json': nest, '.cress.json': '{"optOuts":["AllowGuests"]}', 'a.controller.ts': controller('') });
    const result = p.check({ '.cress.json': '{"optOuts":[]}', 'a.controller.ts': controller('@AllowGuests()\n  ') });
    expect(result.waiting.map(r => r.type)).toContain('OPT_OUT_ADDED');
  });

  it('rejects an extra name that is not an identifier', () => {
    const p = repo({ 'package.json': nest, 'a.controller.ts': controller('') });
    expect(() => p.check({ '.cress.json': '{"optOuts":["a b"]}' })).toThrow('optOuts');
  });
});

describe('decoys, duplicates, aliases and filter chains', () => {
  const head = 'const express = require("express");\nconst app = express();\n';
  const types = (waiting: Array<{ type: string }>) => waiting.map(r => r.type);

  it.each([
    ['a constant mount path', 'const prefix = "/nothing";\napp.use(prefix, requireAuth);'],
    ['a computed mount path', 'app.use(process.env.PREFIX, requireAuth);'],
  ])('fails on a guard moved behind %s', (_, line) => {
    const p = repo({ 'package.json': pkg, 'app.js': express('app.use(requireAuth);\napp.get("/admin", h);') });
    expect(p.check({ 'app.js': express(`${line}\napp.get("/admin", h);`) }).status).toBe('REVIEW_REQUIRED');
  });

  it('fails when a decoy in another file replaces a route that is no longer read', () => {
    const p = repo({ 'package.json': pkg, 'app.js': express('app.get("/admin", requireAuth, h);') });
    const result = p.check({ 'app.js': express('const m = "get"; app[m]("/admin", h);'), 'unused.js': `${head.replace('app', 'spare')}spare.get("/admin", requireAuth, h);\n` });
    expect(types(result.waiting)).toContain('ROUTE_REMOVED');
  });

  it('fails when the protected one of two equal registrations is no longer read', () => {
    const p = repo({ 'package.json': pkg, 'a.js': express('app.get("/stats", stats);'), 'b.js': express('app.get("/stats", requireAuth, stats);') });
    expect(types(p.check({ 'b.js': express('const m = "get"; app[m]("/stats", stats);') }).waiting)).toContain('ROUTE_REMOVED');
  });

  it('fails when an unguarded registration is added beside a guarded one', () => {
    const p = repo({ 'package.json': pkg, 'app.js': express('app.get("/admin", requireAuth, h);') });
    expect(types(p.check({ 'app.js': express('app.get("/admin", open);\napp.get("/admin", requireAuth, h);') }).waiting)).toContain('ROUTE_SHADOWED');
  });

  it.each([
    ['Django', 'requirements.txt', 'django\n', 'views.py', 'def pay(r):\n    pass\n', 'from django.views.decorators.csrf import csrf_exempt as hook\n@hook\ndef pay(r):\n    pass\n'],
    ['NestJS', 'package.json', '{"dependencies":{"@nestjs/core":"1"}}', 'a.ts', 'class A {}\n', "import { Public as Open } from './p';\n@Open()\nclass A {}\n"],
    ['a multi-line import', 'requirements.txt', 'django\n', 'views.py', 'x = 1\n', 'from django.views.decorators.csrf import (\n    csrf_exempt as hook,\n)\nx = 1\n'],
  ])('fails on an opt-out imported under another name: %s', (_, manifestFile, manifest, file, before, after) => {
    const p = repo({ [manifestFile]: manifest, [file]: before });
    expect(types(p.check({ [file]: after }).waiting)).toContain('OPT_OUT_ADDED');
  });

  const pom = '<artifactId>spring-boot-starter-web</artifactId>';
  const chain = (matcher: string, rest = '            .anyRequest().authenticated()') => `class S {\n  void c(HttpSecurity http) {\n    http.authorizeHttpRequests(a -> a\n            .requestMatchers(${matcher})\n            .permitAll()\n${rest}\n    );\n  }\n}\n`;
  it('fails when a permitAll matcher split over lines is widened', () => {
    const p = repo({ 'pom.xml': pom, 'S.java': chain('"/public/**"') });
    expect(types(p.check({ 'S.java': chain('"/**"') }).waiting)).toContain('OPT_OUT_ADDED');
  });
  it('fails when a requirement of the filter chain is removed', () => {
    const p = repo({ 'pom.xml': pom, 'S.java': chain('"/public/**"') });
    expect(types(p.check({ 'S.java': chain('"/public/**"', '') }).waiting)).toContain('DECLARATION_REMOVED');
  });
});

describe('bypasses of the registration fixes', () => {
  const protectedRoute = 'app.get("/admin/users", requireAuth, list);';
  const loop = 'for (const [m, p, f] of [["get", "/admin/users", list]]) app[m](p, f);';

  it('fails when a decoy stands in and the application is now only partly read', () => {
    const p = repo({ 'package.json': pkg, 'app.js': express(protectedRoute) });
    const result = p.check({ 'app.js': express(loop), 'decoy.js': express(`${protectedRoute}\napp.get(dynamicPath, ping);`) });
    expect(result.status).toBe('REVIEW_REQUIRED');
    expect(result.waiting.map(r => r.type)).toContain('ROUTE_UNREAD');
  });

  it.each([
    ['an array', "app.use(['/zzz'], requireAuth);"],
    ['a regular expression', 'app.use(/^\\/zzz/, requireAuth);'],
    ['a call', "app.use(String('/zzz'), requireAuth);"],
    ['a condition', "app.use(flag ? '/zzz' : '/', requireAuth);"],
  ])('fails on a mount path written as %s', (_, line) => {
    const p = repo({ 'package.json': pkg, 'app.js': express('app.use(requireAuth);\napp.get("/admin/users", list);') });
    expect(p.check({ 'app.js': express(`${line}\napp.get("/admin/users", list);`) }).status).toBe('REVIEW_REQUIRED');
  });

  it.each([
    ['CommonJS', "const { P } = require('./paths');", "exports.P = '/admin';", "exports.P = '/zzz';"],
    ['a module object', "const paths = require('./paths');\nconst P = paths.P;", "module.exports = { P: '/admin' };", "module.exports = { P: '/zzz' };"],
    ['ES modules', "import { P } from './paths';", "export const P = '/admin';", "export const P = '/zzz';"],
  ])('fails when an imported mount path changes: %s', (_, load, before, after) => {
    const p = repo({ 'package.json': pkg, 'paths.js': before, 'app.js': express(`${load}\napp.use(P, requireAuth);\napp.get("/admin/users", list);`) });
    expect(p.check({ 'paths.js': after }).status).toBe('REVIEW_REQUIRED');
  });

  it.each([
    ['a catch-all method', protectedRoute, `app.all("/admin/users", list);\n${protectedRoute}`],
    ['another parameter name', 'app.get("/u/:id", requireAuth, show);', 'app.get("/u/:x", show);\napp.get("/u/:id", requireAuth, show);'],
  ])('fails when a route is shadowed by %s', (_, before, after) => {
    const p = repo({ 'package.json': pkg, 'app.js': express(before) });
    expect(p.check({ 'app.js': express(after) }).waiting.map(r => r.type)).toContain('ROUTE_SHADOWED');
  });

  const pom = '<artifactId>spring-boot-starter-web</artifactId>';
  const chain = (body: string) => `class S {\n  void c(HttpSecurity http) {\n    http.authorizeHttpRequests(a -> a\n${body}\n    );\n  }\n}\n`;
  // A controller makes the project readable, so a harmless change can end in PASS.
  const controller = '@RestController\nclass C { @GetMapping("/a") String a() { return ""; } }\n';
  const spring = (before: string, after: string) => { const p = repo({ 'pom.xml': pom, 'C.java': controller, 'S.java': chain(before) }); return p.check({ 'S.java': chain(after) }); };
  it.each([
    ['several matcher lines', '.requestMatchers("/public/a",\n"/public/b").permitAll()', '"/public/a"', '"/**"'],
    ['several matcher lines and a role', '.requestMatchers("/**",\n"/b").hasRole("ADMIN")', '"/**"', '"/nothing"'],
    ['a trailing dot', '.requestMatchers("/public/**").\npermitAll()', '"/public/**"', '"/**"'],
    ['a comment ending in a semicolon', '.requestMatchers("/public/**") // open;\n.permitAll()', '"/public/**"', '"/**"'],
    ['a comment ending in a brace', '.requestMatchers("/public/**") // open {\n.permitAll()', '"/public/**"', '"/**"'],
  ])('fails when a filter-chain matcher widens across %s', (_, body, from, to) => {
    expect(spring(body, body.replace(from, to)).status).toBe('REVIEW_REQUIRED');
  });

  it('stays quiet when a comment or a stricter matcher is added above', () => {
    const body = '.requestMatchers("/public/**").permitAll()\n.requestMatchers("/admin/**").hasRole("ADMIN")\n.anyRequest().authenticated()';
    expect(spring(body, `// the order matters\n.requestMatchers("/private/**").denyAll()\n${body}`).status).toBe('PASS');
  });

  it('fails on a new use of an alias the base already imported', () => {
    const nest = '{"dependencies":{"@nestjs/core":"1"}}';
    const p = repo({ 'package.json': nest, 'c.ts': "import { Public as Open } from './d';\nclass C { a() {} }\n" });
    expect(p.check({ 'c.ts': "import { Public as Open } from './d';\nclass C { @Open() a() {} }\n" }).waiting.map(r => r.type)).toContain('OPT_OUT_ADDED');
  });
});

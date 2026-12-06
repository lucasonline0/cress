import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProject, formatCheck, formatCheckMarkdown } from '../src/multiframework/check.js';
import { findProtections } from '../src/multiframework/protections.js';
import { createLock } from '../src/multiframework/lock.js';
import { analyzeProject } from '../src/multiframework/project.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function repo(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'cress-unlinked-')); roots.push(root);
  const write = (next: Record<string, string>) => { for (const [file, content] of Object.entries(next)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), content); } };
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
  write(files); git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'base');
  return { root, check: (next: Record<string, string> = {}) => { write(next); return checkProject(root, 'main'); } };
}

// Shape of spring-petclinic-rest: mappings live on a generated interface that is not in the source tree.
const pom = '<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>';
const root = 'package x;\n@RestController\npublic class RootRestController {\n  @RequestMapping(value = "/")\n  public void home() {}\n}\n';
const owners = (annotation: string) => `package x;\n@RestController\n@RequestMapping("api")\npublic class OwnerRestController implements OwnersApi {\n  ${annotation}\n  @Override\n  public ResponseEntity<Void> deleteOwner(Integer id) { return null; }\n}\n`;
const guard = '@PreAuthorize("hasRole(@roles.OWNER_ADMIN)")';
const petclinic = () => repo({ 'pom.xml': pom, 'src/main/java/x/RootRestController.java': root, 'src/main/java/x/OwnerRestController.java': owners(guard) });
const file = 'src/main/java/x/OwnerRestController.java';

describe('a controller whose mappings come from an interface', () => {
  it('fails when its protection is deleted, and can be approved', () => {
    const result = petclinic().check({ [file]: owners('') });
    expect(result.status).toBe('REVIEW_REQUIRED');
    expect(result.removals.map(r => `${r.type} ${r.method} ${r.path}`)).toEqual([`DECLARATION_REMOVED SOURCE ${file}`]);
    expect(result.removals[0]!.declaration).toContain('@PreAuthorize');
    expect(result.removals[0]!.declaration).not.toContain('OWNER_ADMIN)")');
  });
  it('fails when it is only commented out', () => {
    expect(petclinic().check({ [file]: owners(`// ${guard}`) }).status).toBe('REVIEW_REQUIRED');
  });
  it('fails when the expression is weakened', () => {
    expect(petclinic().check({ [file]: owners('@PreAuthorize("isAnonymous()")') }).status).toBe('REVIEW_REQUIRED');
  });
  it('ignores reformatting', () => {
    expect(petclinic().check({ [file]: owners('@PreAuthorize( "hasRole(@roles.OWNER_ADMIN)" )') }).removals).toEqual([]);
  });
  it('is reported as partially read and never as a clean PASS', () => {
    const result = petclinic().check();
    expect(result.status).toBe('PASS');
    expect(result.support[0]).toMatchObject({ level: 'partial', framework: 'spring' });
    expect(result.support[0]!.reasons.join(' ')).toMatch(/not tied to a route.*OwnerRestController/);
    expect(formatCheck(result)).toContain('PASS (partially read):');
    expect(formatCheck(result)).not.toContain('PASS: No differences');
    expect(formatCheckMarkdown(result)).toContain('Partially read');
  });
  it('is reported as partially read without any protection', () => {
    const result = petclinic().check({ [file]: owners('') });
    expect(result.support[0]!.reasons.join(' ')).toMatch(/controller.*no route that was read.*OwnerRestController/);
  });
});

const json = (dependency: string) => `{"dependencies":{"${dependency}":"1"}}`;
describe.each<[string, Record<string, string>, string, string]>([
  ['nestjs', { 'package.json': json('@nestjs/core') }, 'src/a.ts', 'export class A {\n  @UseGuards(AuthGuard)\n  run() {}\n}\n'],
  ['express', { 'package.json': json('express') }, 'a.js', 'register(table, [\n  passportConfig.isAuthenticated,\n  handler]);\n'],
  ['hono', { 'package.json': json('hono') }, 'a.ts', 'export const route = define({\n  guard: requireAuthentication({ apiKeyPermissions: ["x"] }),\n});\n'],
  ['fastapi', { 'requirements.txt': 'fastapi\n' }, 'a.py', 'CurrentUser = Annotated[User,\n  Depends(get_current_user)]\n'],
  ['django', { 'requirements.txt': 'django\n' }, 'a.py', '@login_required\ndef view(request):\n    pass\n'],
  ['flask', { 'requirements.txt': 'flask\n' }, 'a.py', '@jwt_required()\ndef view():\n    pass\n'],
  ['laravel', { 'composer.json': '{"require":{"laravel/framework":"11"}}' }, 'app/A.php', "<?php\nclass A { function x() {\n  $this->authorize('update', $post);\n} }\n"],
  ['rails', { 'Gemfile': "gem 'rails'\n" }, 'app/controllers/a.rb', 'class A < Base\n  before_action :authenticate_user!\nend\n'],
  ['aspnet', { 'a.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>' }, 'A.cs', 'public class A {\n  [Authorize(Roles = "admin")]\n  public void X() {}\n}\n'],
  ['go', { 'go.mod': 'module x\nrequire github.com/gin-gonic/gin v1.0.0\n' }, 'a.go', 'package a\nfunc setup(r R) {\n  wrap(r,\n    middleware.RequireAuth())\n}\n'],
  ['rust', { 'Cargo.toml': '[dependencies]\naxum = "0.7"\n' }, 'src/a.rs', 'fn build(r: R) -> R {\n  r.layer(\n    RequireAuthorizationLayer::new())\n}\n'],
])('a protection no read route carries: %s', (_, manifest, name, source) => {
  it('fails when removed', () => {
    const body = source.split('\n').filter(l => !/UseGuards|isAuthenticated|requireAuthentication|Depends|login_required|jwt_required|authorize|authenticate_user|Authorize|RequireAuth|RequireAuthorization/.test(l)).join('\n');
    const result = repo({ ...manifest, [name]: source }).check({ [name]: body });
    expect(result.removals.map(r => r.type)).toContain('DECLARATION_REMOVED');
  });
});

describe('what is not a removed protection', () => {
  it.each([
    ['an import', "import { requireAuth } from './auth';\n"],
    ['a definition', 'function requireAuth(req, res, next) { next(); }\n'],
    ['a string', 'log("requireAuth");\n'],
  ])('%s', (_, source) => {
    expect(repo({ 'package.json': json('express'), 'a.js': source }).check({ 'a.js': '\n' }).removals).toEqual([]);
  });
  it('a guard on a read route is reported once, by the route', () => {
    const app = (g: string) => `const express = require("express");\nconst app = express();\napp.get("/a", ${g}h);\n`;
    const result = repo({ 'package.json': json('express'), 'a.js': app('requireAuth, ') }).check({ 'a.js': app('') });
    expect(result.removals.map(r => r.method)).toEqual(['GET']);
  });
});

const mani = { cs: { 'a.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>' }, php: { 'composer.json': '{"require":{"laravel/framework":"11"}}' },
  py: { 'requirements.txt': 'django\n' }, rb: { 'Gemfile': "gem 'rails'\n" }, js: { 'package.json': json('express') }, java: { 'pom.xml': pom },
  rs: { 'Cargo.toml': '[dependencies]\naxum = "0.7"\n' }, go: { 'go.mod': 'module x\nrequire github.com/gin-gonic/gin v1.0.0\n' } };
const removedBy = (manifest: Record<string, string>, name: string, before: string, after: string) => repo({ ...manifest, [name]: before }).check({ [name]: after }).removals;

describe('review: removals that still passed', () => {
  it.each<[string, Record<string, string>, string, string, string]>([
    ['guard moved to another method', mani.java, 'src/main/java/C.java', 'class C {\n @PreAuthorize("x")\n void del() {}\n void n() {}\n}\n', 'class C {\n void del() {}\n @PreAuthorize("x")\n void n() {}\n}\n'],
    ['second C# attribute', mani.cs, 'A.cs', 'class A {\n [Obsolete, Authorize]\n void X() {}\n}\n', 'class A {\n [Obsolete]\n void X() {}\n}\n'],
    ['stacked C# attribute', mani.cs, 'A.cs', 'class A {\n [Obsolete][Authorize]\n void X() {}\n}\n', 'class A {\n [Obsolete]\n void X() {}\n}\n'],
    ['AuthorizeAttribute', mani.cs, 'A.cs', 'class A {\n [AuthorizeAttribute]\n void X() {}\n}\n', 'class A {\n void X() {}\n}\n'],
    ['second PHP attribute', mani.php, 'a.php', "<?php\n#[Foo, IsGranted('A')]\nfunction x() {}\n", '<?php\n#[Foo]\nfunction x() {}\n'],
    ['qualified PHP attribute', mani.php, 'a.php', "<?php\n#[\\Sensio\\IsGranted('A')]\nfunction x() {}\n", '<?php\nfunction x() {}\n'],
    ['mixin', mani.py, 'a.py', 'class V(LoginRequiredMixin, View):\n    pass\n', 'class V(View):\n    pass\n'],
    ['method_decorator', mani.py, 'a.py', "@method_decorator(login_required, name='dispatch')\nclass V: pass\n", 'class V: pass\n'],
    ['wrapped view', mani.py, 'a.py', "p = path('a', login_required(views.a))\n", "p = path('a', views.a)\n"],
    ['DRF permission in a list', mani.py, 'a.py', 'permission_classes = [HasScope("a"),\n    IsAdminUser,\n]\n', 'permission_classes = [HasScope("a"),\n]\n'],
    ['DRF get_permissions', mani.py, 'a.py', 'def get_permissions(self):\n    return [IsAdminUser()]\n', 'def get_permissions(self):\n    return []\n'],
    ['middleware array', mani.php, 'a.php', "<?php\n$this->middleware(['web', 'auth']);\n", "<?php\n$this->middleware(['web']);\n"],
    ['Gate::authorize', mani.php, 'a.php', "<?php\nGate::authorize('x');\n", '<?php\n'],
    ['denyAccessUnlessGranted', mani.php, 'a.php', "<?php\n$this->denyAccessUnlessGranted('A');\n", '<?php\n'],
    ['second before_action symbol', mani.rb, 'a.rb', 'before_action :set_x, :require_login\n', 'before_action :set_x\n'],
    ['before_action with parentheses', mani.rb, 'a.rb', 'before_action(:require_login)\n', '\n'],
    ['before_action narrowed', mani.rb, 'a.rb', 'before_action :require_login, only: [:destroy, :update]\n', 'before_action :require_login, only: [:update]\n'],
    ['fastify.authenticate', mani.js, 'a.js', 'x({ preHandler: [fastify.authenticate] });\n', 'x({ preHandler: [] });\n'],
    ['Rack use', mani.rb, 'a.rb', 'use AuthMiddleware\n', '\n'],
    ['JS use(', mani.js, 'a.js', '  use(requireAuth);\n', '\n'],
    ['production folder named spec', mani.java, 'src/main/java/x/spec/C.java', '@PreAuthorize("x")\nclass C {}\n', 'class C {}\n'],
    ['production class ending in Test', mani.java, 'src/main/java/x/LoadTest.java', '@PreAuthorize("x")\nclass LoadTest {}\n', 'class LoadTest {}\n'],
    ['ternary', mani.js, 'a.js', 'register(x ? requireAuth : noop);\n', 'register(x ? noop : noop);\n'],
    ['Rust lifetimes', mani.rs, 'src/a.rs', "fn b<'a>(r: R) { r.layer(RequireAuthorizationLayer::new()).with::<'a>() }\n", "fn b<'a>(r: R) { r.with::<'a>() }\n"],
    ['regex with a backtick', mani.js, 'a.js', 'const r = /`/;\nuse(requireAuth);\nconst s = `t`;\n', 'const r = /`/;\nconst s = `t`;\n'],
    ['Kotlin', mani.java, 'src/main/kotlin/C.kt', '@PreAuthorize("x")\nclass C\n', 'class C\n'],
  ])('fails: %s', (_, manifest, name, before, after) => {
    expect(removedBy(manifest, name, before, after).map(r => r.type)).toContain('DECLARATION_REMOVED');
  });

  it.each<[string, Record<string, string>, string, string]>([
    ['destructured require', mani.js, 'a.js', 'const { requireAuth } = require("./auth");\n'],
    ['Java method definition', mani.java, 'src/main/java/C.java', 'class C {\n public boolean isAuthenticated() { return true; }\n}\n'],
    ['Go method definition', mani.go, 'a.go', 'package a\nfunc (s *S) requireAuth() {}\n'],
    ['React state', mani.js, 'a.tsx', 'const [isAuthenticated, set] = useState(false);\n'],
  ])('stays quiet: %s', (_, manifest, name, before) => {
    expect(removedBy(manifest, name, before, '\n')).toEqual([]);
  });

  it('an unbalanced parenthesis in a regex does not capture the rest of the file', () => {
    expect(removedBy(mani.js, 'a.js', 'isAuthorized(/\\(\\(/);\nlet a = 1;\n', 'isAuthorized(/\\(\\(/);\nlet a = 2;\n')).toEqual([]);
  });

  it('marks protections outside every application as partially read', () => {
    const result = repo({ 'api/pom.xml': pom, 'api/src/main/java/R.java': root, 'shared/src/main/java/C.java': '@PreAuthorize("x")\nclass C {}\n' }).check();
    expect(result.support.flatMap(n => n.reasons).join(' ')).toContain('shared/src/main/java/C.java');
  });
});

describe('second review', () => {
  it.each<[string, Record<string, string>, string, string, string]>([
    ['Go negated condition', mani.go, 'a.go', 'package a\nfunc remove(r R) {\n if !isAuthorized(r) {\n  return\n }\n del()\n}\n', 'package a\nfunc remove(r R) {\n del()\n}\n'],
    ['Rust negated condition', mani.rs, 'src/a.rs', 'fn f(r: R) {\n if !isAuthorized(&r) {\n  return;\n }\n}\n', 'fn f(r: R) {\n}\n'],
    ['bare reference in tsx', mani.js, 'a.tsx', "r.use('/admin/*', requireAuth);\n", "r.use('/admin/*');\n"],
    ['array reference in tsx', mani.js, 'a.tsx', 'x({ middleware: [requireAuth] });\n', 'x({ middleware: [] });\n'],
    ['authenticateToken', mani.js, 'a.js', 'reg(table, authenticateToken, h);\n', 'reg(table, h);\n'],
    ['Laravel $middleware property', mani.php, 'a.php', "<?php\nclass A { protected $middleware = ['auth']; }\n", '<?php\nclass A { }\n'],
    ["Laravel 'middleware' key", mani.php, 'a.php', "<?php\n$x = ['middleware' => 'auth'];\n", '<?php\n$x = [];\n'],
    ['multi-line option switched off', mani.js, 'a.js', 'x({\n  requireAuth: true });\n', 'x({\n  requireAuth: false });\n'],
    ['widened regex argument', mani.js, 'a.js', 'x(requireAuth({ skip: /^\\/health$/ }));\n', 'x(requireAuth({ skip: /.*/ }));\n'],
    ['regex-looking string', mani.js, 'a.js', "log('=/', requireAuth, '/');\n", "log('=/', '/');\n"],
  ])('fails: %s', (_, manifest, name, before, after) => {
    expect(removedBy(manifest, name, before, after).map(r => r.type)).toContain('DECLARATION_REMOVED');
  });

  it.each<[string, Record<string, string>, string, string, string]>([
    ['body of a wrapped handler', mani.js, 'a.ts', 'export const remove = requireAuth(async (user) => {\n  await db.del(user.id);\n});\n', 'export const remove = requireAuth(async (user) => {\n  await db.delete(user.id);\n});\n'],
    ['body of a Go closure', mani.go, 'a.go', 'package a\nvar h = RequireAuth(func(w W) {\n a()\n})\n', 'package a\nvar h = RequireAuth(func(w W) {\n b()\n})\n'],
    ['reformatting with a trailing comma and other quotes', mani.js, 'a.js', "x(requireRole('a', 'b'));\n", 'x(requireRole(\n  "a",\n  "b",\n));\n'],
  ])('stays quiet: %s', (_, manifest, name, before, after) => {
    expect(removedBy(manifest, name, before, after)).toEqual([]);
  });

  it('still sees the options of a wrapper', () => {
    const wrap = (role: string) => `export const h = requireRole('${role}', async () => {\n  run();\n});\n`;
    expect(removedBy(mani.js, 'a.ts', wrap('admin'), wrap('guest'))).toHaveLength(1);
  });

  it.each([
    ['nested calls on one line', `${'verifyToken(function(){'.repeat(20000)}${'}'.repeat(40000)}\n`],
    ['long arguments', `${`verifyToken(${'a,'.repeat(3000)}`.repeat(200)}\n`],
    ['unclosed regex openings', `${'=/[a'.repeat(50000)}\n`],
    ['unclosed comment openings', `${'/*a'.repeat(100000)}\n`],
  ])('finishes on huge input: %s', (_, content) => {
    const started = Date.now();
    findProtections([{ file: 'a.js', content }], { routes: [], globalDeclarations: [] });
    expect(Date.now() - started).toBeLessThan(5000);
  }, 20000);

  it('does not print a Ruby percent literal', () => {
    const [removal] = removedBy(mani.rb, 'a.rb', 'before_action :require_token, token: %q|hunter2secret|\n', '\n');
    expect(removal!.declaration).not.toContain('hunter2');
  });
});

describe('a notice that comes only from unlinked protections', () => {
  const app = (route: string) => `const express = require("express");\nconst app = express();\n${route}\nregister(table, [requireRole("x"),\n  h]);\n`;
  it('does not turn a deleted route into an unread one', () => {
    const other = 'app.get("/health", h);';
    const result = repo({ 'package.json': json('express'), 'a.js': app(`${other}\napp.get("/a", requireAuth, h);`) }).check({ 'a.js': app(other) });
    expect(result.support).toHaveLength(1);
    expect(result.removals.map(r => `${r.type} ${r.method} ${r.path}`)).toEqual(['ROUTE_REMOVED GET /a']);
    expect(result.removals[0]!.declaration).toContain('requireAuth');
  });
  it('leaves cress.lock coverage as it was', () => {
    const p = repo({ 'package.json': json('express'), 'a.js': app('app.get("/a", h);') });
    expect(createLock(analyzeProject(p.root)).applications.map(a => a.coverage)).toEqual(['read']);
  });
});

describe('third review: openings that must not hide code', () => {
  it.each<[string, Record<string, string>, string, string]>([
    ['Go raw string ending in a backslash', mani.go, 'a.go', 'package a\nvar s = strings.ReplaceAll(p, `\\`, "/")\nfunc f(g G) {\n  g.Use(AuthMiddleware())\n}\nvar t = `json:"n"`\n'],
    ['/* in JSX text', mani.js, 'a.tsx', 'const a = <p>under /admin/* only</p>;\nuse(requireAuth);\nconst b = <p>{/* end */}</p>;\n'],
    ['regex after return', mani.js, 'a.js', 'function t(p) { return /\\/*$/.test(p); }\nuse(requireAuth);\n/* end */\n'],
    ['regex after an arrow', mani.js, 'a.js', 'const t = (p) => /\\/*$/.test(p);\nuse(requireAuth);\n/* end */\n'],
    ['nested template', mani.js, 'a.js', 'const s = `${d ? `${d}/*` : "*"}`;\nuse(requireAuth);\n/* end */\n'],
    ['Ruby word list with /*', mani.rb, 'a.rb', 'x = %w[/admin/*]\nbefore_action :require_login\ny = %w[*/]\n'],
  ])('fails: %s', (_, manifest, name, before) => {
    const after = before.split('\n').filter(l => !/AuthMiddleware|requireAuth|require_login/.test(l)).join('\n');
    expect(removedBy(manifest, name, before, after).map(r => r.type)).toContain('DECLARATION_REMOVED');
  });
});

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProject, formatCheck, formatCheckMarkdown } from '../src/multiframework/check.js';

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

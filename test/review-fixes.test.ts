import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLock } from '../src/multiframework/lock.js';
import { compareProjectAnalyses } from '../src/multiframework/project-diff.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';

const pkg = '{"dependencies":{"express":"1"}}';
const app = (body: string) => `const express = require("express"); const app = express();\n${body}\n`;
const scan = (body: string) => analyzeProjectSources('/p', [{ file: 'package.json', content: pkg }, { file: 'app.js', content: app(body) }]);
const noise = 'app.use(cors()); app.use(bodyParser.json()); app.use(express.urlencoded({ extended: true })); app.use(pinoLogger()); app.use(helmet());';

describe('middleware unrelated to access', () => {
  it('stays out of cress.lock while access middleware stays in', () => {
    const lock = createLock(scan(`${noise} app.use(requireUser); app.get("/a", rateLimit(), csrf(), h);`));
    expect(lock.routes[0]!.guards.map(g => g.expression).sort()).toEqual(['csrf()', 'rateLimit()', 'requireUser']);
    expect(lock.global.map(g => g.expression)).not.toContain('cors()');
  });
  it('is not reported as a removed declaration against a base', () => {
    const changes = compareProjectAnalyses(scan(`${noise} app.get("/a", h);`), scan('app.get("/a", h);'), 'main').changes;
    expect(changes).toEqual([]);
  });
  it('is still listed by scan', () => {
    expect(scan(`${noise} app.get("/a", h);`).routes[0]!.declarations.map(d => d.expression)).toContain('cors()');
  });
});

describe('check and file output messages', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  const project = (body: string) => {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-review-')); roots.push(root);
    writeFileSync(path.join(root, 'package.json'), pkg); writeFileSync(path.join(root, 'app.js'), app(body));
    return root;
  };
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli.ts'), ...args], { encoding: 'utf8' });

  it('does not say nothing needs review above a sibling route that needs review', () => {
    const root = project('app.get("/a/1", requireUser, x); app.get("/a/2", requireUser, y); app.get("/a/3", z);');
    run('lock', root);
    for (const format of ['terminal', 'markdown']) {
      const result = run('check', root, '--format', format);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Sibling routes: review required');
      expect(result.stdout).not.toContain('No differences that require review');
      expect(result.stdout).toContain('1 sibling difference(s) need reading');
    }
  }, 60_000);

  it('explains an existing output file instead of printing EEXIST, and keeps the file', () => {
    const root = project('app.get("/a", requireUser, h);');
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base'); run('lock', root);
    writeFileSync(path.join(root, '.cress.json'), JSON.stringify({ policies: [], accessMatrix: { profiles: ['A'], entries: [{ framework: 'express', application: '.', method: 'GET', path: '/a', expectations: [{ profile: 'A', access: 'allow' }], requiredDeclarations: [] }] } }));
    const output = path.join(root, 'out'); writeFileSync(output, 'keep');
    for (const args of [['report', root, '--base', 'HEAD'], ['role-tests', root]]) {
      const result = run(...args, '--output', output);
      expect([result.status, result.stderr.trim()]).toEqual([1, `${output} already exists. Choose a new file or remove it first.`]);
      expect(readFileSync(output, 'utf8')).toBe('keep');
    }
  }, 60_000);
});

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatCheckMarkdown, type CheckResult } from '../src/multiframework/check.js';
import { parseLock } from '../src/multiframework/lock.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';

const hostile = 'GET\n::ERROR::X @OCTOCAT [A](HTTP://EVIL.TEST)';
/** What Markdown would render: everything outside code spans. */
const rendered = (markdown: string) => markdown.replace(/`[^`\n]*`/g, '');
const python = (method: string) => analyzeProjectSources(tmpdir(), [
  { file: 'requirements.txt', content: 'fastapi\n' },
  { file: 'main.py', content: `from fastapi import FastAPI\napp = FastAPI()\n@app.api_route("/a", methods=[${JSON.stringify(method)}])\ndef a():\n    return 1\n` },
]);

describe('the method field', () => {
  it.each([['newlines and mentions', hostile], ['a space', 'GET @team'], ['markup', '<IMG>'], ['a legacy command', '##[ERROR]'], ['an oversized word', 'A'.repeat(200)]])('is unresolved when source puts %s in it', (_, method) => {
    expect(python(method).routes.map(r => r.method)).toEqual(['UNRESOLVED']);
  });

  it('keeps ordinary methods', () => {
    expect(python('post').routes.map(r => r.method)).toEqual(['POST']);
  });

  const lock = (route: object, application: object = {}) => JSON.stringify({ lockVersion: 1, applications: [{ application: '.', framework: 'fastapi', coverage: 'full', ...application }], global: [], routes: [{ application: '.', framework: 'fastapi', method: 'GET', path: '/a', handler: 'a', file: 'main.py', guards: [], ...route }] });
  it.each([['method', lock({ method: hostile })], ['lowercase method', lock({ method: 'get @x' })], ['route framework', lock({ framework: '@octocat' })], ['application framework', lock({}, { framework: '@octocat' })]])('rejects a lock with a forged %s', (_, text) => {
    expect(() => parseLock(text)).toThrow('not a valid lock');
  });
  it('accepts a well-formed lock', () => { expect(parseLock(lock({})).routes).toHaveLength(1); });

  it('is inert in every section of the comment', () => {
    const at = { application: '.', framework: '@octocat', method: '@octocat', path: '/a', file: 'f' };
    const result = {
      status: 'REVIEW_REQUIRED', support: [{ application: '.', framework: '@octocat', level: 'partial', reasons: ['r'] }], causes: [],
      removals: [{ ...at, id: 'i', type: 'DECLARATION_REMOVED', declaration: 'd' }],
      lock: { present: true, changes: [{ ...at, type: 'GUARD_REMOVED', handler: 'h' }] },
      diff: { changes: [{ ...at, type: 'ROUTE_ADDED', before: null, after: null }] },
      anomalies: [{ ...at, expression: 'e', declaring: 1, siblings: 2 }],
      policies: [{ status: 'UNKNOWN', policy: at }], redaction: null,
    } as unknown as CheckResult;
    expect(rendered(formatCheckMarkdown(result))).not.toContain('@octocat');
  });
});

describe.skipIf(process.platform === 'win32')('Action log', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  function run(script: string) {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-log-')); roots.push(root); mkdirSync(path.join(root, 'p'));
    writeFileSync(path.join(root, 'cli.js'), script);
    writeFileSync(path.join(root, 'gh'), '#!/usr/bin/env bash\nexit 0\n'); chmodSync(path.join(root, 'gh'), 0o755);
    const result = spawnSync('bash', ['-c', 'exec bash "$0" 2>&1', path.resolve('scripts/action.sh')], { encoding: 'utf8', env: { PATH: `${root}:${process.env.PATH}`, CRESS_CLI: path.join(root, 'cli.js'), CRESS_PATH: root, GITHUB_REPOSITORY: 'o/r' } });
    return result.stdout;
  }
  /** Lines the runner would still read as commands. */
  function commands(log: string) {
    let token: string | null = null; const found: string[] = [];
    for (const line of log.split('\n')) {
      if (token !== null) { if (line === `::${token}::`) token = null; continue; }
      const stop = line.match(/^::stop-commands::(.+)$/);
      if (stop) token = stop[1]!; else if (/^\s*(?:::|##\[)/.test(line)) found.push(line);
    }
    return { found, open: token };
  }
  it.each([
    ['the report', "process.stdout.write('::add-mask::x\\n##[error]y\\n')"],
    ['error output of a finished check', "process.stderr.write('::warning::forged\\n'); process.stdout.write('ok\\n')"],
  ])('runs no command found in %s', (_, script) => {
    expect(commands(run(script))).toEqual({ found: [], open: null });
  });
  it('runs only its own error after a failed analysis', () => {
    expect(commands(run("process.stderr.write('::warning::forged\\n'); process.exit(1)"))).toEqual({ found: ['::error::cress check could not complete (exit 1).'], open: null });
  });
  it('uses a new token on every run', () => {
    const token = () => run("process.stdout.write('ok\\n')").match(/::stop-commands::(.+)/)?.[1];
    const first = token(); expect(first).toBeDefined(); expect(token()).not.toBe(first);
  });
});

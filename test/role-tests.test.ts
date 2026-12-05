import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLock } from '../src/multiframework/lock.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';
import { generateRoleTests, roleVariable } from '../src/multiframework/role-tests.js';

const lock = createLock(analyzeProjectSources('/p', [
  { file: 'package.json', content: '{"dependencies":{"express":"1"}}' },
  { file: 'app.js', content: 'const express = require("express"); const app = express(); app.get("/admin", requireAdmin, a); app.delete("/users/:id", requireAdmin, b);' },
]));
const entry = (method: string, routePath: string, expectations: Array<{ profile: string; access: 'allow' | 'deny' | 'conditional'; condition?: string }>) =>
  ({ framework: 'express' as const, application: '.', method, path: routePath, expectations, requiredDeclarations: [] });
const matrix = { profiles: ['Admin', 'Member'], entries: [
  entry('GET', '/admin', [{ profile: 'Admin', access: 'allow' }, { profile: 'Member', access: 'deny' }]),
  entry('DELETE', '/users/:id', [{ profile: 'Member', access: 'deny' }, { profile: 'Admin', access: 'conditional', condition: 'own organization' }]),
  entry('GET', '/gone', [{ profile: 'Member', access: 'deny' }]),
] };

describe('role tests', () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const step of cleanup.splice(0)) step(); });

  /** Run the generated file with `node --test` and report its exit code and output. */
  function execute(env: Record<string, string>) {
    const directory = mkdtempSync(path.join(tmpdir(), 'cress-roles-'));
    cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'roles.test.mjs');
    writeFileSync(file, generateRoleTests(lock, matrix).code);
    return new Promise<{ status: number | null; output: string }>(resolve => {
      const child = spawn(process.execPath, ['--test', '--test-reporter=tap', file], { env: { PATH: process.env.PATH, ...env } });
      let output = ''; child.stdout.on('data', chunk => output += chunk); child.stderr.on('data', chunk => output += chunk);
      child.on('close', status => resolve({ status, output }));
    });
  }
  async function serve(memberStatus: number) {
    const seen: string[] = [];
    const server: Server = createServer((request, response) => {
      seen.push(`${request.method} ${request.url} ${request.headers.authorization}`);
      response.statusCode = request.headers.authorization === 'Bearer admin' ? 200 : memberStatus; response.end();
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    cleanup.push(() => server.close());
    return { seen, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  }
  const credentials = { [roleVariable('Admin')]: 'Bearer admin', [roleVariable('Member')]: 'Bearer member', CRESS_PARAM_ID: '7', CRESS_ALLOW_WRITES: '1' };

  it('lists what it covers and what it leaves out, with no unfinished placeholders', () => {
    const { code, cases, omitted } = generateRoleTests(lock, matrix);
    expect(cases).toBe(4);
    expect(omitted).toEqual(['GET /gone (express .): the expectation matches no single route in the lock.']);
    expect(code).toContain('own organization');
    expect(code).not.toMatch(/TODO/);
  });
  it('passes when a local server matches the expectations and fails when it does not', async () => {
    const good = await serve(403);
    const passed = await execute({ CRESS_TEST_BASE_URL: good.url, ...credentials });
    expect(passed.status).toBe(0);
    expect(good.seen.sort()).toEqual(['DELETE /users/7 Bearer member', 'GET /admin Bearer admin', 'GET /admin Bearer member']);
    const open = await serve(200);
    expect((await execute({ CRESS_TEST_BASE_URL: open.url, ...credentials })).status).not.toBe(0);
  }, 40_000);
  it('sends nothing to a host that is not this machine', async () => {
    for (const url of ['https://example.com', 'http://localhost.evil.test', 'http://127.0.0.1@evil.test', 'http://10.0.0.1']) {
      const result = await execute({ CRESS_TEST_BASE_URL: url, ...credentials });
      expect([url, result.status === 0, result.output.includes('only against this machine')]).toEqual([url, false, true]);
    }
  }, 60_000);
  it('skips, rather than passes, without a base URL or credentials', async () => {
    const server = await serve(403);
    const none = await execute({});
    expect(none.output).toMatch(/# skipped 5/);
    const anonymous = await execute({ CRESS_TEST_BASE_URL: server.url });
    expect([anonymous.status, server.seen]).toEqual([0, []]);
  }, 40_000);
});

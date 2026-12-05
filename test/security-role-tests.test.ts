import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Lock } from '../src/multiframework/lock.js';
import { generateRoleTests } from '../src/multiframework/role-tests.js';

const generate = (routePath: string) => generateRoleTests(
  { lockVersion: 1, applications: [], global: [], routes: [{ application: '.', framework: 'express', method: 'DELETE', path: routePath, handler: 'h', file: 'a.js', guards: [] }] } as Lock,
  { profiles: ['Admin'], entries: [{ framework: 'express', application: '.', method: 'DELETE', path: routePath, requiredDeclarations: [], expectations: [{ profile: 'Admin', access: 'deny' }] }] });

describe('role tests never send a credential elsewhere', () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const step of cleanup.splice(0)) step(); });
  async function serve(host: string, handle: (q: IncomingMessage, s: ServerResponse) => void) {
    const seen: string[] = [];
    const server = createServer((q, s) => { seen.push(`${q.method} ${q.url} ${q.headers.authorization}`); handle(q, s); });
    await new Promise<void>(done => server.listen(0, host, done));
    cleanup.push(() => server.close());
    return { seen, port: (server.address() as { port: number }).port };
  }
  function execute(code: string, env: Record<string, string>) {
    const directory = mkdtempSync(path.join(tmpdir(), 'cress-sec-'));
    cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'roles.test.mjs'); writeFileSync(file, code);
    return new Promise<number | null>(done => spawn(process.execPath, ['--test', file], { env: { PATH: process.env.PATH, CRESS_ROLE_ADMIN: 'Bearer s3cret', CRESS_ALLOW_WRITES: '1', ...env }, stdio: 'ignore' }).on('close', done));
  }

  const hostile = (port: number) => [
    `//127.0.0.2:\t${port}/x`, `/\\127.0.0.2:\t${port}/x`, `/\t/127.0.0.2:\t${port}/x`, `/\n/127.0.0.2/x`, '//attacker.example/x',
    '///attacker.example/x', '\\\\attacker.example\\x', 'http://attacker.example/x', ' //attacker.example/x', '@attacker.example/x', 'x',
  ];
  it('generates no case for a path that is not a plain absolute path', () => {
    for (const routePath of hostile(80)) {
      const { cases, omitted } = generate(routePath);
      expect([routePath, cases, omitted.length]).toEqual([routePath, 0, 1]);
    }
  });
  it('checks the resolved URL even if the file is edited to carry a hostile path', async () => {
    const other = await serve('127.0.0.2', (_q, s) => { s.statusCode = 403; s.end(); });
    const local = await serve('127.0.0.1', (_q, s) => { s.statusCode = 403; s.end(); });
    for (const routePath of hostile(other.port).slice(0, 4)) {
      const code = generate('/placeholder').code.replace('"path": "/placeholder"', `"path": ${JSON.stringify(routePath)}`);
      expect(code).toContain(JSON.stringify(routePath));
      expect([routePath, await execute(code, { CRESS_TEST_BASE_URL: `http://127.0.0.1:${local.port}` })]).toEqual([routePath, 1]);
    }
    expect([other.seen, local.seen]).toEqual([[], []]);
  }, 60_000);
  it('does not follow a redirect, and the redirect does not count as refused or allowed', async () => {
    const other = await serve('127.0.0.2', (_q, s) => { s.statusCode = 403; s.end(); });
    for (const status of [301, 302, 303, 307, 308]) {
      const local = await serve('127.0.0.1', (_q, s) => { s.writeHead(status, { location: `http://127.0.0.2:${other.port}/stolen` }); s.end(); });
      expect([status, await execute(generate('/a').code, { CRESS_TEST_BASE_URL: `http://127.0.0.1:${local.port}` }), local.seen.length]).toEqual([status, 1, 1]);
    }
    expect(other.seen).toEqual([]);
  }, 60_000);
  it('keeps a parameter value inside its segment', async () => {
    const local = await serve('127.0.0.1', (_q, s) => { s.statusCode = 403; s.end(); });
    for (const value of ['//127.0.0.2/x', '..', '.', '%2e%2e']) {
      await execute(generate('/users/:id').code, { CRESS_TEST_BASE_URL: `http://127.0.0.1:${local.port}`, CRESS_PARAM_ID: value });
    }
    expect(local.seen.filter(line => !line.startsWith('DELETE /users/'))).toEqual([]);
  }, 60_000);
});

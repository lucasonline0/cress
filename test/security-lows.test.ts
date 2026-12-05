import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Lock } from '../src/multiframework/lock.js';
import { loadMatrix } from '../src/multiframework/matrix-store.js';
import { loadPolicies } from '../src/multiframework/policies.js';
import { generateRoleTests } from '../src/multiframework/role-tests.js';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const step of cleanup.splice(0)) step(); });
const temporary = () => { const dir = mkdtempSync(path.join(tmpdir(), 'cress-low-')); cleanup.push(() => rmSync(dir, { recursive: true, force: true })); return dir; };

describe.skipIf(process.platform === 'win32')('.cress.json', () => {
  it.each([['policies', loadPolicies], ['access matrix', loadMatrix]])('is not followed through a link when read for %s', (_, load) => {
    const root = temporary(); const outside = path.join(temporary(), 'secret'); writeFileSync(outside, 'TOPSECRETVALUE');
    symlinkSync(outside, path.join(root, '.cress.json'));
    expect(() => load(root)).toThrow(/regular file/);
  });
  it.each([['policies', loadPolicies], ['access matrix', loadMatrix]])('is not echoed in the error when read for %s', (_, load) => {
    const root = temporary(); writeFileSync(path.join(root, '.cress.json'), 'TOPSECRETVALUE');
    let message = ''; try { load(root); } catch (error) { message = (error as Error).message; }
    expect(message).toContain('.cress.json'); expect(message).not.toContain('TOPSEC');
  });
});

describe.skipIf(process.platform === 'win32')('Action inputs and comments', () => {
  function run(env: Record<string, string>, comments: Array<{ id: number; body: string }> = []) {
    const root = temporary();
    writeFileSync(path.join(root, 'cli.js'), `require('fs').writeFileSync(${JSON.stringify(path.join(root, 'args'))}, JSON.stringify(process.argv.slice(2))); process.stdout.write('<!-- cress-authorization-diff -->\\nbody\\n'); process.exit(Number(process.env.EXIT||0));`);
    writeFileSync(path.join(root, 'comments'), JSON.stringify(comments.map(c => ({ ...c, user: { type: 'Bot' } }))));
    writeFileSync(path.join(root, 'gh'), `#!/usr/bin/env bash
if [[ "$*" == *--paginate* ]]; then jq -r "\${@: -1}" "${root}/comments"; exit; fi
echo "$*" >> "${root}/calls"
for a in "$@"; do case "$a" in body=@*) cat "\${a#body=@}" >> "${root}/bodies";; esac; done
`);
    chmodSync(path.join(root, 'gh'), 0o755);
    const result = spawnSync('bash', [path.resolve('scripts/action.sh')], { encoding: 'utf8', env: { PATH: `${root}:${process.env.PATH}`, CRESS_CLI: path.join(root, 'cli.js'), CRESS_PATH: '.', CRESS_PR: '5', GITHUB_REPOSITORY: 'o/r', ...env } });
    const read = (name: string) => { try { return readFileSync(path.join(root, name), 'utf8'); } catch { return ''; } };
    return { status: result.status, args: read('args') ? JSON.parse(read('args')) as string[] : [], calls: read('calls'), bodies: read('bodies') };
  }
  it('never lets a path or base be read as an option', () => {
    const { args } = run({ CRESS_PATH: '--help', CRESS_BASE: '--version' });
    expect(args).toContain('./--help'); expect(args).toContain('--base=--version');
  });
  it.each(['True', 'TRUE', 'true'])('fails the job on review when fail-on-review is %s', value => {
    expect(run({ EXIT: '3', CRESS_FAIL: value }).status).toBe(3);
  });
  it('accepts False, and refuses a value that is neither', () => {
    expect(run({ EXIT: '3', CRESS_FAIL: 'False' }).status).toBe(0);
    for (const env of [{ CRESS_FAIL: 'yes' }, { CRESS_COMMENT: 'no' }]) expect(run(env).status).toBe(2);
  });
  it('keeps one comment per project path', () => {
    const first = run({ CRESS_PATH: 'api' });
    const marker = first.bodies.split('\n')[0]!;
    expect(marker).toMatch(/^<!-- cress-authorization-diff path=[0-9a-f]{12} -->$/);
    expect(run({ CRESS_PATH: 'web' }, [{ id: 7, body: `${marker}\nold` }]).calls).toContain('-X POST');
    expect(run({}, [{ id: 7, body: `${marker}\nold` }]).calls).toContain('-X POST');
    expect(run({ CRESS_PATH: 'api' }, [{ id: 7, body: `${marker}\nold` }]).calls).toContain('-X PATCH repos/o/r/issues/comments/7');
    expect(run({}, [{ id: 8, body: '<!-- cress-authorization-diff -->\nold' }]).calls).toContain('-X PATCH repos/o/r/issues/comments/8');
  });
});

describe('role tests that change data', () => {
  const generate = (method: string) => generateRoleTests(
    { lockVersion: 1, applications: [], global: [], routes: [{ application: '.', framework: 'express', method, path: '/a', handler: 'h', file: 'a.js', guards: [] }] } as Lock,
    { profiles: ['Admin'], entries: [{ framework: 'express', application: '.', method, path: '/a', requiredDeclarations: [], expectations: [{ profile: 'Admin', access: 'deny' }] }] }).code;
  async function requests(method: string, env: Record<string, string>) {
    const seen: string[] = [];
    const server = createServer((q, s) => { seen.push(q.method!); s.statusCode = 403; s.end(); });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); cleanup.push(() => server.close());
    const file = path.join(temporary(), 'roles.test.mjs'); writeFileSync(file, generate(method));
    await new Promise(done => spawn(process.execPath, ['--test', file], { env: { PATH: process.env.PATH, CRESS_ROLE_ADMIN: 'Bearer x', CRESS_TEST_BASE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`, ...env }, stdio: 'ignore' }).on('close', done));
    return seen;
  }
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('does not send %s without being asked', async method => {
    expect(await requests(method, {})).toEqual([]);
    expect(await requests(method, { CRESS_ALLOW_WRITES: '1' })).toEqual([method]);
  }, 60_000);
  it('sends reads without opting in', async () => { expect(await requests('GET', {})).toEqual(['GET']); }, 60_000);
});

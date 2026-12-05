import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { COMMENT_MARKER, formatCheckMarkdown, type CheckResult } from '../src/multiframework/check.js';

describe('a report too large for a comment', () => {
  it('stays under the limit and keeps the status, the removals and the limits', () => {
    const long = 'p'.repeat(400);
    const at = { application: long, framework: 'express', method: 'GET', path: `/${long}`, file: long };
    const rows = <T>(row: T) => Array.from({ length: 80 }, () => row);
    const markdown = formatCheckMarkdown({
      status: 'REVIEW_REQUIRED', support: rows({ application: long, framework: 'express', level: 'partial', reasons: [long, long, long] }), causes: [],
      removals: rows({ ...at, id: 'abc', type: 'DECLARATION_REMOVED', declaration: long, approval: { reason: long } }),
      lock: { present: true, changes: rows({ ...at, type: 'GUARD_REMOVED', handler: 'h', guard: { expression: long } }) },
      diff: { changes: rows({ ...at, type: 'ROUTE_ADDED', before: null, after: null }) },
      anomalies: rows({ ...at, expression: long, declaring: 1, siblings: 2 }), policies: rows({ status: 'UNKNOWN', policy: at }), redaction: null,
    } as unknown as CheckResult);
    expect(markdown.length).toBeLessThanOrEqual(60_000);
    expect(markdown.startsWith(`${COMMENT_MARKER}\n`)).toBe(true);
    for (const part of ['**Review required.**', '#### Removed against the base', 'run `cress check` locally', 'Static observations from source']) expect(markdown).toContain(part);
  });
});

describe.skipIf(process.platform === 'win32')('an earlier comment', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  const sha = 'a'.repeat(40);
  /** `gh` stand-in: records calls and the bodies sent; `fail` is a pattern of calls that must fail. */
  function run(cliExit: number, { existing = '42', fail = '', env = {} as Record<string, string> } = {}) {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-report-')); roots.push(root);
    writeFileSync(path.join(root, 'cli.js'), `process.stdout.write('${COMMENT_MARKER}\\nclean body\\n'); process.exit(${cliExit});`);
    writeFileSync(path.join(root, 'gh'), `#!/usr/bin/env bash
echo "$*" >> "${root}/calls"
if [[ "$*" == *--paginate* ]]; then [ "${fail}" = lookup ] && exit 1; echo "${existing}"; exit 0; fi
for a in "$@"; do case "$a" in body=@*) cat "\${a#body=@}" >> "${root}/bodies";; body=*) echo "\${a#body=}" >> "${root}/bodies";; esac; done
[ "${fail}" = write ] && exit 1
[ "${fail}" = once ] && [ ! -e "${root}/failed" ] && { touch "${root}/failed"; exit 1; }
exit 0
`);
    chmodSync(path.join(root, 'gh'), 0o755);
    const result = spawnSync('bash', [path.resolve('scripts/action.sh')], { encoding: 'utf8', env: { PATH: `${root}:${process.env.PATH}`, CRESS_CLI: path.join(root, 'cli.js'), CRESS_PATH: root, CRESS_PR: '5', GITHUB_REPOSITORY: 'o/r', CRESS_HEAD: sha, ...env } });
    const read = (name: string) => { try { return readFileSync(path.join(root, name), 'utf8'); } catch { return ''; } };
    return { status: result.status, calls: read('calls'), bodies: read('bodies'), log: result.stdout };
  }
  it('names the commit it describes', () => {
    expect(run(0).bodies).toContain(`Checked commit ${sha}`);
  });
  it('ignores a commit that is not a hash', () => {
    expect(run(0, { env: { CRESS_HEAD: '@octocat' } }).bodies).not.toContain('@octocat');
  });
  it('is replaced when the analysis fails', () => {
    const result = run(1);
    expect(result.status).toBe(1);
    expect(result.calls).toContain('-X PATCH repos/o/r/issues/comments/42');
    expect(result.bodies).toContain('could not complete');
    expect(result.bodies).toContain(sha);
    expect(result.bodies).not.toContain('clean body');
  });
  it('is replaced by a short notice, and the job fails, when the report is refused', () => {
    const result = run(0, { fail: 'once' });
    expect(result.status).toBe(1);
    expect(result.bodies).toContain('could not be published');
  });
  it('fails the job when it cannot be updated at all', () => {
    expect(run(0, { fail: 'write', env: { CRESS_FAIL: 'false' } }).status).toBe(1);
  });
  it('fails the job when comments cannot be listed', () => {
    const result = run(0, { fail: 'lookup' });
    expect(result.status).toBe(1);
    expect(result.calls).not.toContain('-X POST');
  });
  it('only warns when there was none and posting is refused, as on forks', () => {
    expect(run(0, { existing: '', fail: 'write' }).status).toBe(0);
  });
});

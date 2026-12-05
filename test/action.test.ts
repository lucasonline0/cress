import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/** Exercises scripts/action.sh with a stand-in `gh`; the real GitHub API is not contacted. */
describe.skipIf(process.platform === 'win32')('GitHub Action script', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  function run(cliExit: number, existing: string, env: Record<string, string> = {}) {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-action-')); roots.push(root);
    writeFileSync(path.join(root, 'cli.js'), `process.stdout.write('<!-- cress-authorization-diff -->\\nbody\\n'); process.exit(${cliExit});`);
    writeFileSync(path.join(root, 'gh'), `#!/usr/bin/env bash\necho "$*" >> "${root}/calls"\n[[ "$*" == *--paginate* ]] && echo "${existing}"\nexit 0\n`);
    chmodSync(path.join(root, 'gh'), 0o755);
    const result = spawnSync('bash', [path.resolve('scripts/action.sh')], { encoding: 'utf8', env: { PATH: `${root}:${process.env.PATH}`, CRESS_CLI: path.join(root, 'cli.js'), CRESS_PATH: root, CRESS_PR: '5', GITHUB_REPOSITORY: 'o/r', ...env } });
    let calls = ''; try { calls = readFileSync(path.join(root, 'calls'), 'utf8'); } catch { /* gh was never called */ }
    return { status: result.status, calls };
  }
  it('creates one comment, then updates it', () => {
    expect(run(0, '').calls).toContain('-X POST repos/o/r/issues/5/comments');
    expect(run(0, '42').calls).toContain('-X PATCH repos/o/r/issues/comments/42');
  });
  it('fails on review only when asked, and never comments on a failed analysis', () => {
    expect(run(3, '').status).toBe(3);
    expect(run(3, '', { CRESS_FAIL: 'false' }).status).toBe(0);
    // It only looks for an earlier result to replace; with none, nothing is written.
    const failed = run(1, '');
    expect(failed.status).toBe(1);
    expect(failed.calls).not.toMatch(/-X (?:POST|PATCH)/);
  });
});

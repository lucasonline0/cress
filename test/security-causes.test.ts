import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProject } from '../src/multiframework/check.js';
import { createLock, writeLock } from '../src/multiframework/lock.js';
import { analyzeProject } from '../src/multiframework/project.js';

describe('root cause of a redacted declaration', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  it('still names the commit that removed it, without printing the literal', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cress-cause-')); roots.push(root);
    const write = (guard: string) => writeFileSync(path.join(root, 'app.js'), `const express = require("express");\nconst app = express();\napp.get("/a", ${guard}list);\n`);
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
    writeFileSync(path.join(root, 'package.json'), '{"dependencies":{"express":"4"}}');
    write('basicAuth({ password: "SECRETPW" }), ');
    git('init', '-q'); writeLock(root, createLock(analyzeProject(root))); git('add', '.'); git('commit', '-qm', 'lock');
    write(''); git('commit', '-qam', 'drop the check');
    const result = checkProject(root);
    expect(result.causes[0]?.commit).toMatchObject({ state: 'committed', subject: 'drop the check' });
    expect(JSON.stringify(result)).not.toContain('SECRETPW');
  }, 60_000);
});

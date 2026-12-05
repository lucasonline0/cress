import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { compareLock, createLock } from '../src/multiframework/lock.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';

const lock = (guard: string) => createLock(analyzeProjectSources(tmpdir(), [
  { file: 'package.json', content: '{"dependencies":{"express":"4"}}' },
  { file: 'app.js', content: `const express = require("express");\nconst app = express();\napp.get("/a", ${guard}, list);\n` },
]));
const padding = Array.from({ length: 20 }, (_, i) => `permissionNumber${i}`).join(', ');
const types = (before: string, after: string) => compareLock(lock(before), lock(after)).map(c => c.type);

describe('edits far into a long declaration', () => {
  it.each([
    ['the last argument', `requireAll(${padding}, ownerOnly)`, `requireAll(${padding}, anyone)`],
    ['a removed argument', `requireAll(${padding}, ownerOnly)`, `requireAll(${padding})`],
    ['code after a string containing //', 'requireAll("http://a", ownerOnly)', 'requireAll("http://a", anyone)'],
    ['code after a fake comment opener in a long string', `requireAll("${'x'.repeat(200)} /*", ownerOnly)`, `requireAll("${'x'.repeat(200)} /*", anyone)`],
  ])('are seen: %s', (_, before, after) => {
    expect(types(before, after)).toContain('GUARD_REMOVED');
  });
  it('stays quiet when only a comment or spacing changes', () => {
    expect(types(`requireAll(${padding}, ownerOnly)`, `requireAll(${padding}, /* note */   ownerOnly)`)).toEqual([]);
  });
});

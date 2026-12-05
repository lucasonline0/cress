import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatCheck, formatCheckMarkdown, type CheckResult } from '../src/multiframework/check.js';

const empty = (status: CheckResult['status']) => ({ status, support: [], causes: [], removals: [], lock: { present: true, changes: [] }, anomalies: [], policies: [], redaction: null }) as unknown as CheckResult;
const says = [/reads source and does not run it/i, /changed import of a guard/i, /changed guard body/i];

describe('the limit of reading source', () => {
  it.each(['PASS', 'REVIEW_REQUIRED', 'UNKNOWN'] as const)('is stated in the terminal and the comment when %s', status => {
    for (const text of [formatCheck(empty(status)), formatCheckMarkdown(empty(status))]) for (const part of says) expect(text).toMatch(part);
  });
  it.each(['README.md', '.github/workflows/ci.yml'])('is stated in %s', file => {
    const text = readFileSync(file, 'utf8');
    for (const part of says) expect(text).toMatch(part);
  });
});

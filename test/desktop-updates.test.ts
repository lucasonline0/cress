import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const updates = require('../desktop/main/updates.cjs') as {
  compareVersions(a: string, b: string): number;
  parseManifest(value: string): { status: string; version: string; url: string; sha256: string };
  downloadPercent(received: number, total: number | null): number | null;
  restartAfterExit(launcher: string, pid: number, env: Record<string, string | undefined>): void;
};
const manifest = [
  'status=ready',
  'version=0.3.1',
  'url=https://github.com/lucasonline0/cress/releases/download/v0.3.1/Cress-0.3.1.AppImage',
  'sha256=' + 'a'.repeat(64),
].join('\n');

describe('desktop update integrity', () => {
  it('compares stable semantic versions without lexicographic mistakes', () => {
    expect(updates.compareVersions('0.3.10', '0.3.9')).toBe(1);
    expect(updates.compareVersions('v0.3.0', '0.3.0')).toBe(0);
    expect(updates.compareVersions('0.2.0', '0.3.0')).toBe(-1);
    expect(updates.compareVersions('untrusted', '0.3.0')).toBe(0);
  });
  it('reports real byte progress, not fabricated percentages', () => {
    expect(updates.downloadPercent(0, 100)).toBe(0);
    expect(updates.downloadPercent(33, 100)).toBe(33);
    expect(updates.downloadPercent(250, 1000)).toBe(25);
    expect(updates.downloadPercent(100, null)).toBeNull();
    expect(updates.downloadPercent(100, 0)).toBeNull();
    expect(updates.downloadPercent(101, 100)).toBe(100);
  });
  it('recognizes a published release with official origin and checksum', () => {
    expect(updates.parseManifest(manifest)).toMatchObject({ version: '0.3.1', status: 'ready' });
  });
  it('rejects untrusted URLs, duplicate fields, bad checksums and unavailable releases', () => {
    expect(() => updates.parseManifest(manifest.replace('github.com/lucasonline0/cress', 'example.com/attacker'))).toThrow();
    expect(() => updates.parseManifest(manifest + '\nversion=99.0.0')).toThrow();
    expect(() => updates.parseManifest(manifest.replace('a'.repeat(64), 'xyz'))).toThrow();
    expect(() => updates.parseManifest(manifest.replace('status=ready', 'status=pending'))).toThrow();
  });
});

describe.skipIf(process.platform === 'win32')('restart after an update', () => {
  it('starts the launcher only after the old app exits, without its AppImage environment or sandbox flag', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cress-restart-'));
    const launcher = join(directory, 'launcher');
    const result = join(directory, 'result');
    writeFileSync(launcher, `#!/bin/sh\nprintf '%s|%s|%s' "\${APPDIR-unset}" "\${APPIMAGE-unset}" "$CRESS_KEEP" > '${result}.tmp' && mv '${result}.tmp' '${result}'\n`, { mode: 0o755 });
    const old = spawn('sleep', ['1']);
    updates.restartAfterExit(launcher, old.pid!, { PATH: process.env.PATH, APPDIR: '/tmp/.mount_old', APPIMAGE: '/old.AppImage', CRESS_KEEP: 'yes' });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(existsSync(result)).toBe(false);
    await new Promise(resolve => old.once('exit', resolve));
    for (let tries = 0; tries < 50 && !existsSync(result); tries++) await new Promise(resolve => setTimeout(resolve, 100));
    expect(readFileSync(result, 'utf8')).toBe('unset|unset|yes');
    rmSync(directory, { recursive: true, force: true });
  });
});

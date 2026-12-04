import { describe, expect, it } from 'vitest';
import { defaultPreferences, parsePreferences, resolveTheme, unseenReleases } from '../desktop/renderer/preferences';

describe('desktop preferences', () => {
  it('uses defaults for missing or broken storage', () => {
    expect(parsePreferences(null)).toEqual(defaultPreferences);
    expect(parsePreferences('{')).toEqual(defaultPreferences);
    expect(parsePreferences('null')).toEqual(defaultPreferences);
  });
  it('keeps valid values and replaces unknown ones', () => {
    const parsed = parsePreferences(JSON.stringify({ name: 'Ana', theme: 'nord', accent: 'nope', onboarded: true }));
    expect(parsed).toEqual({ ...defaultPreferences, name: 'Ana', theme: 'nord', onboarded: true });
  });
  it('follows the system only for the system theme', () => {
    expect(resolveTheme('system', true)).toBe('graphite');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('nord', false)).toBe('nord');
  });
});

describe('what is new', () => {
  const releases = [{ version: '0.10.0' }, { version: '0.9.0' }, { version: '0.8.0' }];
  const versions = (seen: string, current: string) => unseenReleases(releases, seen, current).map(release => release.version);

  it('shows only releases newer than the one already seen and not newer than the app', () => {
    expect(versions('0.8.0', '0.9.0')).toEqual(['0.9.0']);
    expect(versions('0.9.0', '0.10.0')).toEqual(['0.10.0']);
    expect(versions('0.10.0', '0.10.0')).toEqual([]);
  });

  it('shows only the latest release to someone who never saw the window', () => {
    expect(versions('', '0.9.0')).toEqual(['0.9.0']);
  });

  it('keeps the seen version in preferences', () => {
    expect(parsePreferences('{"seenVersion":"0.9.0"}').seenVersion).toBe('0.9.0');
    expect(parsePreferences('{"seenVersion":7}').seenVersion).toBe('');
  });
});

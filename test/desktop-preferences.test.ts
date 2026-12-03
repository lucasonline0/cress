import { describe, expect, it } from 'vitest';
import { defaultPreferences, parsePreferences, resolveTheme } from '../desktop/renderer/preferences';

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

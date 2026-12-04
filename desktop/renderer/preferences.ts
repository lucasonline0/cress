export const themes = {
  system: 'Match system',
  graphite: 'Cress graphite',
  black: 'Vercel style',
  warm: 'Claude style',
  charcoal: 'ChatGPT style',
  nord: 'Nord',
  dracula: 'Dracula',
  light: 'Light',
  paper: 'Paper',
} as const;
export const accents = { theme: 'From theme', neutral: 'Neutral', blue: 'Blue', violet: 'Violet', orange: 'Orange', pink: 'Pink' } as const;
export const corners = { square: 'Square', soft: 'Soft', round: 'Round' } as const;
export const densities = { comfortable: 'Comfortable', compact: 'Compact' } as const;

export type Theme = keyof typeof themes;
export interface Preferences {
  name: string;
  theme: Theme;
  accent: keyof typeof accents;
  corners: keyof typeof corners;
  density: keyof typeof densities;
  animations: boolean;
  onboarded: boolean;
  seenVersion: string;
}

export const defaultPreferences: Preferences = {
  name: '', theme: 'system', accent: 'theme', corners: 'soft', density: 'comfortable', animations: true, onboarded: false, seenVersion: '',
};

const storageKey = 'cress.preferences';

export function parsePreferences(stored: string | null): Preferences {
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(stored ?? '') ?? {}; } catch { /* Broken storage falls back to defaults. */ }
  const pick = <T extends object>(options: T, value: unknown, fallback: keyof T) =>
    typeof value === 'string' && Object.hasOwn(options, value) ? value as keyof T : fallback;
  return {
    name: typeof data.name === 'string' ? data.name.slice(0, 60) : '',
    theme: pick(themes, data.theme, defaultPreferences.theme),
    accent: pick(accents, data.accent, defaultPreferences.accent),
    corners: pick(corners, data.corners, defaultPreferences.corners),
    density: pick(densities, data.density, defaultPreferences.density),
    animations: data.animations !== false,
    onboarded: data.onboarded === true,
    seenVersion: typeof data.seenVersion === 'string' ? data.seenVersion.slice(0, 20) : '',
  };
}

const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** Releases (newest first) to announce. Someone who never saw the window gets only the latest one. */
export function unseenReleases<T extends { version: string }>(releases: T[], seen: string, current: string): T[] {
  const published = releases.filter(release => !newer(release.version, current));
  return seen ? published.filter(release => newer(release.version, seen)) : published.slice(0, 1);
}

export function resolveTheme(theme: Theme, prefersDark: boolean): Exclude<Theme, 'system'> {
  return theme === 'system' ? prefersDark ? 'graphite' : 'light' : theme;
}

export function loadPreferences() { return parsePreferences(localStorage.getItem(storageKey)); }

export function applyPreferences(preferences: Preferences, prefersDark: boolean) {
  localStorage.setItem(storageKey, JSON.stringify(preferences));
  const theme = resolveTheme(preferences.theme, prefersDark);
  Object.assign(document.documentElement.dataset, {
    theme, mode: theme === 'light' || theme === 'paper' ? 'light' : 'dark', accent: preferences.accent,
    corners: preferences.corners, density: preferences.density, motion: preferences.animations ? 'on' : 'off',
  });
}

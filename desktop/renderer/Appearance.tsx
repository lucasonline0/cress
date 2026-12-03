import React from 'react';
import { accents, themes, resolveTheme, type Preferences, type Theme } from './preferences';

export type Change = (changes: Partial<Preferences>) => void;

export function ThemePicker({ preferences, change }: { preferences: Preferences; change: Change }) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  return <div className="theme-grid" role="group" aria-label="Theme">
    {(Object.keys(themes) as Theme[]).map((theme, index) => <button type="button" key={theme} className={`theme-card stagger-${index}`}
      aria-pressed={preferences.theme === theme} onClick={() => change({ theme, accent: 'theme' })}>
      <span className="theme-window" data-theme={resolveTheme(theme, prefersDark)} aria-hidden="true">
        <span className="theme-side"><i/><i/><i/></span>
        <span className="theme-body"><i/><i/><b/></span>
      </span>
      <span>{themes[theme]}</span>
    </button>)}
  </div>;
}

export function AccentPicker({ preferences, change }: { preferences: Preferences; change: Change }) {
  return <div className="swatches" role="group" aria-label="Accent color">
    {(Object.keys(accents) as Array<keyof typeof accents>).map(accent => <button type="button" key={accent} className={`swatch swatch-${accent}`}
      title={accents[accent]} aria-label={accents[accent]} aria-pressed={preferences.accent === accent} onClick={() => change({ accent })}><i/></button>)}
  </div>;
}

import React, { useEffect, useState } from 'react';
import { AccentPicker, ThemePicker, type Change } from './Appearance';
import { corners, densities, type Preferences } from './preferences';
import { Icon, Modal } from './UI';

const sections = { general: 'General', appearance: 'Appearance', shortcuts: 'Shortcuts', data: 'Privacy and data', about: 'About' } as const;
type Section = keyof typeof sections;
export const shortcuts = [['Search routes and actions', 'Ctrl K'], ['Open project', 'Ctrl O'], ['Rescan project', 'Ctrl R'], ['Settings', 'Ctrl ,']] as const;

function Row({ title, hint, children }: { title: string; hint?: string; children?: React.ReactNode }) {
  return <div className="setting"><div><strong>{title}</strong>{hint && <small>{hint}</small>}</div>{children}</div>;
}

function Choice<T extends string>({ label, options, value, select }: { label: string; options: Record<T, string>; value: T; select: (value: T) => void }) {
  return <div className="section-tabs" role="group" aria-label={label}>{(Object.keys(options) as T[]).map(option =>
    <button type="button" key={option} aria-pressed={value === option} onClick={() => select(option)}>{options[option]}</button>)}</div>;
}

export function Settings({ preferences, change, close, clearRecent, showNews }: {
  preferences: Preferences; change: Change; close: () => void; clearRecent: () => Promise<void>; showNews: () => void;
}) {
  const [section, setSection] = useState<Section>('general');
  const [version, setVersion] = useState('');
  const [cleared, setCleared] = useState(false);
  useEffect(() => {
    let active = true;
    void window.cress.checkUpdate().then(info => { if (active) setVersion(info.currentVersion); }).catch(() => { if (active) setVersion('Unavailable'); });
    return () => { active = false; };
  }, []);
  return <Modal title="Settings" close={close} className="settings-dialog">
    <button type="button" className="icon-button dialog-close" aria-label="Close settings" onClick={close}>×</button>
    <div className="settings">
      <nav aria-label="Settings sections">{(Object.keys(sections) as Section[]).map(id => <button type="button" key={id}
        aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}><Icon name={id}/>{sections[id]}</button>)}</nav>
      <div className="settings-body" key={section}>
        <h3>{sections[section]}</h3>
        {section === 'general' && <Row title="Your name" hint="Shown at the bottom of the sidebar.">
          <input aria-label="Your name" value={preferences.name} maxLength={60} onChange={event => change({ name: event.target.value })}/></Row>}
        {section === 'appearance' && <>
          <ThemePicker preferences={preferences} change={change}/>
          <Row title="Accent color" hint="Buttons and selections."><AccentPicker preferences={preferences} change={change}/></Row>
          <Row title="Corners"><Choice label="Corners" options={corners} value={preferences.corners} select={value => change({ corners: value })}/></Row>
          <Row title="Density" hint="Row height in lists."><Choice label="Density" options={densities} value={preferences.density} select={value => change({ density: value })}/></Row>
          <Row title="Animations" hint="Your system's reduced motion setting always applies.">
            <input type="checkbox" role="switch" aria-label="Animations" checked={preferences.animations} onChange={event => change({ animations: event.target.checked })}/></Row>
        </>}
        {section === 'shortcuts' && shortcuts.map(([title, keys]) => <Row key={keys} title={title}><kbd>{keys}</kbd></Row>)}
        {section === 'data' && <>
          <Row title="Local analysis" hint="Your code stays on your device."/>
          <Row title="Recent projects" hint="Only folder paths are stored.">
            <button type="button" disabled={cleared} onClick={() => void clearRecent().then(() => setCleared(true))}>{cleared ? 'List cleared' : 'Clear list'}</button></Row>
        </>}
        {section === 'about' && <>
          <Row title="Installed version"><span>{version || '…'}</span></Row>
          <Row title="Updates" hint="Cress checks official GitHub Releases. A download icon appears when a newer release exists."/>
          <Row title="What’s new" hint="What changed in this version."><button type="button" onClick={showNews}>Show</button></Row>
          <Row title="License"><span>MIT</span></Row>
        </>}
      </div>
    </div>
  </Modal>;
}

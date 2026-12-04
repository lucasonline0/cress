import { Mascot } from './Mascot';
import React, { useState, type FormEvent } from 'react';
import { AccentPicker, ThemePicker, type Change } from './Appearance';
import type { Preferences } from './preferences';

export function Onboarding({ preferences, change }: { preferences: Preferences; change: Change }) {
  const [step, setStep] = useState<'name' | 'theme'>('name');
  const name = preferences.name.trim();
  function next(event: FormEvent) { event.preventDefault(); setStep('theme'); }
  return <div className="onboarding">
    <div className="onboarding-form">
      <div className="brand"><Mascot/><b>cress.</b></div>
      <div className={`steps steps-${step}`} aria-hidden="true"><i/><i/></div>
      {step === 'name' ? <form className="onboarding-step" key="name" onSubmit={next}>
        <p>Hi, I’m Cressy.</p>
        <h1>What should we call you?</h1>
        <label className="field">Your name<input autoFocus value={preferences.name} maxLength={60} placeholder="Type a name"
          onChange={event => change({ name: event.target.value })}/></label>
        <p>Stored on this computer only. This is not an account.</p>
        <div className="toolbar"><button className="primary">Continue</button></div>
      </form> : <div className="onboarding-step" key="theme">
        <h1>Choose your theme</h1>
        <ThemePicker preferences={preferences} change={change}/>
        <div className="toolbar"><strong>Accent color</strong><AccentPicker preferences={preferences} change={change}/></div>
        <div className="toolbar"><button type="button" onClick={() => setStep('name')}>Back</button>
          <button type="button" className="primary" onClick={() => change({ onboarded: true })}>Start using Cress</button></div>
      </div>}
    </div>
    <aside className="onboarding-preview" aria-label="App preview">
      <div><h2>See what your code declares.</h2><p>Local analysis. Your code stays on your device.</p></div>
      <div className="preview-window" aria-hidden="true">
        <div className="preview-side"><strong>cress.</strong><span className="active">Overview</span><span>Access Explorer</span><span>Access Matrix</span>
          <span className="preview-user"><span className="avatar">{(name[0] ?? '?').toUpperCase()}</span>{name || 'Your name'}</span></div>
        <div className="preview-main"><h3>Hello, {name.split(' ')[0] || 'there'}</h3>
          <div className="preview-card"><span>Routes to review</span><b/></div>
          <div className="preview-card"><code>GET /users/admin</code><code>POST /users/:id</code><code>DELETE /reports/:id</code></div></div>
      </div>
    </aside>
  </div>;
}

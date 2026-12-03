import React, { useState } from 'react';
import { Modal } from './UI';

export interface Command { label: string; kind: string; run: () => void }

export function Palette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const found = commands.filter(command => command.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12);
  function run(command?: Command) { if (command) { close(); command.run(); } }
  return <Modal title="Search" close={close} className="palette">
    <input autoFocus role="combobox" aria-expanded="true" aria-controls="palette-results" aria-label="Search routes and actions"
      aria-activedescendant={found[index] ? `command-${index}` : undefined} placeholder="Search routes and actions" value={query}
      onChange={event => { setQuery(event.target.value); setIndex(0); }}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); run(found[index]); return; }
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step || !found.length) return;
        event.preventDefault();
        const next = (index + step + found.length) % found.length;
        setIndex(next);
        document.getElementById(`command-${next}`)?.scrollIntoView({ block: 'nearest' });
      }}/>
    <ul id="palette-results" role="listbox" aria-label="Results">{found.map((command, position) => <li key={`${position}-${command.label}`}
      id={`command-${position}`} role="option" aria-selected={position === index} onMouseMove={() => setIndex(position)} onClick={() => run(command)}>
      <span>{command.label}</span><small>{command.kind}</small></li>)}</ul>
    {!found.length && <p role="status">No matches.</p>}
  </Modal>;
}

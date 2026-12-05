import React, { useEffect, useState } from 'react';
import { frameworks } from '../../src/multiframework/catalog';
import type { ProjectAnalysis } from '../../src/multiframework/project';
import { SupportNotices } from './Lockfile';
import { applicationLabel, frameworkLabel, Badge, Empty, Limits, Source, type View } from './UI';

export function Overview({ name, analysis, navigate, exportScan }: {
  name: string;
  analysis: ProjectAnalysis;
  navigate: (view: View, filters?: { framework?: string; application?: string; unresolved?: boolean; configured?: boolean; drift?: boolean }) => void;
  exportScan: () => void;
}) {
  const [configured, setConfigured] = useState<number>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void window.cress.coverage().then(report => {
      if (active) setConfigured(report.coverage.entries.filter(entry => entry.configured).length);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [analysis]);

  const unresolved = analysis.routes.filter(route => !route.path || route.method === 'UNRESOLVED').length;
  const metrics = [
    { label: 'Routes found', value: analysis.routes.length, action: () => navigate('routes') },
    { label: 'Applications detected', value: analysis.applications.length, action: () => document.getElementById('applications')?.focus() },
    { label: 'Routes with policies', value: configured ?? (failed ? 'Unavailable' : '…'), action: () => navigate('coverage', { configured: true }) },
    { label: 'Unresolved identities', value: unresolved, action: () => navigate('routes', { unresolved: true }) },
  ];

  const share = (status: string) => analysis.routes.filter(route => route.status === status).length;
  const states = [
    { key: 'declared', label: 'with declarations observed', count: share('DECLARED') },
    { key: 'review', label: 'review required', count: share('REQUIRES_REVIEW') },
    { key: 'unresolved', label: 'unresolved', count: share('UNRESOLVED') },
  ];

  return <>
    {name && <p className="greeting">Hello, {name}.</p>}
    <SupportNotices notices={analysis.support}/>
    {analysis.routes.length > 0 && <section className="panel route-states">
      <h2>Route states</h2>
      <svg viewBox={`0 0 ${analysis.routes.length} 1`} preserveAspectRatio="none" aria-hidden="true">
        {states.map((state, index) => <rect key={state.key} className={`state-${state.key}`} y="0" height="1" width={state.count}
          x={states.slice(0, index).reduce((total, item) => total + item.count, 0)}/>)}
      </svg>
      <ul>{states.map(state => <li key={state.key} className={`state-${state.key}`}>{state.count} {state.label}</li>)}</ul>
    </section>}
    <div className="summary-grid">{metrics.map(metric => <button className="summary-item" key={metric.label} onClick={metric.action}>
      <span>{metric.label}</span><strong>{metric.value}</strong><span aria-hidden="true">↗</span>
    </button>)}</div>
    <div className="toolbar overview-actions">
      <button onClick={() => navigate('routes')}>Explore routes</button>
      <button onClick={() => navigate('changes')}>Review Git changes</button>
      <button onClick={() => navigate('matrix')}>Manage access policies</button>
      <button onClick={() => navigate('coverage', { drift: true })}>View OpenAPI drift</button>
      <button onClick={exportScan}>Export scan JSON</button>
    </div>
    <section className="panel">
      <h2 id="applications" tabIndex={-1}>Detected applications</h2>
      <p>{analysis.scannedFiles} files considered</p>
      {analysis.applications.length === 0 ? <Empty title="No supported applications detected"/> :
        <ul className="framework-grid">{analysis.applications.map(app => {
          const routes = analysis.routes.filter(route => route.framework === app.framework && route.application === app.root);
          const declared = routes.filter(route => route.declarations.length > 0).length;
          const checks = routes.filter(route => route.declarations.some(declaration => declaration.kind === 'handler check')).length;
          const open = routes.filter(route => !route.path || route.method === 'UNRESOLVED').length;
          return <li key={JSON.stringify([app.framework, app.root])}><button className="framework-card"
            onClick={() => navigate('routes', { framework: app.framework, application: app.root })}>
            <span className="framework-title"><strong>{frameworkLabel(app.framework)}</strong><Badge>{frameworks[app.framework].language}</Badge></span>
            <small>{applicationLabel(app.root)}</small>
            <span className="framework-total"><b>{routes.length}</b> {routes.length === 1 ? 'route' : 'routes'} →</span>
            <svg viewBox={`0 0 ${Math.max(routes.length, 1)} 1`} preserveAspectRatio="none" aria-hidden="true">
              <rect className="track" width={Math.max(routes.length, 1)} height="1"/>
              <rect className="fill" width={declared} height="1"/>
            </svg>
            <small>{declared} with declarations · {checks} with handler checks · {open} unresolved</small>
          </button></li>;
        })}</ul>}
    </section>
    {analysis.globalDeclarations.length > 0 && <details className="limits"><summary>Global declarations ({analysis.globalDeclarations.length})</summary>
      <ul>{analysis.globalDeclarations.map(({ application, framework, declaration }, index) => <li key={index}>
        <strong>{declaration.kind}</strong> · {applicationLabel(application)} · {frameworkLabel(framework)}<br/>
        <code>{declaration.expression ?? 'Unresolved expression'}</code> · <Source {...declaration.source}/>
      </li>)}</ul>
    </details>}
    <Limits items={analysis.warnings}/>
  </>;
}

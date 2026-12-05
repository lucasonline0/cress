import React, { useCallback, useEffect, useState } from 'react';
import type { LockStatus } from '../../src/multiframework/check';
import type { LockChange } from '../../src/multiframework/lock';
import type { RootCause } from '../../src/multiframework/causes';
import type { SupportNotice } from '../../src/multiframework/support';
import { applicationLabel, frameworkLabel, Badge, Empty, Limits, Modal, Source } from './UI';

const changeLabels: Record<LockChange['type'], string> = {
  GUARD_REMOVED: 'Declaration removed', GUARD_ADDED: 'Declaration added', GUARDS_REORDERED: 'Declarations reordered', REDACTED_ARGUMENT_CHANGED: 'Redacted argument changed',
  HANDLER_CHANGED: 'Handler changed', ROUTE_MOVED: 'Route moved', ROUTE_REMOVED: 'Route removed', ROUTE_ADDED: 'Route added',
};
const endpoint = (method: string, path: string | null) => method === 'GLOBAL' ? 'Global declaration' : `${method} ${path ?? 'Unresolved path'}`;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function SupportNotices({ notices }: { notices: SupportNotice[] }) {
  return notices.length > 0 && <section className="panel" aria-label="Analysis coverage">
    <h2>{notices.every(n => n.level === 'none') ? 'Not read' : 'Partially read'}</h2>
    <p>Results below do not cover everything in this project.</p>
    {notices.map(notice => <details key={`${notice.application} ${notice.framework}`} className="limits">
      <summary><Badge tone="attention">{notice.level === 'none' ? 'Not read' : 'Partially read'}</Badge> {notice.framework ? frameworkLabel(notice.framework) : 'Project'} · {applicationLabel(notice.application)}</summary>
      <ul>{notice.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </details>)}
  </section>;
}

function commit(cause: RootCause) {
  if (cause.commit.state === 'committed') return <>Commit <code>{cause.commit.hash}</code> {cause.commit.subject}</>;
  return <>{cause.commit.state === 'uncommitted' ? 'Uncommitted change in the working tree' : 'Commit unavailable'}</>;
}

function useLockStatus() {
  const [status, setStatus] = useState<LockStatus>();
  const [error, setError] = useState('');
  const load = useCallback(async (read: () => Promise<LockStatus> = () => window.cress.lockStatus()) => {
    setStatus(undefined); setError('');
    try { setStatus(await read()); } catch (caught) { setError(message(caught)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { status, error, load };
}

function Pending({ error, retry }: { error: string; retry: () => void }) {
  return error ? <><p role="alert" className="feedback error">{error}</p><button onClick={retry}>Retry</button></>
    : <p role="status">Reading the project…</p>;
}

export function Lockfile() {
  const { status, error, load } = useLockStatus();
  const [confirm, setConfirm] = useState(false);
  if (!status) return <Pending error={error} retry={() => void load()}/>;
  const write = () => { setConfirm(false); void load(() => window.cress.writeLock()); };
  return <>
    <SupportNotices notices={status.support}/>
    {!status.present ? <Empty title="No cress.lock in this project">
      <p>The lock records the declarations observed on each route, so later changes can be reviewed.</p>
      <button className="primary" onClick={() => setConfirm(true)}>Write cress.lock</button>
    </Empty> : <>
      <div className="toolbar lock-actions">
        <button onClick={() => void load()}>Compare again</button>
        <button onClick={() => setConfirm(true)}>Replace cress.lock</button>
      </div>
      {status.error ? <p role="alert" className="feedback error">{status.error}</p>
        : !status.changes.length ? <section className="panel"><h2>No differences from cress.lock</h2><p>Observed routes and declarations match the lock. This does not establish runtime access.</p></section>
        : <>
          {status.causes.length > 0 && <section className="panel"><h2>Root causes</h2>
            {status.causes.map((cause, index) => <div className="declaration finding" key={index}>
              <Badge tone="attention">Review required</Badge>
              <h3>{cause.global ? 'Global declaration' : 'Declaration'} {cause.direction}: <code>{cause.expression}</code></h3>
              <p><code className="source">{cause.file}</code> · {cause.scopeKnown ? `${cause.routes.length} ${cause.routes.length === 1 ? 'route' : 'routes'} affected` : 'Affected routes unavailable'}</p>
              <p>{commit(cause)}</p>
              {cause.routes.length > 0 && <details className="limits"><summary>Affected routes</summary>
                <ul>{cause.routes.map((r, i) => <li key={i}>{endpoint(r.method, r.path)}</li>)}</ul></details>}
            </div>)}
          </section>}
          <section className="panel"><h2>{status.changes.length} {status.changes.length === 1 ? 'difference' : 'differences'} from cress.lock</h2>
            <ul className="lock-changes">{status.changes.map((item, index) => <li key={index}>
              <Badge tone={item.type === 'ROUTE_ADDED' || item.type === 'GUARD_ADDED' ? 'neutral' : 'attention'}>{changeLabels[item.type]}</Badge>
              <strong>{endpoint(item.method, item.path)}</strong>
              {item.previousPath !== undefined && <span>was {item.previousPath ?? 'unresolved'}</span>}
              {item.guard && <code>{item.guard.expression}</code>}
              <small>{applicationLabel(item.application)} · {item.file}</small>
            </li>)}</ul>
          </section>
        </>}
    </>}
    {status.redaction && <p>{status.redaction}</p>}
    {confirm && <Modal title={status.present ? 'Replace cress.lock?' : 'Write cress.lock?'} close={() => setConfirm(false)}>
      <p>Cress writes one file, <code>cress.lock</code>, into the analyzed project folder with {status.routes} observed {status.routes === 1 ? 'route' : 'routes'}.
        {status.present && ' The current differences will no longer be reported.'}</p>
      <div className="toolbar dialog-actions">
        <button autoFocus onClick={() => setConfirm(false)}>Cancel</button>
        <button className="primary" onClick={write}>{status.present ? 'Replace lock' : 'Write lock'}</button>
      </div>
    </Modal>}
    <Limits items={[status.limits]}/>
  </>;
}

export function Siblings() {
  const { status, error, load } = useLockStatus();
  if (!status) return <Pending error={error} retry={() => void load()}/>;
  return <>
    <SupportNotices notices={status.support}/>
    {status.anomalies.length ? <section className="panel"><h2>Routes that differ from their siblings</h2>
      {status.anomalies.map((item, index) => <div className="declaration finding" key={index}>
        <Badge tone="attention">Review required</Badge>
        <h3>{endpoint(item.method, item.path)}</h3>
        <p>Does not declare <code>{item.expression}</code>. {item.declaring} of {item.siblings} sibling routes under <code>{item.resource}</code> do.</p>
        <p>{frameworkLabel(item.framework)} · <Source {...item.source}/></p>
      </div>)}
    </section> : <Empty title="No sibling differences observed"><p>Only groups of three or more routes where one differs are compared.</p></Empty>}
    <Limits items={['A difference between sibling routes can be intentional. Naming is the only evidence that a declaration concerns authorization.', status.limits]}/>
  </>;
}

export function RoleTestsPanel() {
  const [result, setResult] = useState<{ code: string; cases: number; omitted: string[] }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  async function run() {
    setWorking(true); setError(''); setNotice(''); setResult(undefined);
    try { setResult(await window.cress.roleTests()); } catch (caught) { setError(message(caught)); } finally { setWorking(false); }
  }
  async function save() {
    setError(''); setNotice('');
    try { if (result && await window.cress.exportText(result.code, 'mjs')) setNotice('Export saved.'); } catch (caught) { setError(message(caught)); }
  }
  return <section className="panel role-tests">
    <h2>Role tests</h2>
    <p>One file from cress.lock and the Access Matrix roles, run with <code>node --test</code> against a server on this machine. It refuses other hosts, and sends requests that can change data only with <code>CRESS_ALLOW_WRITES=1</code>.</p>
    <div className="toolbar">
      <button onClick={() => void run()} disabled={working}>{working ? 'Generating…' : 'Generate role tests'}</button>
      {result && result.cases > 0 && <button onClick={() => void save()}>Export role tests</button>}
    </div>
    {error && <p role="alert" className="feedback error">{error}</p>}
    {notice && <p role="status" className="feedback success">{notice}</p>}
    {result && <>
      <p>{result.cases ? `${result.cases} ${result.cases === 1 ? 'check' : 'checks'} generated.` : 'No role expectations to test. Add them in Access Matrix and save.'}</p>
      {result.omitted.length > 0 && <ul>{result.omitted.map(line => <li key={line}>Not covered: {line}</li>)}</ul>}
      {result.cases > 0 && <pre tabIndex={0} aria-label="Generated role tests">{result.code}</pre>}
    </>}
  </section>;
}

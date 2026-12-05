import { Mascot } from './Mascot';
import { version } from '../../package.json';
import { releases, WhatsNew, type Release } from './WhatsNew';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProjectAnalysis, ProjectRoute } from '../../src/multiframework/project';
import type { PolicyResult } from '../../src/multiframework/policies';
import type { ProjectDiff } from '../../src/multiframework/project-diff';
import './style.css';
import './theme.css';
import { Onboarding } from './Onboarding';
import { Settings } from './Settings';
import { Palette, type Command } from './Palette';
import { applyPreferences, loadPreferences, type Preferences, unseenReleases } from './preferences';
import { Icon, Modal, PageHeader, pages, type View } from './UI';
import { Explorer, emptyFilters, type RouteFilters } from './Explorer';
import { Studio } from './Studio';
import { Matrix } from './Matrix';
import { Review } from './Review';
import { Overview } from './Overview';
import { Experience } from './Experience';
import type { Report } from './CoverageReport';
import { Lockfile, Siblings } from './Lockfile';
import type { LockStatus } from '../../src/multiframework/check';
import type { RoleTests } from '../../src/multiframework/role-tests';
import type { AccessMatrix, TestScenario, TestRunner } from '../../src/multiframework/experience';

interface UpdateInfo { currentVersion: string; latestVersion?: string; available: boolean; supported: boolean; message?: string }
type UpdatePhase = 'checking' | 'downloading' | 'verifying' | 'installing' | 'restarting';
interface UpdateProgress { phase: UpdatePhase; receivedBytes?: number; totalBytes?: number | null; percent?: number | null }
declare global {
  interface Window {
    cress: {
      openProject(): Promise<string | null>;
      recentProjects(): Promise<string[]>;
      openRecent(path: string): Promise<string>;
      clearRecent(): Promise<void>;
      scan(path: string): Promise<ProjectAnalysis>;
      gitRefs(): Promise<string[]>;
      compare(base: string): Promise<{ diff: ProjectDiff; policies: PolicyResult[] }>;
      exportResult(kind: 'scan' | 'diff' | 'html'): Promise<boolean>;
      lockStatus(): Promise<LockStatus>;
      writeLock(): Promise<LockStatus>;
      roleTests(): Promise<RoleTests>;
      loadMatrix(): Promise<AccessMatrix>;
      saveMatrix(matrix: AccessMatrix): Promise<AccessMatrix>;
      detectRunner(index: number): Promise<TestRunner[]>;
      generateTest(index: number, scenarios: TestScenario[], runner: TestRunner): Promise<string>;
      coverage(includeOpenApi?: boolean): Promise<Report>;
      importOpenApi(): Promise<Report | null>;
      openApiSource(): Promise<{ file: string; text: string }>;
      exportText(content: string, extension: string): Promise<boolean>;
      checkUpdate(): Promise<UpdateInfo>;
      installUpdate(): Promise<{ status: string }>;
      onUpdateProgress(callback: (progress: UpdateProgress) => void): () => void;
    };
  }
}

function message(error: unknown) { return error instanceof Error ? error.message : String(error); }
function folderName(path: string) { return path.split(/[\\/]/).filter(Boolean).pop() ?? path; }

function App() {
  const [project, setProject] = useState('');
  const [result, setResult] = useState<ProjectAnalysis | null>(null);
  const [scanVersion, setScanVersion] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const [routeFilters, setRouteFilters] = useState<RouteFilters>(emptyFilters);
  const [focusedRoute, setFocusedRoute] = useState<ProjectRoute>();
  const [view, setView] = useState<View>('overview');
  const [collapsed, setCollapsed] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 860px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 860px)');
    const resize = () => { setCompact(media.matches); setCollapsed(false); };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  useEffect(() => {
    if (!result) return;
    const heading = contentRef.current?.querySelector('h1');
    heading?.focus({ preventScroll: true });
    contentRef.current?.parentElement?.scrollTo(0, 0);
  }, [view, result]);
  const [diff, setDiff] = useState<ProjectDiff | null>(null);
  const [notice, setNotice] = useState('');
  const [policies, setPolicies] = useState<PolicyResult[]>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateWorking, setUpdateWorking] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const info = await window.cress.checkUpdate();
        if (active) setUpdateInfo(info);
      } catch { /* Offline analysis remains available and the update icon stays hidden. */ }
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 60 * 60 * 1000);
    const unsubscribe = window.cress.onUpdateProgress(progress => {
      if (active) setUpdateProgress(progress);
    });
    return () => { active = false; window.clearInterval(interval); unsubscribe(); };
  }, []);
  async function handleUpdate() {
    if (!updateInfo?.available || updateWorking) return;
    setUpdateWorking(true);
    try {
      await window.cress.installUpdate();
    } catch (error) {
      setError(message(error));
    } finally {
      setUpdateProgress(null);
      setUpdateWorking(false);
    }
  }
  const [matrix, setMatrix] = useState<AccessMatrix>();
  const [matrixDirty, setMatrixDirty] = useState(false);
  const [matrixSaving, setMatrixSaving] = useState(false);
  const [matrixFailed, setMatrixFailed] = useState(false);
  const [switchConfirm, setSwitchConfirm] = useState<{ recent?: string }>();
  const [preferences, setPreferences] = useState(loadPreferences);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const change = (changes: Partial<Preferences>) => setPreferences(current => ({ ...current, ...changes }));
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => applyPreferences(preferences, media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [preferences]);
  useEffect(() => { void window.cress.recentProjects().then(setRecent).catch(() => {}); }, [project]);
  useEffect(() => {
    if (!result || scanning || view !== 'matrix' || matrix || matrixFailed) return;
    let active = true;
    void window.cress.loadMatrix().then(data => { if (active) setMatrix(data); }).catch(error => {
      if (active) { setError(message(error)); setMatrixFailed(true); }
    });
    return () => { active = false; };
  }, [result, scanning, view, matrix, matrixFailed]);

  async function saveMatrix() {
    if (!matrix || matrixSaving) return;
    setMatrixSaving(true);
    setError('');
    try {
      setMatrix(await window.cress.saveMatrix(matrix));
      setMatrixDirty(false);
      setDiff(null);
      setNotice('Policies saved to .cress.json.');
    } catch (error) { setError(message(error)); }
    finally { setMatrixSaving(false); }
  }

  async function compare(base: string) {
    setComparing(true);
    setError('');
    setNotice('');
    setDiff(null);
    try {
      const review = await window.cress.compare(base);
      setDiff(review.diff);
      setPolicies(review.policies);
    } catch (error) { setError(message(error)); }
    finally { setComparing(false); }
  }

  async function save(kind: 'scan' | 'diff' | 'html') {
    setError('');
    setNotice('');
    try { if (await window.cress.exportResult(kind)) setNotice('Export saved.'); }
    catch (error) { setError(message(error)); }
  }

  async function scan(path: string) {
    setScanning(true);
    setError('');
    setNotice('');
    try {
      setResult(await window.cress.scan(path));
      setScanVersion(version => version + 1);
      setFocusedRoute(undefined);
      setRouteFilters(emptyFilters);
      setDiff(null);
      if (path !== project) setReviewTab('git');
      if (!matrixDirty || path !== project) setMatrix(undefined);
      setMatrixFailed(false);
    } catch (error) { setError(message(error)); }
    finally { setScanning(false); }
  }

  async function open(recentPath?: string) {
    setOpening(true);
    setError('');
    try {
      const path = recentPath ? await window.cress.openRecent(recentPath) : await window.cress.openProject();
      if (!path) return;
      setMatrix(undefined);
      setMatrixDirty(false);
      setMatrixFailed(false);
      setProject(path);
      setResult(null);
      setDiff(null);
      setPolicies([]);
      setView('overview');
      await scan(path);
    } catch (error) { setError(message(error)); }
    finally { setOpening(false); }
  }

  const [reviewTab, setReviewTab] = useState<'git' | 'lock' | 'siblings'>('git');
  const [coverageStart, setCoverageStart] = useState({ configured: false, drift: false });
  function navigate(page: View, filters: { framework?: string; application?: string; unresolved?: boolean; configured?: boolean; drift?: boolean } = {}) {
    if (page === view) return;
    setNotice('');
    setError('');
    if (page === 'routes') {
      setRouteFilters({ ...emptyFilters, framework: filters.framework ?? '', application: filters.application ?? '', status: filters.unresolved ? 'identity' : '' });
      setFocusedRoute(undefined);
    }
    if (page === 'matrix' || page === 'studio') setFocusedRoute(undefined);
    if (page === 'coverage') setCoverageStart({ configured: Boolean(filters.configured), drift: Boolean(filters.drift) });
    setView(page);
    if (compact) setCollapsed(false);
  }
  function inspectRoute(route: ProjectRoute) {
    setError('');
    setNotice('');
    setRouteFilters(emptyFilters);
    setFocusedRoute(result?.routes.find(candidate => candidate.source.file === route.source.file &&
      candidate.source.line === route.source.line && candidate.method === route.method &&
      candidate.application === route.application && candidate.path === route.path));
    setView('routes');
  }
  const rail = compact !== collapsed;
  const busy = opening || scanning || comparing || matrixSaving;
  function requestOpen(recentPath?: string) {
    if (busy) return;
    if (matrixDirty) setSwitchConfirm({ recent: recentPath });
    else void open(recentPath);
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || !preferences.onboarded) return;
      const action = { k: () => setPaletteOpen(true), ',': () => setSettingsOpen(true), o: () => requestOpen(),
        r: () => { if (project && !busy) void scan(project); } }[event.key.toLowerCase()];
      if (!action) return;
      event.preventDefault();
      if (!document.querySelector('dialog[open]')) action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [reopenedNews, setReopenedNews] = useState<Release[]>();
  const commands: Command[] = [
    ...(result ? (Object.keys(pages) as View[]).map(page => ({ label: pages[page], kind: 'Page', run: () => navigate(page) })) : []),
    { label: 'Open project', kind: 'Action', run: () => requestOpen() },
    ...(project ? [{ label: 'Rescan project', kind: 'Action', run: () => void scan(project) }] : []),
    { label: 'Open settings', kind: 'Action', run: () => setSettingsOpen(true) },
    ...(result && !busy ? result.routes.map(route => ({ label: `${route.method} ${route.path ?? 'Unresolved path'}`, kind: 'Route', run: () => inspectRoute(route) })) : []),
  ];
  const updateIndicator = <UpdateIndicator info={updateInfo} progress={updateProgress} working={updateWorking} onClick={() => void handleUpdate()}/>;
  // A fresh install has nothing to announce, so finishing onboarding marks this version as seen.
  if (!preferences.onboarded) return <Onboarding preferences={preferences} change={patch => change(patch.onboarded ? { ...patch, seenVersion: version } : patch)}/>;
  const unseen = unseenReleases(releases, preferences.seenVersion, version);
  const news = reopenedNews ?? unseen;
  return <div className="app">
    <aside className={rail ? 'sidebar rail' : 'sidebar'}>
      <div className="side-header">
        <div className="brand"><Mascot/><b>cress.</b></div>
        <button className="icon-button" aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!rail}
          title={rail ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}><Icon name="sidebar"/></button>
      </div>
      <button className="side-button search-button" aria-label="Search" title="Search (Ctrl K)" onClick={() => setPaletteOpen(true)}>
        <Icon name="search"/><span>Search</span><kbd>Ctrl K</kbd></button>
      {result && <nav id="workspace-nav" aria-label="Workspace">
        <i className="nav-indicator" data-index={Object.keys(pages).indexOf(view)} aria-hidden="true"/>
        {(Object.keys(pages) as View[]).map(page => <button key={page} title={pages[page]} aria-label={pages[page]}
          disabled={busy} aria-current={view === page ? 'page' : undefined} onClick={() => navigate(page)}>
          <Icon name={page}/><span>{pages[page]}</span>
        </button>)}
      </nav>}
      <div className="side-footer">
        {(project || recent.length > 0) && <div className="switcher" onKeyDown={event => {
          if (event.key !== 'Escape' || !switcherOpen) return;
          setSwitcherOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>('.project-button')?.focus();
        }}>
          {switcherOpen && <div className="project-list" id="project-list" role="group" aria-label="Projects">
            {recent.map((path, index) => <button key={path} className={`side-button stagger-${index}`} title={path} disabled={busy}
              aria-current={path === project ? 'true' : undefined} onClick={() => { setSwitcherOpen(false); if (path !== project) requestOpen(path); }}>
              <Icon name="folder"/><span>{folderName(path)}</span></button>)}
            <button className="side-button add-project" title="Add project" disabled={busy}
              onClick={() => { setSwitcherOpen(false); requestOpen(); }}><Icon name="plus"/><span>Add project</span></button>
          </div>}
          <button className="side-button project-button" title={project ? `Switch project · ${project}` : 'Switch project'} aria-label="Switch project"
            aria-expanded={switcherOpen} aria-controls="project-list" disabled={busy} onClick={() => setSwitcherOpen(!switcherOpen)}>
            <Icon name="folder"/><span>{project ? folderName(project) : 'Projects'}</span><Icon name="chevron"/></button>
        </div>}
        <div className="user"><span className="avatar" aria-hidden="true">{(preferences.name.trim()[0] ?? '?').toUpperCase()}</span>
          <span className="user-name">{preferences.name.trim() || 'Your name'}</span>
          <button className="icon-button" aria-label="Settings" title="Settings (Ctrl ,)" onClick={() => setSettingsOpen(true)}><Icon name="gear"/></button></div>
      </div>
    </aside>
    <main>
      <div className="topbar">{updateIndicator}</div>
      <div className="main-content" ref={contentRef}>
        {!project && <div className="welcome"><Mascot/>
          <h1>Explore authorization in your code</h1>
          <p>I’m Cressy. Open a project folder to inspect routes and access declarations on this device.</p>
          <div className="actions"><button className="primary" disabled={opening} onClick={() => void open()}>Open project</button></div>
          {recent.length > 0 && <section className="recent" aria-label="Recent projects"><h2>Recent projects</h2>
            {recent.map((path, index) => <button key={path} className={`recent-project stagger-${index}`} disabled={busy} onClick={() => requestOpen(path)}>
              <Icon name="folder"/><span><strong>{folderName(path)}</strong><small>{path}</small></span></button>)}
          </section>}
        </div>}
        {project && !result && !scanning && error && <button className="primary" onClick={() => void scan(project)}>Retry scan</button>}
        {scanning && <div className="scanning" role="status"><Mascot/><span>Scanning project…</span><i aria-hidden="true"/></div>}
        {error && <p role="alert" className="feedback error">{error}</p>}
        {notice && <p role="status" className="feedback success">{notice}</p>}
        {result && <div inert={scanning}>
          <PageHeader view={view} actions={<button onClick={() => void scan(project)} disabled={busy}>Rescan</button>}/>
          <div className="view" key={view}>
          {view === 'overview' && <Overview key={scanVersion} name={preferences.name.trim().split(' ')[0] ?? ''} analysis={result} navigate={navigate} exportScan={() => void save('scan')}/>}
          {view === 'routes' && <Explorer key={scanVersion} analysis={result} initialFilters={routeFilters} initialRoute={focusedRoute}
            handoff={(page, route) => { setFocusedRoute(route); setView(page); }}/>}
          {view === 'changes' && <>
            <div className="section-tabs review-tabs" role="group" aria-label="Authorization review">
              {([['git', 'Git changes'], ['lock', 'Lockfile'], ['siblings', 'Sibling routes']] as const).map(([value, label]) =>
                <button key={value} aria-pressed={reviewTab === value} onClick={() => setReviewTab(value)}>{label}</button>)}
            </div>
            {reviewTab === 'git' && <Review diff={diff} policies={policies} loading={comparing || matrixSaving}
              compare={compare} exportReview={kind => void save(kind)} openMatrix={() => navigate('matrix')}/>}
            {reviewTab === 'lock' && <Lockfile key={scanVersion}/>}
            {reviewTab === 'siblings' && <Siblings key={scanVersion}/>}
          </>}
          {view === 'matrix' && (matrix
            ? <Matrix key={scanVersion} analysis={result} matrix={matrix} focusedRoute={focusedRoute} dirty={matrixDirty} saving={matrixSaving}
              update={data => { setMatrix(data); setMatrixDirty(true); setNotice(''); }} save={() => void saveMatrix()} inspectRoute={inspectRoute}/>
            : matrixFailed ? <button onClick={() => { setError(''); setMatrixFailed(false); }}>Retry loading policies</button>
              : <p role="status">Loading policies…</p>)}
          {view === 'studio' && <Studio key={scanVersion} analysis={result} focusedRoute={focusedRoute}/>}
          {view === 'coverage' && <Experience key={scanVersion} initialCoverageFilter={coverageStart.configured ? 'With policy' : 'All routes'}
            initialTab={coverageStart.drift ? 'drift' : 'coverage'} analysis={result} inspectRoute={inspectRoute} openMatrix={route => {
              navigate('matrix'); setFocusedRoute(route);
            }}/>}
          </div>
        </div>}
        {switchConfirm && <Modal title="Switch projects?" close={() => setSwitchConfirm(undefined)}>
          <p>This project has unsaved policy changes.</p><div className="toolbar dialog-actions">
            <button autoFocus onClick={() => setSwitchConfirm(undefined)}>Cancel</button>
            <button className="danger-button" onClick={() => { const target = switchConfirm.recent; setSwitchConfirm(undefined); void open(target); }}>Discard and switch</button>
          </div></Modal>}
        {news.length > 0 && !settingsOpen && <WhatsNew shown={news} close={() => { setReopenedNews(undefined); change({ seenVersion: version }); }}/>}
        {settingsOpen && <Settings preferences={preferences} change={change} close={() => setSettingsOpen(false)}
          showNews={() => { setSettingsOpen(false); setReopenedNews(unseenReleases(releases, '', version)); }}
          clearRecent={async () => { await window.cress.clearRecent(); setRecent([]); }}/>}
        {paletteOpen && <Palette commands={commands} close={() => setPaletteOpen(false)}/>}
      </div>
    </main>
  </div>;
}
function UpdateIndicator({ info, progress, working, onClick }: { info: UpdateInfo | null; progress: UpdateProgress | null; working: boolean; onClick: () => void }) {
  if (progress && working) {
    const labels: Record<UpdatePhase, string> = {
      checking: 'Checking update',
      downloading: 'Downloading update',
      verifying: 'Verifying update',
      installing: 'Installing update',
      restarting: 'Restarting Cress',
    };
    const percentage = typeof progress.percent === 'number' && Number.isFinite(progress.percent) ? Math.max(0, Math.min(100, progress.percent)) : null;
    const label = labels[progress.phase] + (percentage !== null ? ': ' + percentage + '%' : '…');
    const circumference = 2 * Math.PI * 14;
    return <span className={percentage === null ? 'update-progress update-indeterminate' : 'update-progress'} role="progressbar" aria-label={label} aria-valuemin={percentage === null ? undefined : 0} aria-valuemax={percentage === null ? undefined : 100} aria-valuenow={percentage ?? undefined} aria-valuetext={label} title={label}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="update-track" cx="18" cy="18" r="14"/>
        <circle className="update-arc" cx="18" cy="18" r="14" strokeDasharray={percentage === null ? '25 63' : circumference} strokeDashoffset={percentage === null ? 0 : circumference * (1 - percentage / 100)}/>
      </svg>
    </span>;
  }
  if (!info?.available) return null;
  return <button type="button" className="update-icon" onClick={onClick} disabled={working} title={'New Cress update available: ' + info.latestVersion} aria-label={'New Cress update available: ' + info.latestVersion}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 5-5m-5 5-5-5M4 18v2h16v-2"/></svg>
  </button>;
}
createRoot(document.getElementById('root')!).render(<App/>);

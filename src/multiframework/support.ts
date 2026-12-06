import type { ProjectAnalysis } from './project.js';

/** What Cress could not read, per application. Absence from this list is not a completeness claim. */
export interface SupportNotice { application: string; framework: string | null; level: 'partial' | 'none'; reasons: string[];
  /** Set when the routes were read and only something outside them was not: `cress.lock` still says read. */
  routesRead?: true }

const coverageGap = /requires? review|mount point was not observed|prefix|no routes were recognized|Could not (?:analyze|read)|malformed|parse errors|too large|Skipped symbolic link|not applied to individual routes/i;
const generic = /^(?:[\w ./+-]+ routes are read from source conventions|Next\.js middleware matchers|Chi mounts, indirect)/;

export function supportNotices(analysis: Pick<ProjectAnalysis, 'applications' | 'routes' | 'warnings'>, unlinked: Array<{ file: string; kind: 'protection' | 'controller'; line: number }> = []): SupportNotice[] {
  if (!analysis.applications.length) {
    return [{ application: '.', framework: null, level: 'none', reasons: ['No supported API framework was detected. Nothing here describes this project.'] }];
  }
  const roots = analysis.applications.map(app => app.root).sort((a, b) => b.length - a.length);
  const ownerOf = (warning: string) => roots.find(root => root !== '.' && (warning.startsWith(`${root}/`) || warning.startsWith(`${root}:`))) ?? (roots.includes('.') ? '.' : roots.length === 1 ? roots[0] : undefined);
  const gaps = analysis.warnings.filter(warning => coverageGap.test(warning) && !generic.test(warning));
  const rootOf = (file: string) => roots.find(root => root === '.' || file.startsWith(`${root}/`));
  // Source outside every application is still source nobody read.
  const orphans = unlinked.filter(u => rootOf(u.file) === undefined);
  const outside: SupportNotice[] = orphans.length ? [{ application: '.', framework: null, level: 'partial', reasons: [`${orphans.length} protection(s) or controller(s) outside every detected application: ${orphans.slice(0, 3).map(u => u.file).join(', ')}.`] }] : [];
  return [...outside, ...analysis.applications.flatMap(({ framework, root }, index) => {
    // A file is counted once, for the first application at its root.
    const mine = analysis.applications.findIndex(a => a.root === root) === index ? unlinked.filter(u => rootOf(u.file) === root) : [];
    const protections = mine.filter(u => u.kind === 'protection'); const controllers = mine.filter(u => u.kind === 'controller');
    const first = (items: typeof mine) => items.slice(0, 3).map(u => u.kind === 'protection' ? `${u.file}:${u.line}` : u.file).join(', ');
    const routes = analysis.routes.filter(route => route.framework === framework && route.application === root);
    const unresolved = routes.filter(route => route.path === null || route.method === 'UNRESOLVED').length;
    const reasons = [
      ...(!routes.length ? ['Framework detected, but no routes were recognized.'] : []),
      ...(protections.length ? [`${protections.length} protection(s) in source not tied to a route that was read: ${first(protections)}.`] : []),
      ...(controllers.length ? [`${controllers.length} controller file(s) with no route that was read: ${first(controllers)}.`] : []),
      ...(unresolved ? [`${unresolved} route${unresolved === 1 ? ' has' : 's have'} an unresolved method or path.`] : []),
      // A skipped link may stand for any application's source.
      ...gaps.filter(warning => ownerOf(warning) === root || warning.startsWith('Skipped symbolic link')),
    ];
    const outsideRoutes = routes.length > 0 && reasons.length === Number(protections.length > 0) + Number(controllers.length > 0);
    return reasons.length ? [{ application: root, framework, level: routes.length ? 'partial' as const : 'none' as const, reasons, ...(outsideRoutes && { routesRead: true as const }) }] : [];
  })];
}

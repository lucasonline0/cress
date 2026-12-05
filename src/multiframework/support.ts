import type { ProjectAnalysis } from './project.js';

/** What Cress could not read, per application. Absence from this list is not a completeness claim. */
export interface SupportNotice { application: string; framework: string | null; level: 'partial' | 'none'; reasons: string[] }

const coverageGap = /requires? review|mount point was not observed|prefix|no routes were recognized|Could not (?:analyze|read)|malformed|parse errors|too large|Skipped symbolic link|not applied to individual routes/i;
const generic = /^(?:[\w ./+-]+ routes are read from source conventions|Next\.js middleware matchers|Chi mounts, indirect)/;

export function supportNotices(analysis: Pick<ProjectAnalysis, 'applications' | 'routes' | 'warnings'>): SupportNotice[] {
  if (!analysis.applications.length) {
    return [{ application: '.', framework: null, level: 'none', reasons: ['No supported API framework was detected. Nothing here describes this project.'] }];
  }
  const roots = analysis.applications.map(app => app.root).sort((a, b) => b.length - a.length);
  const ownerOf = (warning: string) => roots.find(root => root !== '.' && (warning.startsWith(`${root}/`) || warning.startsWith(`${root}:`))) ?? (roots.includes('.') ? '.' : roots.length === 1 ? roots[0] : undefined);
  const gaps = analysis.warnings.filter(warning => coverageGap.test(warning) && !generic.test(warning));
  return analysis.applications.flatMap(({ framework, root }) => {
    const routes = analysis.routes.filter(route => route.framework === framework && route.application === root);
    const unresolved = routes.filter(route => route.path === null || route.method === 'UNRESOLVED').length;
    const reasons = [
      ...(!routes.length ? ['Framework detected, but no routes were recognized.'] : []),
      ...(unresolved ? [`${unresolved} route${unresolved === 1 ? ' has' : 's have'} an unresolved method or path.`] : []),
      // A skipped link may stand for any application's source.
      ...gaps.filter(warning => ownerOf(warning) === root || warning.startsWith('Skipped symbolic link')),
    ];
    return reasons.length ? [{ application: root, framework, level: routes.length ? 'partial' as const : 'none' as const, reasons }] : [];
  });
}

import type { ProjectAnalysis, ProjectRoute } from './project.js';

/** A route that lacks a declaration its siblings share. A reason to look, never a verdict. */
export interface SiblingAnomaly {
  status: 'REVIEW_REQUIRED'; application: string; framework: string; resource: string;
  method: string; path: string; source: ProjectRoute['source']; expression: string;
  declaring: number; siblings: number; examples: Array<{ method: string; path: string; source: ProjectRoute['source'] }>;
}

/** Narrower than handler-check detection: data-layer names such as `session.add` must not qualify. */
const accessWords = /require_?(?:user|session)|ensure_?(?:user|logged)|(?:login|session|user)_?required|^protect$|auth|permi|role|guard|jwt|log_?in|admin|owner|polic|current_?user|forbid|(?:^|[.:>_])can[A-Z_]/i;
/** The first segment that names a resource, after any `api` and version prefixes. */
function resourceOf(path: string): string {
  const segments = path.split('/').filter(Boolean);
  const index = segments.findIndex(segment => !/^(?:api|v\d+)$/i.test(segment));
  return `/${segments.slice(0, index < 0 ? segments.length : index + 1).join('/')}`;
}

export function siblingAnomalies(analysis: Pick<ProjectAnalysis, 'routes'>): SiblingAnomaly[] {
  const groups = new Map<string, ProjectRoute[]>();
  for (const route of analysis.routes) {
    if (route.path === null || route.method === 'UNRESOLVED') continue;
    // Reads and writes are compared apart: public reads beside guarded writes are ordinary.
    const reads = /^(?:GET|HEAD|OPTIONS)$/.test(route.method);
    const key = JSON.stringify([route.application, route.framework, resourceOf(route.path), reads]);
    groups.set(key, [...(groups.get(key) ?? []), route]);
  }
  const found: SiblingAnomaly[] = [];
  for (const routes of groups.values()) {
    if (routes.length < 3) continue;
    const has = (route: ProjectRoute, expression: string) => route.declarations.some(d => d.expression === expression);
    const expressions = new Set(routes.flatMap(r => r.declarations.map(d => d.expression)).filter((e): e is string => !!e && accessWords.test(e)));
    for (const expression of [...expressions].sort()) {
      const declaring = routes.filter(route => has(route, expression));
      if (declaring.length !== routes.length - 1) continue;
      const odd = routes.find(route => !has(route, expression))!;
      found.push({
        status: 'REVIEW_REQUIRED', application: odd.application, framework: odd.framework, resource: resourceOf(odd.path!),
        method: odd.method, path: odd.path!, source: odd.source, expression, declaring: declaring.length, siblings: routes.length,
        examples: declaring.slice(0, 3).map(r => ({ method: r.method, path: r.path!, source: r.source })),
      });
    }
  }
  return found;
}

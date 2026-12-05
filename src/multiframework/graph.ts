/** A small, language-neutral model of routers, so prefixes, mounts and middleware order are resolved in one place. */
export type DeclarationKind = 'middleware' | 'decorator' | 'handler check' | 'route option' | 'helper call' | `middleware after ${string}`;
export type DeclarationScope = 'global' | 'router' | 'handler' | 'unknown';
export interface Observed { expression: string; kind: DeclarationKind; scope: DeclarationScope; source: { file: string; line: number } }
export interface RawRoute { method: string; path: string | null; handler: string; file: string; line: number; declarations: Observed[] }
export type RouterEvent =
  | { type: 'use'; pattern: string; declarations: Observed[] }
  | { type: 'route'; route: RawRoute }
  | { type: 'mount'; prefix: string | null; child: string; declarations: Observed[]; file: string; line: number };
export interface Router {
  id: string; file: string; line: number; prefix: string;
  /** An application object serves requests itself; other routers need an observed mount. */
  app: boolean; events: RouterEvent[];
}
export interface RouteResult { routes: RawRoute[]; warnings: string[] }

export function joinPath(prefix: string, suffix: string): string {
  const joined = `/${prefix}/${suffix}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}
function applies(pattern: string, path: string | null): boolean {
  if (pattern === '' || pattern === '*' || pattern === '/*' || pattern === '/') return true;
  if (path === null) return false;
  const base = pattern.replace(/\/?\*+$/, '');
  return path === base || path.startsWith(`${base}/`);
}
export class RouterGraph {
  readonly routers = new Map<string, Router>();
  readonly warnings: string[] = [];
  router(id: string, file: string, line: number, app = false, prefix = ''): Router {
    let found = this.routers.get(id);
    if (!found) { found = { id, file, line, prefix, app, events: [] }; this.routers.set(id, found); }
    return found;
  }
  resolve(): RouteResult {
    const routes: RawRoute[] = []; const warnings = [...this.warnings];
    const mounted = new Set<string>(); const visited = new Set<string>();
    for (const router of this.routers.values()) for (const event of router.events) if (event.type === 'mount' && event.child !== router.id) mounted.add(event.child);
    let budget = 20_000;
    const walk = (router: Router, prefix: string | null, inherited: Array<{ pattern: string; declarations: Observed[] }>, chain: Set<string>) => {
      visited.add(router.id);
      const base = prefix === null ? null : router.prefix ? joinPath(prefix, router.prefix) : prefix;
      const active = [...inherited];
      for (const event of router.events) {
        if (budget-- <= 0) return;
        if (event.type === 'use') active.push({ pattern: event.pattern && base !== null ? joinPath(base, event.pattern) : event.pattern, declarations: event.declarations });
        else if (event.type === 'route') {
          const path = base === null || event.route.path === null ? null : joinPath(base, event.route.path);
          const chainDeclarations = active.filter(item => applies(item.pattern, path)).flatMap(item => item.declarations);
          routes.push({ ...event.route, path, declarations: [...chainDeclarations, ...event.route.declarations] });
        } else {
          const child = this.routers.get(event.child);
          if (!child) { warnings.push(`${event.file}:${event.line}: mounted router requires review.`); continue; }
          if (chain.has(child.id)) { warnings.push(`${event.file}:${event.line}: recursive router mount requires review.`); continue; }
          const at = base === null || event.prefix === null ? null : event.prefix ? joinPath(base, event.prefix) : base;
          walk(child, at, [...active.filter(item => at === null || item.pattern === '' || item.pattern === '*' || item.pattern === '/*' || applies(item.pattern, at) || item.pattern.startsWith(at)), ...(event.declarations.length ? [{ pattern: '', declarations: event.declarations }] : [])], new Set([...chain, child.id]));
        }
      }
    };
    const all = [...this.routers.values()];
    for (const router of all) if (!mounted.has(router.id)) {
      if (!router.app && router.events.some(event => event.type === 'route')) warnings.push(`${router.file}:${router.line}: router mount point was not observed; paths may be missing a prefix.`);
      walk(router, '', [], new Set([router.id]));
    }
    for (const router of all) if (!visited.has(router.id)) { warnings.push(`${router.file}:${router.line}: router mount cycle requires review.`); walk(router, '', [], new Set([router.id])); }
    if (budget <= 0) warnings.push('Router graph is too large; some routes were not expanded.');
    return { routes, warnings };
  }
}

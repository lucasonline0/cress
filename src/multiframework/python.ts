import path from 'node:path';
import { all, field, kid, kids, line, literal, looksLikeCheck, parseSource, short, type Node } from './ast.js';
import type { ProjectFile } from './detection.js';
import { joinPath, RouterGraph, type Observed, type RawRoute, type RouteResult } from './graph.js';

export type PythonFramework = 'fastapi' | 'flask' | 'django';
interface Module { file: string; name: string; root: Node; imports: Map<string, string>; functions: Map<string, Node> }
const verbs = /^(get|post|put|patch|delete|head|options)$/;

function readModule(file: string, content: string): Module {
  const root = parseSource('python', content);
  const name = file.replace(/\.py$/, '').replace(/\/__init__$/, '').replaceAll('/', '.');
  const module: Module = { file, name, root, imports: new Map(), functions: new Map() };
  const packageName = file.endsWith('__init__.py') ? name : name.split('.').slice(0, -1).join('.');
  for (const statement of all(root, 'import_from_statement')) {
    const source = field(statement, 'module_name')!.text();
    const dots = source.match(/^\.*/)![0].length;
    const parts = dots ? packageName.split('.').filter(Boolean) : [];
    const base = [...parts.slice(0, parts.length - Math.max(dots - 1, 0)), ...source.slice(dots).split('.')].filter(Boolean).join('.');
    for (const item of kids(statement).slice(1)) {
      const original = item.kind() === 'aliased_import' ? field(item, 'name')!.text() : item.text();
      const alias = item.kind() === 'aliased_import' ? field(item, 'alias')!.text() : original;
      module.imports.set(alias, base ? `${base}.${original}` : original);
    }
  }
  for (const statement of all(root, 'import_statement')) for (const item of kids(statement)) {
    if (item.kind() === 'aliased_import') module.imports.set(field(item, 'alias')!.text(), field(item, 'name')!.text());
    else module.imports.set(item.text(), item.text());
  }
  for (const fn of [...all(root, 'function_definition'), ...all(root, 'class_definition')]) module.functions.set(field(fn, 'name')!.text(), fn);
  return module;
}
function argumentsOf(call: Node): { positional: Node[]; keywords: Map<string, Node> } {
  const list = field(call, 'arguments'); const items = list ? kids(list) : [];
  return {
    positional: items.filter(item => item.kind() !== 'keyword_argument'),
    keywords: new Map(items.filter(item => item.kind() === 'keyword_argument').map(item => [field(item, 'name')!.text(), field(item, 'value')!])),
  };
}
function decoratorsOf(definition: Node): Node[] {
  const parent = definition.parent();
  return parent?.kind() === 'decorated_definition' ? parent.children().filter(child => child.kind() === 'decorator').map(child => kids(child)[0]!) : [];
}
function elements(node: Node | undefined): Node[] { return !node ? [] : ['list', 'tuple'].includes(String(node.kind())) ? kids(node) : [node]; }

export function analyzePythonSources(framework: PythonFramework, files: ProjectFile[]): RouteResult {
  const modules = files.filter(file => file.file.endsWith('.py') && !/(?:^|\/)(?:tests?|migrations)\/|(?:^|\/)test_[^/]*\.py$/.test(file.file)).map(file => readModule(file.file, file.content));
  /** Match a dotted name against project modules, tolerating a source directory prefix. */
  const find = (dotted: string) => { const found = modules.filter(m => m.name === dotted || m.name.endsWith(`.${dotted}`)); return found.length === 1 ? found[0] : found.find(m => m.name === dotted); };
  const observed = (module: Module, node: Node, kind: Observed['kind'], scope: Observed['scope']): Observed => ({ expression: short(node.text()), kind, scope, source: { file: module.file, line: line(node) } });
  const calls = (module: Module, fn: Node): Observed[] => all(fn, 'call').filter(call => !call.ancestors().some(a => a.kind() === 'decorator') && looksLikeCheck(field(call, 'function')!.text()) && !/^(?:Depends|Security)$/.test(field(call, 'function')!.text())).slice(0, 20).map(call => observed(module, call, 'handler check', 'handler'));
  return framework === 'django' ? django() : decorated(framework);

  function decorated(kind: 'fastapi' | 'flask'): RouteResult {
    const graph = new RouterGraph();
    const routers = new Map<string, string>();
    /** Upper-case string constants that have a single value in the project, such as `API_V1_STR`. */
    const constants = new Map<string, string | null>();
    for (const module of modules) for (const assignment of all(module.root, 'assignment')) {
      const name = field(assignment, 'left')?.text(); const value = literal(field(assignment, 'right'));
      if (!name || !/^[A-Z][A-Z0-9_]*$/.test(name) || value === null) continue;
      constants.set(name, constants.has(name) && constants.get(name) !== value ? null : value);
    }
    const prefixOf = (node: Node | undefined): string | null => {
      if (!node) return '';
      const name = node.text().match(/^(?:[\w]+\.)*([A-Z][A-Z0-9_]*)$/)?.[1];
      return literal(node) ?? (name ? constants.get(name) ?? null : null);
    };
    for (const module of modules) for (const assignment of all(module.root, 'assignment')) {
      const right = field(assignment, 'right'); const left = field(assignment, 'left')?.text();
      if (!left || right?.kind() !== 'call') continue;
      const constructor = field(right, 'function')!.text().split('.').at(-1)!;
      const app = constructor === (kind === 'fastapi' ? 'FastAPI' : 'Flask');
      if (!app && constructor !== (kind === 'fastapi' ? 'APIRouter' : 'Blueprint')) continue;
      const { keywords } = argumentsOf(right);
      const id = `${module.name}:${left}`;
      const router = graph.router(id, module.file, line(assignment), app, prefixOf(keywords.get(kind === 'fastapi' ? 'prefix' : 'url_prefix')) ?? '');
      routers.set(id, id);
      const dependencies = elements(keywords.get('dependencies'));
      if (dependencies.length) router.events.push({ type: 'use', pattern: '', declarations: dependencies.map(item => observed(module, item, 'middleware', app ? 'global' : 'router')) });
    }
    const resolve = (module: Module, expression: string): string | undefined => {
      if (routers.has(`${module.name}:${expression}`)) return `${module.name}:${expression}`;
      const parts = expression.split('.'); const imported = module.imports.get(parts[0]!);
      if (!imported) return undefined;
      const full = [imported, ...parts.slice(1)].join('.').split('.');
      const target = find(full.slice(0, -1).join('.'));
      const id = target && `${target.name}:${full.at(-1)}`;
      return id && routers.has(id) ? id : undefined;
    };
    // Router-wide middleware and mounts are registered first: they apply regardless of source order.
    const routes: Array<{ router: string; route: RawRoute }> = [];
    const mounts: Array<() => void> = [];
    for (const module of modules) {
      for (const call of all(module.root, 'call')) {
        const callee = field(call, 'function')!;
        if (callee.kind() !== 'attribute') continue;
        const owner = resolve(module, field(callee, 'object')!.text()); if (!owner) continue;
        const method = field(callee, 'attribute')!.text();
        const { positional, keywords } = argumentsOf(call);
        if (method === 'include_router' || method === 'register_blueprint') {
          const child = positional[0] && resolve(module, positional[0].text());
          const prefix = keywords.get(kind === 'fastapi' ? 'prefix' : 'url_prefix');
          if (!child) { graph.warnings.push(`${module.file}:${line(call)}: included router requires review.`); continue; }
          mounts.push(() => graph.routers.get(owner)!.events.push({ type: 'mount', prefix: prefixOf(prefix), child, declarations: elements(keywords.get('dependencies')).map(item => observed(module, item, 'middleware', 'router')), file: module.file, line: line(call) }));
        } else if (method === 'add_middleware' && positional[0]) graph.routers.get(owner)!.events.push({ type: 'use', pattern: '', declarations: [observed(module, call, 'middleware', 'global')] });
        else if ((method === 'add_url_rule' || method === 'add_api_route') && positional[0]) {
          const view = keywords.get('view_func') ?? keywords.get('endpoint') ?? positional.at(-1)!;
          for (const verb of elements(keywords.get('methods')).map(item => literal(item) ?? 'UNRESOLVED').concat(keywords.get('methods') ? [] : ['GET'])) routes.push({ router: owner, route: { method: verb.toUpperCase(), path: literal(positional[0]), handler: view.text(), file: module.file, line: line(call), declarations: [] } });
        }
      }
      for (const definition of all(module.root, 'function_definition')) {
        const decorators = decoratorsOf(definition);
        const handler = field(definition, 'name')!.text();
        const registrations: Array<{ router: string; method: string; path: string | null; line: number; declarations: Observed[] }> = [];
        const others: Observed[] = [];
        for (const decorator of decorators) {
          const callee = decorator.kind() === 'call' ? field(decorator, 'function')! : decorator;
          const owner = callee.kind() === 'attribute' ? resolve(module, field(callee, 'object')!.text()) : undefined;
          const name = callee.kind() === 'attribute' ? field(callee, 'attribute')!.text() : callee.text();
          if (owner && name === 'before_request') { graph.routers.get(owner)!.events.push({ type: 'use', pattern: '', declarations: [{ expression: `before_request ${handler}`, kind: 'middleware', scope: 'router', source: { file: module.file, line: line(decorator) } }, ...calls(module, definition).map(item => ({ ...item, scope: 'router' as const }))] }); continue; }
          if (owner && decorator.kind() === 'call' && (verbs.test(name) || name === 'route' || name === 'api_route' || name === 'websocket')) {
            const { positional, keywords } = argumentsOf(decorator);
            const raw = literal(positional[0] ?? keywords.get(kind === 'fastapi' ? 'path' : 'rule'));
            const value = kind === 'flask' ? raw?.replace(/<(?:\w+:)?(\w+)>/g, ':$1') ?? null : raw;
            const methods = verbs.test(name) ? [name.toUpperCase()] : keywords.get('methods') ? elements(keywords.get('methods')).map(item => literal(item)?.toUpperCase() ?? 'UNRESOLVED') : [name === 'websocket' ? 'WS' : 'GET'];
            const dependencies = elements(keywords.get('dependencies')).map(item => observed(module, item, 'route option', 'handler'));
            if (value === null) graph.warnings.push(`${module.file}:${line(decorator)}: dynamic route path requires review.`);
            for (const method of methods) registrations.push({ router: owner, method, path: value, line: line(decorator), declarations: dependencies });
          } else others.push(observed(module, decorator, 'decorator', 'handler'));
        }
        if (!registrations.length) continue;
        const parameters = field(definition, 'parameters')!;
        const injected = all(parameters, 'call').filter(call => /(?:^|\.)(?:Depends|Security)$/.test(field(call, 'function')!.text()) && (/Security$/.test(field(call, 'function')!.text()) || looksLikeCheck(argumentsOf(call).positional[0]?.text() ?? ''))).map(call => observed(module, call, 'route option', 'handler'));
        // `CurrentUser = Annotated[User, Depends(...)]` style aliases read by their type name.
        for (const parameter of kids(parameters)) { const type = field(parameter, 'type'); if (type && !all(type, 'call').length && /^(?:Current|Auth|Admin)/.test(type.text())) injected.push(observed(module, parameter, 'route option', 'handler')); }
        for (const item of registrations) routes.push({ router: item.router, route: { method: item.method, path: item.path, handler, file: module.file, line: item.line, declarations: [...item.declarations, ...others, ...injected, ...calls(module, definition)] } });
      }
    }
    for (const mount of mounts) mount();
    for (const { router, route } of routes) graph.routers.get(router)!.events.push({ type: 'route', route });
    return graph.resolve();
  }

  function django(): RouteResult {
    const graph = new RouterGraph();
    const urlconfs = modules.filter(module => all(module.root, 'assignment').some(a => field(a, 'left')?.text() === 'urlpatterns'));
    const included = new Set<string>();
    for (const module of urlconfs) for (const call of all(module.root, 'call')) if (field(call, 'function')!.text() === 'include') { const target = literal(argumentsOf(call).positional[0]); const found = target ? find(target) : undefined; if (found) included.add(found.name); }
    for (const module of urlconfs) graph.router(module.name, module.file, 1, !included.has(module.name));
    const view = (module: Module, expression: Node): { handler: string; methods: string[]; declarations: Observed[] } => {
      let target = expression; const wrappers: Observed[] = [];
      while (target.kind() === 'call' && !/\.as_view$/.test(field(target, 'function')!.text())) {
        wrappers.push(observed(module, field(target, 'function')!, 'decorator', 'handler'));
        const next = argumentsOf(target).positional.at(-1); if (!next) break; target = next;
      }
      const text = target.kind() === 'call' ? field(target, 'function')!.text().replace(/\.as_view$/, '') : target.text();
      const parts = text.split('.'); const imported = module.imports.get(parts[0]!);
      const full = (imported ? [imported, ...parts.slice(1)].join('.') : `${module.name}.${text}`).split('.');
      const source = find(full.slice(0, -1).join('.')) ?? (imported ? undefined : module);
      const definition = source?.functions.get(full.at(-1)!);
      let methods = ['ANY']; const declarations = [...wrappers];
      if (source && definition) {
        for (const decorator of decoratorsOf(definition)) {
          const callee = decorator.kind() === 'call' ? field(decorator, 'function')!.text() : decorator.text();
          if (/(?:api_view|require_http_methods)$/.test(callee)) methods = elements(argumentsOf(decorator).positional[0]).map(item => literal(item) ?? 'ANY');
          else if (/require_(GET|POST)$/.test(callee)) methods = [callee.split('_').at(-1)!];
          if (!/api_view$|require_http_methods$/.test(callee)) declarations.push(observed(source, decorator, 'decorator', 'handler'));
        }
        if (definition.kind() === 'class_definition') {
          const body = field(definition, 'body')!;
          for (const base of kids(kid(definition, 'argument_list') ?? definition).filter(item => /Mixin$/.test(item.text()))) declarations.push(observed(source, base, 'decorator', 'handler'));
          for (const assignment of all(body, 'assignment')) if (/^(?:permission_classes|authentication_classes|permission_required)$/.test(field(assignment, 'left')!.text())) declarations.push(observed(source, assignment, 'route option', 'handler'));
          const defined = all(body, 'function_definition').map(fn => field(fn, 'name')!.text()).filter(name => verbs.test(name)).map(name => name.toUpperCase());
          if (defined.length) methods = defined;
        }
        declarations.push(...calls(source, definition));
      }
      return { handler: text, methods, declarations };
    };
    for (const module of urlconfs) for (const call of all(module.root, 'call')) {
      const callee = field(call, 'function')!.text();
      if (/\.register$/.test(callee) && literal(argumentsOf(call).positional[0]) !== null && /router/i.test(callee)) { graph.warnings.push(`${module.file}:${line(call)}: viewset router registration requires review.`); continue; }
      if (!/^(?:path|re_path|url)$/.test(callee)) continue;
      const [first, second] = argumentsOf(call).positional; if (!second) continue;
      const raw = literal(first);
      const value = raw === null ? null : callee === 'path' ? raw.replace(/<(?:\w+:)?(\w+)>/g, ':$1') : raw.replace(/^\^|\$$/g, '');
      const router = graph.routers.get(module.name)!;
      if (second.kind() === 'call' && field(second, 'function')!.text() === 'include') {
        const target = literal(argumentsOf(second).positional[0]); const child = target ? find(target) : undefined;
        if (child && graph.routers.has(child.name)) router.events.push({ type: 'mount', prefix: value, child: child.name, declarations: [], file: module.file, line: line(call) });
        else graph.warnings.push(`${module.file}:${line(call)}: included URL configuration requires review.`);
        continue;
      }
      const found = view(module, second);
      for (const method of found.methods) router.events.push({ type: 'route', route: { method, path: value === null ? null : joinPath('', value), handler: found.handler, file: module.file, line: line(call), declarations: found.declarations } });
    }
    const middleware = modules.filter(module => path.posix.basename(module.file) === 'settings.py').flatMap(module => all(module.root, 'assignment').filter(a => field(a, 'left')?.text() === 'MIDDLEWARE').flatMap(a => elements(field(a, 'right')).filter(item => looksLikeCheck(item.text())).map(item => observed(module, item, 'middleware', 'global'))));
    for (const router of graph.routers.values()) if (router.app && middleware.length) router.events.unshift({ type: 'use', pattern: '', declarations: middleware });
    return graph.resolve();
  }
}

import { all, field, kids, line, literal, looksLikeCheck, parseSource, short, type Node } from './ast.js';
import type { ProjectFile } from './detection.js';
import { joinPath, type Observed, type RawRoute, type RouteResult } from './graph.js';

const observed = (file: string, node: Node, kind: Observed['kind'], scope: Observed['scope']): Observed => ({ expression: short(node.text()), kind, scope, source: { file, line: line(node) } });
const resourceActions: Array<[string, string, string]> = [['index', 'GET', ''], ['create', 'GET', '/create'], ['store', 'POST', ''], ['show', 'GET', '/:id'], ['edit', 'GET', '/:id/edit'], ['update', 'PUT', '/:id'], ['destroy', 'DELETE', '/:id']];

export function analyzeLaravelSources(files: ProjectFile[]): RouteResult {
  const routes: RawRoute[] = []; const warnings: string[] = [];
  const controllers = new Map<string, { file: string; node: Node }>();
  const sources = files.filter(file => file.file.endsWith('.php') && !/(?:^|\/)tests\//.test(file.file)).map(file => ({ file: file.file, root: parseSource('php', file.content) }));
  for (const { file, root } of sources) for (const node of all(root, 'class_declaration')) controllers.set(field(node, 'name')!.text(), { file, node });
  const args = (node: Node) => { const list = field(node, 'arguments'); return list ? kids(list).map(item => kids(item).at(-1) ?? item) : []; };
  const elements = (node: Node | undefined): Node[] => !node ? [] : node.kind() === 'array_creation_expression' ? kids(node).map(item => kids(item).at(-1)!) : [node];
  /** `$this->middleware(...)->only(...)` and `->except(...)` limit the actions it covers. */
  function coversAction(call: Node, action: string): boolean {
    let current = call;
    for (let parent = current.parent(); parent?.kind() === 'member_call_expression'; parent = current.parent()) {
      const limit = field(parent, 'name')!.text();
      if (limit === 'only' || limit === 'except') {
        const listed = args(parent).flatMap(elements).map(item => literal(item));
        if ((limit === 'only') !== listed.includes(action)) return false;
      }
      current = parent;
    }
    return true;
  }
  function controllerDeclarations(controller: string, action: string): Observed[] {
    const found = controllers.get(controller); if (!found) return [];
    const result = all(found.node, 'member_call_expression').filter(call => field(call, 'name')!.text() === 'middleware' && field(call, 'object')!.text() === '$this' && coversAction(call, action)).map(call => observed(found.file, call, 'middleware', 'router'));
    const method = all(found.node, 'method_declaration').find(item => field(item, 'name')!.text() === action);
    if (method) {
      const calls = [...all(method, 'member_call_expression'), ...all(method, 'scoped_call_expression'), ...all(method, 'function_call_expression')];
      result.push(...calls.filter(call => looksLikeCheck((field(call, 'name') ?? field(call, 'function'))!.text()) || /^Gate$/.test(field(call, 'scope')?.text() ?? '')).slice(0, 20).map(call => observed(found.file, call, 'handler check', 'handler')));
      for (const parameter of kids(field(method, 'parameters')!)) { const type = field(parameter, 'type')?.text(); if (type && type !== 'Request' && /Request$/.test(type)) result.push(observed(found.file, parameter, 'route option', 'handler')); }
    }
    return result;
  }
  for (const { file, root } of sources) {
    if (!/(?:^|\/)routes\/[^/]+\.php$/.test(file)) continue;
    const basePrefix = /(?:^|\/)routes\/api[^/]*\.php$/.test(file) ? '/api' : '';
    interface Link { name: string; args: Node[]; node: Node }
    const walk = (node: Node, prefix: string | null, inherited: Observed[], controller: string) => {
      if (node.kind() === 'member_call_expression' || node.kind() === 'scoped_call_expression') {
        const links: Link[] = []; let current = node;
        while (current.kind() === 'member_call_expression') { links.unshift({ name: field(current, 'name')!.text(), args: args(current), node: current }); current = field(current, 'object')!; }
        if (current.kind() === 'scoped_call_expression' && field(current, 'scope')!.text().endsWith('Route')) {
          links.unshift({ name: field(current, 'name')!.text(), args: args(current), node: current });
          let path = prefix; let owner = controller; const own: Observed[] = [];
          const middleware = (values: Node[], source: Node) => { for (const value of values.flatMap(elements)) own.push({ expression: short(literal(value) ?? value.text()), kind: 'middleware', scope: 'router', source: { file, line: line(source) } }); };
          const add = (part: string | null) => { path = path === null || part === null ? null : joinPath(path, part); };
          let group: Node | undefined;
          let registration: Link | undefined;
          for (const link of links) {
            if (link.name === 'middleware') middleware(link.args, link.args[0] ?? link.node);
            else if (link.name === 'prefix') add(literal(link.args[0]));
            else if (link.name === 'controller') owner = link.args[0]!.text().replace(/::class$/, '').split('\\').at(-1)!;
            else if (link.name === 'can') own.push({ expression: short(`can:${link.args.map(item => literal(item) ?? item.text()).join(',')}`), kind: 'middleware', scope: 'handler', source: { file, line: line(link.args[0] ?? link.node) } });
            else if (link.name === 'group') {
              group = link.args.at(-1);
              if (link.args.length > 1) for (const item of kids(link.args[0]!)) {
                const [key, value] = kids(item); if (!key || !value) continue;
                if (literal(key) === 'middleware') middleware([value], value); else if (literal(key) === 'prefix') add(literal(value));
              }
            } else if (/^(?:get|post|put|patch|delete|options|any|match|resource|apiResource)$/.test(link.name)) registration = link;
          }
          const declarations = [...inherited, ...own];
          if (group) { const body = field(group, 'body'); if (body) for (const statement of kids(body)) walk(kids(statement)[0] ?? statement, path, declarations, owner); else warnings.push(`${file}:${line(group)}: route group file requires review.`); return; }
          if (!registration) return;
          const [first, second, third] = registration.args;
          const matched = registration.name === 'match';
          const value = literal(matched ? second : first); const action = matched ? third : second;
          if (value === null) warnings.push(`${file}:${line(registration.node)}: dynamic route path requires review.`);
          let target = owner; let method = '';
          if (action?.kind() === 'array_creation_expression') { const [type, name] = elements(action); target = type!.text().replace(/::class$/, '').split('\\').at(-1)!; method = literal(name) ?? ''; }
          else if (action?.kind() === 'class_constant_access_expression') { target = action.text().replace(/::class$/, '').split('\\').at(-1)!; method = '__invoke'; }
          else if (action && literal(action) !== null) { const text = literal(action)!; if (text.includes('@')) [target, method] = text.split('@') as [string, string]; else method = text; }
          const at = line(registration.node.kind() === 'scoped_call_expression' ? registration.node : field(registration.node, 'name')!);
          const full = value === null || path === null ? null : joinPath(basePrefix ? joinPath(basePrefix, path) : path, value).replace(/\{(\w+)\??\}/g, '{$1}');
          if (/resource$/i.test(registration.name)) {
            const resource = (literal(action) ?? action?.text() ?? '').replace(/::class$/, '').split('\\').at(-1)!;
            const limits = links.filter(link => link.name === 'only' || link.name === 'except').map(link => ({ only: link.name === 'only', listed: link.args.flatMap(elements).map(item => literal(item)) }));
            if (third?.kind() === 'array_creation_expression') for (const item of kids(third)) {
              const [key, value] = kids(item); const name = literal(key);
              if (value && (name === 'only' || name === 'except')) limits.push({ only: name === 'only', listed: elements(value).map(entry => literal(entry)) });
            }
            for (const [name, verb, suffix] of resourceActions) {
              if (registration.name === 'apiResource' && (name === 'create' || name === 'edit')) continue;
              if (limits.some(limit => limit.only !== limit.listed.includes(name))) continue;
              routes.push({ method: verb, path: full === null ? null : `${full}${suffix.replace(':id', `{${value!.split('/').at(-1)!.replace(/s$/, '')}}`)}`, handler: `${resource}@${name}`, file, line: at, declarations: [...declarations, ...controllerDeclarations(resource, name)] });
            }
            return;
          }
          const methods = matched ? elements(first).map(item => literal(item)?.toUpperCase() ?? 'UNRESOLVED') : [registration.name === 'any' ? 'ANY' : registration.name.toUpperCase()];
          const closure = !method && action ? all(action, 'function_call_expression').filter(call => looksLikeCheck(field(call, 'function')!.text())).map(call => observed(file, call, 'handler check', 'handler')) : [];
          for (const verb of methods) routes.push({ method: verb, path: full, handler: method ? `${target}@${method}` : 'closure', file, line: at, declarations: [...declarations, ...closure, ...(method ? controllerDeclarations(target, method) : [])] });
        }
      }
    };
    for (const statement of kids(root).filter(item => item.kind() === 'expression_statement')) walk(kids(statement)[0]!, '', [], '');
  }
  return { routes, warnings };
}

export function analyzeRailsSources(files: ProjectFile[]): RouteResult {
  const routes: RawRoute[] = []; const warnings: string[] = [];
  const sources = files.filter(file => file.file.endsWith('.rb')).map(file => ({ file: file.file, root: parseSource('ruby', file.content) }));
  const classes = new Map<string, { file: string; node: Node }>();
  for (const { file, root } of sources) {
    const controller = file.match(/(?:^|\/)app\/controllers\/(.+)_controller\.rb$/)?.[1];
    const node = controller ? all(root, 'class')[0] : undefined;
    if (controller && node) classes.set(controller, { file, node });
  }
  const argsOf = (call: Node) => { const list = field(call, 'arguments'); return list ? kids(list) : []; };
  const text = (node: Node | undefined) => !node ? null : node.kind() === 'simple_symbol' ? node.text().slice(1) : literal(node);
  const options = (call: Node) => new Map(argsOf(call).filter(item => item.kind() === 'pair').map(item => [field(item, 'key')!.text().replace(/^:|:$/g, ''), field(item, 'value')!]));
  const list = (node: Node | undefined): string[] => !node ? [] : node.kind() === 'array' ? kids(node).map(item => text(item) ?? item.text().replace(/^:/, '')) : node.kind() === 'symbol_array' || node.kind() === 'string_array' ? node.text().slice(3, -1).split(/\s+/) : [text(node) ?? node.text()];

  function filters(controller: string, action: string, seen = new Set<string>()): Observed[] {
    const found = classes.get(controller); if (!found || seen.has(controller)) return [];
    seen.add(controller);
    const parent = field(found.node, 'superclass')?.text().replace(/^<\s*/, '').replace(/Controller$/, '').replace(/::/g, '/').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
    const result = parent ? filters(parent, action, seen) : [];
    const body = field(found.node, 'body') ?? found.node;
    for (const call of kids(body).filter(item => item.kind() === 'call')) {
      const name = field(call, 'method')!.text();
      if (!/^(?:before_action|prepend_before_action|skip_before_action|load_and_authorize_resource|authorize_resource)$/.test(name)) continue;
      const only = options(call).get('only'); const except = options(call).get('except');
      if ((only && !list(only).includes(action)) || (except && list(except).includes(action))) continue;
      result.push(observed(found.file, call, 'middleware', 'router'));
    }
    const method = all(found.node, 'method').find(item => field(item, 'name')!.text() === action);
    if (method) result.push(...all(method, 'call').filter(call => looksLikeCheck(field(call, 'method')!.text())).slice(0, 20).map(call => observed(found.file, call, 'handler check', 'handler')));
    return result;
  }

  for (const { file, root } of sources) {
    if (!/(?:^|\/)config\/routes(?:\.rb|\/[^/]+\.rb)$/.test(file)) continue;
    interface Scope { path: string; module: string; controller: string; declarations: Observed[]; resource?: { member: string; collection: string } | undefined }
    const add = (method: string, path: string, target: string, scope: Scope, call: Node) => {
      const [controller, action] = target.split('#');
      const full = scope.module && controller && !controller.includes('/') ? `${scope.module}/${controller}` : controller ?? '';
      routes.push({ method, path: joinPath('', path), handler: `${full}#${action}`, file, line: line(call), declarations: [...scope.declarations, ...filters(full, action ?? '')] });
    };
    const walk = (node: Node, scope: Scope) => {
      if (node.kind() !== 'call') { for (const child of kids(node)) walk(child, scope); return; }
      const name = field(node, 'method')!.text(); const args = argsOf(node); const opts = options(node);
      const block = field(node, 'block'); const first = text(args[0]);
      const inside = (next: Scope) => { if (block) for (const child of kids(field(block, 'body') ?? block)) walk(child, next); };
      if (name === 'draw') { inside(scope); return; }
      if (name === 'namespace' && first) inside({ ...scope, path: joinPath(scope.path, first), module: scope.module ? `${scope.module}/${first}` : first, controller: '', resource: undefined });
      else if (name === 'scope') {
        const module = text(opts.get('module'));
        inside({ ...scope, path: joinPath(scope.path, first ?? text(opts.get('path')) ?? ''), module: module ? (scope.module ? `${scope.module}/${module}` : module) : scope.module });
      } else if (name === 'controller' && first) inside({ ...scope, controller: first });
      else if (name === 'authenticate' || name === 'authenticated' || name === 'constraints') inside({ ...scope, declarations: [...scope.declarations, { expression: short(`${name} ${args.map(item => item.text()).join(', ')}`), kind: 'route option', scope: 'router', source: { file, line: line(node) } }] });
      else if (name === 'resources' || name === 'resource') {
        for (const argument of args.filter(item => item.kind() !== 'pair')) {
          const resource = text(argument); if (!resource) continue;
          const plural = name === 'resources';
          const controller = text(opts.get('controller')) ?? (plural ? resource : `${resource}s`);
          const base = joinPath(scope.resource?.member ?? scope.path, text(opts.get('path')) ?? resource);
          const only = opts.has('only') ? list(opts.get('only')) : undefined; const except = list(opts.get('except'));
          const actions: Array<[string, string, string]> = plural
            ? [['index', 'GET', ''], ['create', 'POST', ''], ['new', 'GET', '/new'], ['show', 'GET', '/:id'], ['edit', 'GET', '/:id/edit'], ['update', 'PATCH', '/:id'], ['destroy', 'DELETE', '/:id']]
            : [['create', 'POST', ''], ['new', 'GET', '/new'], ['show', 'GET', ''], ['edit', 'GET', '/edit'], ['update', 'PATCH', ''], ['destroy', 'DELETE', '']];
          for (const [action, verb, suffix] of actions) if ((!only || only.includes(action)) && !except.includes(action)) add(verb, base + suffix, `${controller}#${action}`, scope, node);
          inside({ ...scope, controller, resource: { collection: base, member: plural ? `${base}/:${resource.replace(/ies$/, 'y').replace(/s$/, '')}_id` : base } });
        }
      } else if ((name === 'member' || name === 'collection') && scope.resource) inside({ ...scope, path: name === 'member' ? `${scope.resource.collection}/:id` : scope.resource.collection, resource: undefined, declarations: scope.declarations });
      else if (name === 'root') { const target = text(opts.get('to')) ?? first; if (target) add('GET', scope.path || '/', target, scope, node); }
      else if (/^(?:get|post|put|patch|delete|match)$/.test(name)) {
        const rocket = args.find(item => item.kind() === 'pair' && literal(field(item, 'key')) !== null);
        const route = first ?? (rocket ? literal(field(rocket, 'key')) : null);
        if (route === null || route === undefined) { warnings.push(`${file}:${line(node)}: dynamic route path requires review.`); return; }
        const explicit = text(opts.get('to')) ?? (rocket ? literal(field(rocket, 'value')) : null);
        const controller = text(opts.get('controller')) ?? scope.controller;
        const target = explicit ?? (controller ? `${controller}#${text(opts.get('action')) ?? route.replace(/^\//, '')}` : route.replace(/^\//, '').replace(/\/([^/]+)$/, '#$1'));
        const methods = name === 'match' ? list(opts.get('via')).map(item => item.toUpperCase()) : [name.toUpperCase()];
        const on = text(opts.get('on'));
        const base = scope.resource ? (on === 'collection' ? scope.resource.collection : on === 'member' ? `${scope.resource.collection}/:id` : scope.resource.member) : scope.path;
        for (const method of methods.length ? methods : ['ANY']) add(method, joinPath(base, route), target, scope, node);
      } else if (name === 'mount' || name === 'devise_for') warnings.push(`${file}:${line(node)}: ${name} routes require review.`);
      else inside(scope);
    };
    for (const call of kids(root)) walk(call, { path: '', module: '', controller: '', declarations: [] });
  }
  return { routes, warnings };
}

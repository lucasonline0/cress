import { unrelatedToAccess } from './noise.js';
import path from 'node:path';
import { all, field, kid, kids, line, literal, looksLikeCheck, parseSource, short, type Node } from './ast.js';
import type { ProjectFile } from './detection.js';
import { RouterGraph, type DeclarationKind, type Observed, type RouteResult, type Router } from './graph.js';

export type NodeFramework = 'hono' | 'express' | 'fastify' | 'koa' | 'elysia';
const modules: Record<NodeFramework, RegExp> = { hono: /^(?:hono(?:\/.*)?|@hono\/.*)$/, express: /^express$/, fastify: /^fastify$/, koa: /^(?:koa|@koa\/router|koa-router)$/, elysia: /^elysia$/ };
const constructors: Record<NodeFramework, { app: RegExp; router: RegExp }> = {
  hono: { app: /^new (?:Hono|OpenAPIHono)$/, router: /^$/ },
  express: { app: /^express$/, router: /^(?:express\.)?Router$/ },
  fastify: { app: /^(?:fastify|Fastify)$/, router: /^$/ },
  koa: { app: /^new Koa$/, router: /^new (?:Router|KoaRouter)$|^(?:Router|KoaRouter)$/ },
  elysia: { app: /^new Elysia$/, router: /^$/ },
};
const verbs: Record<string, string> = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', del: 'DELETE', options: 'OPTIONS', head: 'HEAD', all: 'ANY' };

interface Call { name: string; args: Node[]; node: Node; line: number }
interface Chain { base: Node; calls: Call[] }
interface Module {
  file: string; root: Node;
  imports: Map<string, { target: string; name: string }>;
  exports: Map<string, string>;
  functions: Map<string, Node>;
  routers: Map<string, string>;
}
function unwrap(node: Node): Node {
  let current = node;
  while (['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression', 'await_expression'].includes(String(current.kind()))) current = kids(current)[0] ?? current;
  return current;
}
function argumentsOf(node: Node): Node[] { const list = field(node, 'arguments'); return list ? kids(list) : []; }
/** `a.b(1).c(2)` becomes base `a` with calls b and c in source order. */
function chainOf(expression: Node): Chain {
  const calls: Call[] = [];
  let current = unwrap(expression);
  while (current.kind() === 'call_expression') {
    const callee = field(current, 'function');
    if (callee?.kind() !== 'member_expression') break;
    const property = field(callee, 'property')!;
    calls.unshift({ name: property.text(), args: argumentsOf(current), node: current, line: line(property) });
    current = unwrap(field(callee, 'object')!);
  }
  return { base: current, calls };
}
function constructorName(node: Node): string | undefined {
  if (node.kind() === 'new_expression') return `new ${field(node, 'constructor')?.text()}`;
  if (node.kind() === 'call_expression') return field(node, 'function')?.text();
  return undefined;
}
function property(object: Node | undefined, name: string): Node | undefined {
  if (!object || object.kind() !== 'object') return undefined;
  for (const pair of kids(object)) {
    if (pair.kind() === 'pair' && field(pair, 'key')?.text().replace(/['"]/g, '') === name) return field(pair, 'value');
    if (pair.kind() === 'shorthand_property_identifier' && pair.text() === name) return pair;
  }
  return undefined;
}
function isFunction(node: Node): boolean { return ['arrow_function', 'function_expression', 'function', 'function_declaration', 'generator_function'].includes(String(node.kind())); }

function resolveImport(from: string, specifier: string, files: Set<string>): string | undefined {
  const alias = specifier.match(/^[@~]\/(.+)$/)?.[1];
  if (!alias && !specifier.startsWith('.')) return undefined;
  // `@/` and `~/` conventionally point at the application's source directory.
  const targets = alias ? [`src/${alias}`, alias] : [path.posix.join(path.posix.dirname(from), specifier)];
  return targets.map(target => resolveFile(target, files)).find(Boolean);
}
function resolveFile(target: string, files: Set<string>): string | undefined {
  const bare = target.replace(/\.(?:js|jsx|mjs|cjs)$/, '');
  return [target, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].map(ext => bare + ext), ...['/index.ts', '/index.js'].map(ext => bare + ext)].find(candidate => files.has(candidate));
}
function readModule(file: string, root: Node, files: Set<string>): Module {
  const module: Module = { file, root, imports: new Map(), exports: new Map(), functions: new Map(), routers: new Map() };
  for (const statement of all(root, 'import_statement')) {
    const specifier = literal(field(statement, 'source')); const target = specifier ? resolveImport(file, specifier, files) : undefined;
    const clause = kid(statement, 'import_clause');
    if (!target || !clause) continue;
    for (const part of kids(clause)) {
      if (part.kind() === 'identifier') module.imports.set(part.text(), { target, name: 'default' });
      if (part.kind() === 'named_imports') for (const spec of kids(part)) module.imports.set((field(spec, 'alias') ?? field(spec, 'name'))!.text(), { target, name: field(spec, 'name')!.text() });
      if (part.kind() === 'namespace_import') module.imports.set(kids(part)[0]!.text(), { target, name: '*' });
    }
  }
  for (const declarator of all(root, 'variable_declarator')) {
    const name = field(declarator, 'name'); const value = field(declarator, 'value');
    if (!name || !value) continue;
    const call = unwrap(value);
    if (call.kind() === 'call_expression' && field(call, 'function')?.text() === 'require') {
      const specifier = literal(argumentsOf(call)[0]); const target = specifier ? resolveImport(file, specifier, files) : undefined;
      if (target && name.kind() === 'identifier') module.imports.set(name.text(), { target, name: 'default' });
      if (target && name.kind() === 'object_pattern') for (const part of kids(name)) module.imports.set(part.text(), { target, name: part.text() });
      continue;
    }
    if (isFunction(call)) module.functions.set(name.text(), call);
  }
  for (const fn of all(root, 'function_declaration')) { const name = field(fn, 'name')?.text(); if (name) module.functions.set(name, fn); }
  for (const statement of all(root, 'export_statement')) {
    const declaration = field(statement, 'declaration'); const value = field(statement, 'value');
    const isDefault = statement.children().some(child => child.text() === 'default');
    if (declaration) {
      const names = declaration.kind() === 'lexical_declaration' ? all(declaration, 'variable_declarator').map(d => field(d, 'name')?.text()) : [field(declaration, 'name')?.text()];
      for (const name of names) if (name) module.exports.set(isDefault ? 'default' : name, name);
    }
    if (value?.kind() === 'identifier') module.exports.set('default', value.text());
    const clause = kid(statement, 'export_clause');
    if (clause) for (const spec of kids(clause)) { const name = field(spec, 'name')!.text(); module.exports.set((field(spec, 'alias') ?? field(spec, 'name'))!.text(), name); }
  }
  for (const assignment of all(root, 'assignment_expression')) {
    const left = field(assignment, 'left')?.text(); const right = field(assignment, 'right');
    if (right?.kind() !== 'identifier') continue;
    if (left === 'module.exports') module.exports.set('default', right.text());
    else if (left?.startsWith('module.exports.') || left?.startsWith('exports.')) module.exports.set(left.split('.').at(-1)!, right.text());
  }
  return module;
}

/** Read Express-style registrations, including cross-file mounts. Nothing is imported or executed. */
export function analyzeNodeSources(framework: NodeFramework, files: ProjectFile[]): RouteResult {
  const graph = new RouterGraph();
  const names = new Set(files.map(file => file.file));
  const parsed = new Map<string, Module>();
  let usesFramework = false;
  for (const { file, content } of files) {
    if (!/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file) || /(?:\.(?:test|spec)\.|(?:^|\/)(?:test|tests|__tests__)\/)/.test(file)) continue;
    const root = parseSource(file.endsWith('x') ? 'Tsx' : /js$/.test(file) ? 'JavaScript' : 'TypeScript', content);
    if (root.find({ rule: { kind: 'ERROR' } })) graph.warnings.push(`${file}: malformed source; route coverage may be incomplete.`);
    parsed.set(file, readModule(file, root, names));
    if ([...content.matchAll(/(?:from\s+|require\(\s*|import\s+)['"]([^'"]+)['"]/g)].some(match => modules[framework].test(match[1]!))) usesFramework = true;
  }
  if (!usesFramework) return { routes: [], warnings: graph.warnings };
  const kinds = constructors[framework];
  interface Factory { app: boolean; uses: Array<{ module: Module; node: Node }> }
  const factoryBodies = new Set<string>();
  /** A project function that returns a new router, such as `createApp()`. */
  function factoryOf(module: Module, name: string, seen = new Set<string>()): Factory | undefined {
    const imported = module.imports.get(name);
    const owner = imported ? parsed.get(imported.target) : module;
    if (!owner) return undefined;
    const local = imported ? owner.exports.get(imported.name) ?? imported.name : name;
    const fn = owner.functions.get(local);
    const id = `${owner.file}:${local}`;
    if (!fn || seen.has(id)) return undefined;
    seen.add(id);
    const body = field(fn, 'body'); if (!body) return undefined;
    const build = (expression: Node): Factory | undefined => {
      const { base } = chainOf(expression);
      const made = constructorName(base);
      if (!made) return undefined;
      if (kinds.app.test(made) || (kinds.router.source !== '^$' && kinds.router.test(made))) return { app: kinds.app.test(made), uses: [] };
      return base.kind() === 'call_expression' ? factoryOf(owner, made, seen) : undefined;
    };
    const returns = body.kind() === 'statement_block' ? all(body, 'return_statement').map(item => kids(item)[0]).filter((item): item is Node => !!item) : [body];
    for (const returned of returns) {
      const { base } = chainOf(returned);
      const variable = base.kind() === 'identifier' ? all(body, 'variable_declarator').find(item => field(item, 'name')?.text() === base.text()) : undefined;
      const value = variable ? field(variable, 'value') : returned;
      const made = value && build(value);
      if (!made) continue;
      const chains = [returned, ...(value && value !== returned ? [value] : []), ...(variable ? all(body, 'expression_statement').map(item => kids(item)[0]!).filter(item => chainOf(item).base.text() === base.text()) : [])];
      const uses = chains.flatMap(item => chainOf(item).calls).filter(call => call.name === 'use').flatMap(call => call.args).filter(arg => !literal(arg)).map(node => ({ module: owner, node }));
      factoryBodies.add(`${owner.file}:${fn.range().start.index}`);
      return { app: made.app, uses: [...made.uses, ...uses] };
    }
    return undefined;
  }
  /** Routers built by a factory, with the middleware the factory registers. */
  const factoryRouters = new Map<string, Factory>();
  const factoryCall = (module: Module, base: Node) => base.kind() === 'call_expression' && field(base, 'function')?.kind() === 'identifier' ? factoryOf(module, field(base, 'function')!.text()) : undefined;
  /** Routers declared as variables, plus functions that receive a router (plugins and register helpers). */
  const functionRouters = new Map<string, string>();
  const key = (module: Module, node: Node) => `${module.file}:${node.range().start.index}`;
  for (const module of parsed.values()) {
    for (const declarator of all(module.root, 'variable_declarator')) {
      const name = field(declarator, 'name'); const value = field(declarator, 'value');
      if (name?.kind() !== 'identifier' || !value) continue;
      const { base } = chainOf(value);
      const constructor = constructorName(base); if (!constructor) continue;
      let app = kinds.app.test(constructor);
      const factory = app || kinds.router.test(constructor) ? undefined : factoryCall(module, base);
      if (!app && !factory && !kinds.router.test(constructor)) continue;
      if (factory) app = factory.app;
      // Variables inside a factory describe the factory itself, not another application.
      if (declarator.ancestors().some(ancestor => factoryBodies.has(`${module.file}:${ancestor.range().start.index}`))) continue;
      const id = `${module.file}#${name.text()}`;
      const options = argumentsOf(base)[0];
      graph.router(id, module.file, line(declarator), app && framework !== 'elysia', literal(property(options, 'prefix')) ?? '');
      module.routers.set(name.text(), id);
      if (factory) factoryRouters.set(id, factory);
    }
    for (const statement of all(module.root, 'export_statement')) {
      const value = field(statement, 'value'); if (!value || value.kind() === 'identifier') continue;
      const constructor = constructorName(chainOf(value).base);
      if (constructor && (kinds.app.test(constructor) || kinds.router.test(constructor))) {
        const id = `${module.file}#default`; graph.router(id, module.file, line(statement), kinds.app.test(constructor));
        module.routers.set('default', id); module.exports.set('default', 'default');
      }
    }
    const candidates: Array<[string, Node]> = [...module.functions];
    for (const statement of all(module.root, 'export_statement')) { const value = field(statement, 'value'); if (value && isFunction(value)) candidates.push(['default', value]); }
    for (const assignment of all(module.root, 'assignment_expression')) { const right = field(assignment, 'right'); if (field(assignment, 'left')?.text() === 'module.exports' && right && isFunction(right)) candidates.push(['default', right]); }
    for (const [name, fn] of candidates) {
      const parameters = field(fn, 'parameters'); const first = parameters ? kids(parameters)[0] : field(fn, 'parameter');
      const param = first && (field(first, 'pattern') ?? first).text();
      if (!param || !/^(?:app|router|server|fastify|instance|api|r)$/.test(param)) continue;
      const body = field(fn, 'body'); if (!body) continue;
      if (!all(body, 'member_expression').some(m => field(m, 'object')?.text() === param && /^(?:get|post|put|patch|delete|route|register|use|addHook)$/.test(field(m, 'property')!.text()))) continue;
      const id = `${module.file}#fn:${name}`;
      graph.router(id, module.file, line(fn), false);
      functionRouters.set(`${key(module, fn)}:${param}`, id);
      if (name === 'default') module.exports.set('default', 'fn:default');
    }
  }

  function localRouter(module: Module, name: string, at: Node): string | undefined {
    for (const ancestor of at.ancestors()) { const id = functionRouters.get(`${key(module, ancestor)}:${name}`); if (id) return id; }
    return module.routers.get(name);
  }
  function exported(module: Module, name: string, seen = new Set<string>()): string | undefined {
    const local = module.exports.get(name) ?? name;
    if (local === 'fn:default') return graph.routers.has(`${module.file}#fn:default`) ? `${module.file}#fn:default` : undefined;
    if (module.routers.has(local)) return module.routers.get(local);
    if (graph.routers.has(`${module.file}#fn:${local}`)) return `${module.file}#fn:${local}`;
    const imported = module.imports.get(local);
    if (!imported || seen.has(`${module.file}:${local}`)) return undefined;
    const target = parsed.get(imported.target);
    return target && exported(target, imported.name, new Set([...seen, `${module.file}:${local}`]));
  }
  function routerRef(module: Module, node: Node, at: Node): string | undefined {
    const value = unwrap(node);
    if (value.kind() === 'identifier') {
      const local = localRouter(module, value.text(), at) ?? (graph.routers.has(`${module.file}#fn:${value.text()}`) ? `${module.file}#fn:${value.text()}` : undefined);
      if (local) return local;
      const imported = module.imports.get(value.text()); const target = imported && parsed.get(imported.target);
      return target ? exported(target, imported.name) : undefined;
    }
    if (value.kind() === 'member_expression') {
      const object = field(value, 'object')!.text(); const member = field(value, 'property')!.text();
      const imported = module.imports.get(object); const target = imported && parsed.get(imported.target);
      return target ? exported(target, member) : undefined;
    }
    if (value.kind() === 'call_expression') {
      const callee = field(value, 'function')!;
      if (callee.kind() === 'member_expression' && /^(?:routes|allowedMethods|middleware)$/.test(field(callee, 'property')!.text())) return routerRef(module, field(callee, 'object')!, at);
      if (callee.text() === 'require') { const specifier = literal(argumentsOf(value)[0]); const target = specifier && resolveImport(module.file, specifier, names); const found = target ? parsed.get(target) : undefined; return found && exported(found, 'default'); }
    }
    return undefined;
  }
  const observed = (module: Module, node: Node, kind: Observed['kind'], scope: Observed['scope']): Observed => ({ expression: short(node.text()), kind, scope, source: { file: module.file, line: line(node) } });
  function flatten(node: Node): Node[] { const value = unwrap(node); return value.kind() === 'array' ? kids(value).flatMap(flatten) : [value]; }
  function bodyChecks(module: Module, handler: Node): Observed[] {
    let owner = module; let fn: Node | undefined = isFunction(handler) ? handler : undefined;
    if (!fn && handler.kind() === 'identifier') {
      fn = module.functions.get(handler.text());
      const imported = module.imports.get(handler.text());
      if (!fn && imported) { const target = parsed.get(imported.target); if (target) { owner = target; fn = target.functions.get(target.exports.get(imported.name) ?? imported.name); } }
    }
    if (!fn) {
      // Wrapped handlers such as asyncHandler(async (c) => …).
      if (handler.kind() === 'call_expression') return argumentsOf(handler).flatMap(arg => bodyChecks(module, unwrap(arg)));
      return [];
    }
    const checksIn = (source: Module, body: Node) => all(body, 'call_expression').filter(call => looksLikeCheck(field(call, 'function')?.text() ?? '')).map(call => observed(source, call, 'handler check', 'handler'));
    const found = checksIn(owner, fn);
    // Follow one level into project functions the handler calls, such as a service layer.
    for (const call of all(fn, 'call_expression')) {
      const target = projectFunction(owner, field(call, 'function'));
      if (target && target.fn !== fn) found.push(...checksIn(target.module, target.fn));
    }
    return [...new Map(found.map(item => [`${item.source.file}:${item.source.line}:${item.expression}`, item])).values()].slice(0, 20);
  }
  function projectFunction(module: Module, callee: Node | undefined): { module: Module; fn: Node } | undefined {
    if (!callee) return undefined;
    const object = callee.kind() === 'member_expression' ? field(callee, 'object')!.text() : undefined;
    const name = object ? field(callee, 'property')!.text() : callee.text();
    const imported = module.imports.get(object ?? name);
    if (object ? imported?.name !== '*' : !imported) return undefined;
    const target = parsed.get(imported!.target);
    const member = object ? name : imported!.name;
    const fn = target?.functions.get(target.exports.get(member) ?? member);
    return target && fn ? { module: target, fn } : undefined;
  }
  function handlerName(node: Node): string {
    return ['identifier', 'member_expression'].includes(String(node.kind())) ? node.text() : isFunction(node) ? 'inline handler' : short(node.text()).slice(0, 60);
  }

  for (const [id, factory] of factoryRouters) for (const use of factory.uses) {
    graph.routers.get(id)!.events.push({ type: 'use', pattern: '', declarations: [observed(use.module, use.node, 'middleware', 'global')] });
  }
  /** The `createRoute({ method, path, middleware })` object behind an `.openapi()` registration. */
  function openApiRoute(module: Module, node: Node): { module: Module; options: Node } | undefined {
    let owner: Module | undefined = module; let value: Node | undefined = unwrap(node);
    if (value.kind() === 'identifier' || value.kind() === 'member_expression') {
      const object = value.kind() === 'member_expression' ? field(value, 'object')!.text() : undefined;
      const name = object ? field(value, 'property')!.text() : value.text();
      const imported = module.imports.get(object ?? name);
      if (imported) owner = parsed.get(imported.target);
      const member: string = object ? name : imported?.name ?? name;
      const declared: string = owner?.exports.get(member) ?? member;
      const declarator = owner && all(owner.root, 'variable_declarator').find(item => field(item, 'name')?.text() === declared);
      value = declarator && field(declarator, 'value');
    }
    if (!owner || !value) return undefined;
    const call = unwrap(value);
    const options = call.kind() === 'call_expression' ? argumentsOf(call)[0] : call;
    return options?.kind() === 'object' ? { module: owner, options } : undefined;
  }
  function apply(module: Module, router: Router, calls: Call[], at: Node, prefix = '', local: Observed[] = []): void {
    let routePath: string | null | undefined;
    const groupPrefix = prefix;
    const warn = (call: Call, message: string) => graph.warnings.push(`${module.file}:${call.line}: ${message}`);
    const route = (call: Call, method: string, pathArg: string | null, handlers: Node[], extra: Observed[] = []) => {
      const handler = framework === 'elysia' ? handlers[0] : handlers.at(-1);
      if (!handler) return;
      if (pathArg === null) warn(call, 'dynamic route path requires review.');
      const before = framework === 'elysia' ? [] : handlers.slice(0, -1).flatMap(flatten).map(item => observed(module, item, 'middleware', 'handler'));
      router.events.push({ type: 'route', route: { method, path: pathArg === null ? null : joinedPrefix(pathArg), handler: handlerName(handler), file: module.file, line: call.line, declarations: [...local, ...extra, ...before, ...bodyChecks(module, handler)] } });
    };
    const joinedPrefix = (value: string) => groupPrefix ? `${groupPrefix}/${value}` : value;
    for (const call of calls) {
      const [first, second] = call.args;
      const text = literal(first);
      const verb = Object.hasOwn(verbs, call.name) ? verbs[call.name] : undefined;
      if (verb) {
        if (routePath !== undefined) { route(call, verb, routePath, call.args); continue; }
        if (!first || (call.args.length < 2)) continue;
        // koa-router allows a route name before the path.
        const offset = framework === 'koa' && call.args.length > 2 && literal(second)?.startsWith('/') ? 1 : 0;
        const pathValue = literal(call.args[offset]);
        if (framework === 'fastify' && second?.kind() === 'object' && call.args.length === 2) { const handler = property(second, 'handler'); if (handler) route(call, verb, pathValue, [handler], fastifyHooks(module, second)); continue; }
        const rest = call.args.slice(offset + 1);
        const options = framework === 'fastify' && rest[0]?.kind() === 'object' ? rest.shift() : undefined;
        const hooks = options ? fastifyHooks(module, options) : [];
        if (framework === 'elysia' && rest[1]) { const before = property(rest[1], 'beforeHandle'); if (before) hooks.push(...flatten(before).map(item => observed(module, item, 'route option', 'handler'))); }
        route(call, verb, pathValue, rest, hooks);
      } else if (call.name === 'openapi' && framework === 'hono' && first && second) {
        const found = openApiRoute(module, first);
        const method = found && literal(property(found.options, 'method'));
        const value = found && literal(property(found.options, 'path'));
        if (!found || !method) { warn(call, 'OpenAPI route definition requires review.'); continue; }
        const middlewareNode = property(found.options, 'middleware');
        const declared = middlewareNode ? flatten(middlewareNode).map(item => observed(found.module, item, 'route option', 'handler')) : [];
        route(call, method.toUpperCase(), value ?? null, [second], declared);
      } else if (call.name === 'on' && framework === 'hono' && call.args.length >= 3) {
        const methods = flatten(first!).map(item => literal(item)?.toUpperCase());
        for (const method of methods) route(call, method ?? 'UNRESOLVED', literal(second), call.args.slice(2));
      } else if (call.name === 'route' && framework === 'hono' && call.args.length === 2) {
        const child = routerRef(module, second!, at);
        if (child) router.events.push({ type: 'mount', prefix: text === null ? null : joinedPrefix(text), child, declarations: [...local], file: module.file, line: call.line });
        else warn(call, 'mounted router requires review.');
      } else if (call.name === 'route' && framework === 'fastify' && first?.kind() === 'object') {
        const handler = property(first, 'handler'); const method = property(first, 'method');
        for (const item of method ? flatten(method) : []) if (handler) route(call, literal(item)?.toUpperCase() ?? 'UNRESOLVED', literal(property(first, 'url')), [handler], fastifyHooks(module, first));
      } else if (call.name === 'route' && framework === 'express' && call.args.length === 1) {
        routePath = text;
      } else if (call.name === 'basePath' && text !== null) {
        router.prefix = text;
      } else if (call.name === 'prefix' && framework === 'koa' && text !== null) {
        router.prefix = text;
      } else if (call.name === 'addHook' && second) {
        router.events.push({ type: 'use', pattern: groupPrefix, declarations: [observed(module, second, 'middleware', 'router')] });
      } else if (call.name === 'register' && framework === 'fastify' && first) {
        const child = routerRef(module, first, at);
        const prefixValue = property(second, 'prefix');
        if (child) router.events.push({ type: 'mount', prefix: prefixValue ? literal(prefixValue) : groupPrefix, child, declarations: [...local], file: module.file, line: call.line });
        else if (isFunction(unwrap(first))) {
          const fn = unwrap(first); const parameters = field(fn, 'parameters'); const param = parameters && kids(parameters)[0];
          const name = param && (field(param, 'pattern') ?? param).text();
          if (!name) continue;
          const id = `${key(module, fn)}#register`;
          graph.router(id, module.file, line(fn)); functionRouters.set(`${key(module, fn)}:${name}`, id);
          router.events.push({ type: 'mount', prefix: prefixValue ? literal(prefixValue) : groupPrefix, child: id, declarations: [...local], file: module.file, line: call.line });
        } else router.events.push({ type: 'use', pattern: groupPrefix, declarations: [observed(module, first, 'middleware', 'router')] });
      } else if (call.name === 'use' || call.name === 'onBeforeHandle' || call.name === 'derive') {
        const pattern = text !== null && call.args.length > 1 ? text : '';
        // With several arguments the first may be a mount path in any shape: say what the rest depends on.
        const harmless = !first || isFunction(unwrap(first)) || unrelatedToAccess({ kind: 'middleware', expression: first.text() }) || (first.kind() === 'identifier' && module.functions.has(first.text()));
        const target = pattern || call.args.length < 2 || harmless ? undefined : first!.text().replace(/\s+/g, ' ').replace(/(["'`])(?!\/)(?:(?!\1).)*\1/g, '…');
        const constant = target ? constantPath(module, first!) : null;
        const after: DeclarationKind = target ? `middleware after ${target}${constant ? `=${constant}` : ''}` : 'middleware';
        for (const arg of (pattern ? call.args.slice(1) : call.args).flatMap(flatten)) {
          if (/\.allowedMethods\(/.test(arg.text())) continue;
          const child = routerRef(module, arg, at);
          if (child && child !== router.id) router.events.push({ type: 'mount', prefix: joinedPrefix(pattern), child, declarations: [...local], file: module.file, line: call.line });
          else router.events.push({ type: 'use', pattern: pattern ? joinedPrefix(pattern) : groupPrefix, declarations: [observed(module, arg, arg === first ? 'middleware' : after, router.app ? 'global' : 'router')] });
        }
      } else if ((call.name === 'group' || call.name === 'guard') && framework === 'elysia') {
        const callback = call.args.find(isFunction);
        const options = call.args.find(arg => arg.kind() === 'object');
        const before = property(options, 'beforeHandle');
        const parameters = callback && field(callback, 'parameters'); const param = parameters ? kids(parameters)[0] : callback && field(callback, 'parameter');
        const body = callback && field(callback, 'body');
        if (param && body) apply(module, router, chainOf(body).calls, at, call.name === 'group' && text !== null ? joinedPrefix(text) : groupPrefix, [...local, ...(before ? flatten(before).map(item => observed(module, item, 'route option', 'router')) : [])]);
      }
    }
  }
  /** The path a name stands for, here or in the module it comes from, when it is written as a string. */
  function constantPath(module: Module, node: Node): string | null {
    const assigned = (owner: Module, name: string): string | null => {
      const values = [
        ...all(owner.root, 'variable_declarator').filter(item => field(item, 'name')?.text() === name).map(item => field(item, 'value')),
        ...all(owner.root, 'assignment_expression').filter(item => field(item, 'left')?.text().endsWith(`.${name}`)).map(item => field(item, 'right')),
        ...all(owner.root, 'pair').filter(item => field(item, 'key')?.text() === name).map(item => field(item, 'value')),
      ];
      const found = values.map(value => value ? literal(value) : null).filter((value): value is string => !!value?.startsWith('/'));
      return found.length ? found.join(',') : null;
    };
    const imported = (local: string, member?: string) => {
      const source = module.imports.get(local); const owner = source && parsed.get(source.target);
      return owner ? assigned(owner, member ?? (source!.name === 'default' ? local : source!.name)) : null;
    };
    if (node.kind() === 'member_expression') return imported(field(node, 'object')!.text(), field(node, 'property')!.text()) ?? assigned(module, field(node, 'property')!.text());
    if (node.kind() !== 'identifier') return null;
    const name = node.text();
    const declared = all(module.root, 'variable_declarator').find(item => field(item, 'name')?.text() === name);
    const value = declared && field(declared, 'value');
    return imported(name) ?? assigned(module, name) ?? (value?.kind() === 'member_expression' ? constantPath(module, value) : null);
  }
  function fastifyHooks(module: Module, options: Node): Observed[] {
    return ['onRequest', 'preValidation', 'preHandler'].flatMap(name => { const value = property(options, name); return value ? flatten(value).map(item => observed(module, item, 'route option', 'handler')) : []; });
  }

  /** `[users, tasks].forEach(route => app.route('/', route))`. */
  function mountEach(module: Module, list: Node, call: Call): void {
    const declarator = all(module.root, 'variable_declarator').find(item => field(item, 'name')?.text() === list.text());
    const items = declarator && field(declarator, 'value') ? unwrap(field(declarator, 'value')!) : undefined;
    const callback = call.args[0];
    if (items?.kind() !== 'array' || !callback || !isFunction(callback)) return;
    const parameters = field(callback, 'parameters'); const first = parameters ? kids(parameters)[0] : field(callback, 'parameter');
    const param = first && (field(first, 'pattern') ?? first).text();
    for (const inner of all(callback, 'call_expression')) {
      const { base, calls } = chainOf(inner);
      const target = base.kind() === 'identifier' ? routerRef(module, base, inner) : undefined;
      for (const mount of calls) {
        if (!target || !/^(?:route|use)$/.test(mount.name) || mount.args.at(-1)?.text() !== param) continue;
        const prefix = mount.args.length > 1 ? literal(mount.args[0]) : '';
        for (const item of kids(items)) {
          const child = routerRef(module, item, inner);
          if (child) graph.routers.get(target)!.events.push({ type: 'mount', prefix, child, declarations: [], file: module.file, line: mount.line });
          else graph.warnings.push(`${module.file}:${mount.line}: mounted router requires review.`);
        }
      }
    }
  }

  for (const module of parsed.values()) {
    const statements = [...all(module.root, 'expression_statement'), ...all(module.root, 'variable_declarator'), ...all(module.root, 'export_statement'), ...all(module.root, 'return_statement')]
      .sort((a, b) => a.range().start.index - b.range().start.index);
    for (const statement of statements) {
      const expression = statement.kind() === 'variable_declarator' || statement.kind() === 'export_statement' ? field(statement, 'value') : kids(statement)[0];
      if (!expression) continue;
      const { base, calls } = chainOf(expression);
      let id: string | undefined;
      if (statement.kind() === 'variable_declarator' && constructorName(base)) id = module.routers.get(field(statement, 'name')!.text());
      else if (statement.kind() === 'export_statement' && constructorName(base)) id = module.routers.get('default');
      else if (base.kind() === 'identifier') id = routerRef(module, base, statement);
      if (!id && base.kind() === 'identifier' && calls[0]?.name === 'forEach') { mountEach(module, base, calls[0]); continue; }
      if (!id && base.kind() === 'call_expression' && statement.kind() === 'return_statement') continue;
      if (id) apply(module, graph.routers.get(id)!, calls, statement);
      else {
        // Register helpers called with a router: registerUsers(app).
        const call = unwrap(expression);
        if (call.kind() !== 'call_expression') continue;
        const callee = field(call, 'function')!; const args = argumentsOf(call);
        if (callee.kind() !== 'identifier' || !args[0]) continue;
        const target = routerRef(module, callee, statement); const source = routerRef(module, args[0], statement);
        if (target?.includes('#fn:') && source) graph.routers.get(source)!.events.push({ type: 'mount', prefix: '', child: target, declarations: [], file: module.file, line: line(call) });
      }
    }
  }
  return graph.resolve();
}

import { all, field, kids, line, literal, looksLikeCheck, parseSource, short, type Node } from './ast.js';
import type { ProjectFile } from './detection.js';
import { RouterGraph, type Observed, type RawRoute, type RouteResult } from './graph.js';

const verbs = /^(get|post|put|patch|delete|head|options|any)$/;
interface Call { name: string; args: Node[]; node: Node; line: number }
function argumentsOf(node: Node): Node[] { const list = field(node, 'arguments'); return list ? kids(list) : []; }
function chainOf(node: Node): { base: Node; calls: Call[] } {
  const calls: Call[] = []; let current = node;
  while (current.kind() === 'call_expression') {
    const callee = field(current, 'function');
    if (callee?.kind() !== 'field_expression') break;
    const name = field(callee, 'field')!;
    calls.unshift({ name: name.text(), args: argumentsOf(current), node: current, line: line(name) });
    current = field(callee, 'value')!;
  }
  return { base: current, calls };
}

export function analyzeRustSources(framework: 'axum' | 'actix', files: ProjectFile[]): RouteResult {
  const sources = files.filter(file => file.file.endsWith('.rs') && !/(?:^|\/)(?:tests|benches|examples)\//.test(file.file)).map(file => ({ file: file.file, root: parseSource('rust', file.content) }));
  const functions = new Map<string, Array<{ file: string; node: Node }>>();
  for (const { file, root } of sources) for (const node of all(root, 'function_item')) { const name = field(node, 'name')!.text(); functions.set(name, [...(functions.get(name) ?? []), { file, node }]); }
  const observed = (file: string, node: Node, kind: Observed['kind'], scope: Observed['scope']): Observed => ({ expression: short(node.text()), kind, scope, source: { file, line: line(node) } });
  const definition = (expression: string) => { const found = functions.get(expression.split('::').at(-1)!) ?? []; return found.length === 1 ? found[0] : undefined; };
  function checks(handler: string): Observed[] {
    const found = definition(handler); if (!found) return [];
    const extractors = kids(field(found.node, 'parameters')!).filter(parameter => looksLikeCheck(field(parameter, 'type')?.text() ?? '')).map(parameter => observed(found.file, parameter, 'route option', 'handler'));
    return [...extractors, ...all(found.node, 'call_expression').filter(call => looksLikeCheck(field(call, 'function')?.text() ?? '')).slice(0, 20).map(call => observed(found.file, call, 'handler check', 'handler'))];
  }
  const graph = new RouterGraph();
  const counter = (file: string, node: Node) => `${file}:${node.range().start.index}`;
  const route = (method: string, value: string | null, handler: string, file: string, at: number, declarations: Observed[] = []): RawRoute => ({ method, path: value, handler: short(handler), file, line: at, declarations: [...declarations, ...checks(handler)] });

  if (framework === 'axum') {
    const named = (name: string) => `fn:${name}`;
    const building = new Set([...functions].filter(([, items]) => items.some(item => /Router/.test(field(item.node, 'return_type')?.text() ?? '') || /Router::new\(\)/.test(item.node.text()))).map(([name]) => name));
    for (const name of building) graph.router(named(name), functions.get(name)![0]!.file, line(functions.get(name)![0]!.node), name === 'main');
    for (const { file, root } of sources) for (const fn of all(root, 'function_item')) {
      const body = field(fn, 'body'); if (!body) continue;
      const own = named(field(fn, 'name')!.text());
      const variables = new Map<string, string>();
      const resolve = (node: Node): string | undefined => {
        if (node.kind() === 'identifier') return variables.get(node.text());
        const { base, calls } = chainOf(node);
        if (calls.length) return evaluate(node, counter(file, node));
        if (base.kind() === 'call_expression') {
          const callee = field(base, 'function')!.text();
          if (callee === 'Router::new') { const id = counter(file, node); graph.router(id, file, line(node)); return id; }
          const name = callee.split('::').at(-1)!; return building.has(name) ? named(name) : undefined;
        }
        return undefined;
      };
      const evaluate = (expression: Node, id: string): string | undefined => {
        const { base, calls } = chainOf(expression);
        let current: string | undefined;
        if (base.kind() === 'identifier') current = variables.get(base.text());
        else if (base.kind() === 'call_expression' && /(?:^|::)Router(?:::<[^>]*>)?::new$/.test(field(base, 'function')!.text())) { current = id; graph.router(id, file, line(expression)); }
        else if (calls.some(call => ['route', 'nest', 'merge'].includes(call.name))) current = resolve(base);
        if (!current) return undefined;
        const router = graph.routers.get(current)!;
        for (const call of calls) {
          const [first, second] = call.args;
          if (call.name === 'route' && second) {
            const methods = chainOf(second);
            const parts = [...(methods.base.kind() === 'call_expression' ? [{ name: field(methods.base, 'function')!.text().split('::').at(-1)!, args: argumentsOf(methods.base) }] : []), ...methods.calls];
            for (const part of parts) if (verbs.test(part.name) && part.args[0]) router.events.push({ type: 'route', route: route(part.name === 'any' ? 'ANY' : part.name.toUpperCase(), literal(first), part.args[0].text(), file, call.line) });
          } else if ((call.name === 'nest' && second) || (call.name === 'merge' && first)) {
            const child = resolve(call.name === 'nest' ? second! : first!);
            if (child) router.events.push({ type: 'mount', prefix: call.name === 'nest' ? literal(first) : '', child, declarations: [], file, line: call.line });
            else graph.warnings.push(`${file}:${call.line}: nested router requires review.`);
          } else if ((call.name === 'layer' || call.name === 'route_layer') && first) {
            // Axum layers wrap the routes registered before them.
            const declaration = observed(file, first, 'middleware', 'router');
            for (const event of router.events) {
              if (event.type === 'route') event.route.declarations.unshift(declaration);
              else if (event.type === 'mount') event.declarations.unshift(declaration);
            }
          }
        }
        return current;
      };
      const outer = all(body, 'call_expression').filter(call => !(call.parent()?.kind() === 'field_expression') && !call.ancestors().some(ancestor => ancestor.kind() === 'arguments'));
      for (const call of outer) {
        const parent = call.parent();
        const variable = parent?.kind() === 'let_declaration' ? field(parent, 'pattern')?.text().replace(/^mut\s+/, '') : parent?.kind() === 'assignment_expression' ? field(parent, 'left')?.text() : undefined;
        const returned = parent?.kind() === 'block' && parent.parent()?.kind() === 'function_item' && !variable;
        const id = returned && graph.routers.has(own) && !graph.routers.get(own)!.events.length ? own : counter(file, call);
        const result = evaluate(call, id);
        if (result && variable) variables.set(variable, result);
        if (returned && result && result !== own && graph.routers.has(own)) graph.routers.get(own)!.events.push({ type: 'mount', prefix: '', child: result, declarations: [], file, line: line(call) });
      }
    }
    for (const router of graph.routers.values()) if (router.events.some(event => event.type === 'mount') && !router.id.startsWith('fn:')) router.app ||= true;
    return graph.resolve();
  }

  // Actix: attribute macros declare routes; scopes and `.service` calls place them under prefixes.
  const attributed = new Map<string, Array<{ method: string; path: string | null; file: string; line: number; wraps: Observed[] }>>();
  for (const { file, root } of sources) for (const fn of all(root, 'function_item')) {
    let sibling = fn.prev();
    const name = field(fn, 'name')!.text();
    while (sibling?.kind() === 'attribute_item') {
      const match = sibling.text().match(/^#\[(?:actix_web::)?(get|post|put|patch|delete|head|options|route)\s*\(\s*"([^"]*)"([\s\S]*)\)\]$/);
      if (match) {
        const method = match[1] === 'route' ? match[3]!.match(/method\s*=\s*"(\w+)"/)?.[1] ?? 'UNRESOLVED' : match[1]!.toUpperCase();
        const wraps = [...match[3]!.matchAll(/wrap\s*=\s*"([^"]+)"/g)].map(item => ({ expression: item[1]!, kind: 'middleware' as const, scope: 'handler' as const, source: { file, line: line(sibling!) } }));
        attributed.set(name, [...(attributed.get(name) ?? []), { method, path: match[2]!, file, line: line(sibling), wraps }]);
      }
      sibling = sibling.prev();
    }
  }
  const registered = new Set<string>();
  const app = graph.router('actix', sources[0]?.file ?? '.', 1, true);
  function apply(target: string, calls: Call[], file: string): void {
    const router = graph.routers.get(target)!;
    // `.wrap` covers the whole scope or app, wherever it appears in the chain.
    for (const call of calls) if (call.name === 'wrap' && call.args[0]) router.events.unshift({ type: 'use', pattern: '', declarations: [observed(file, call.args[0], 'middleware', router.app ? 'global' : 'router')] });
    for (const call of calls) {
      const [first, second] = call.args;
      if (call.name === 'service' && first) {
        const { base, calls: nested } = chainOf(first);
        const callee = base.kind() === 'call_expression' ? field(base, 'function')!.text() : '';
        if (callee.endsWith('scope') || callee.endsWith('resource')) {
          const id = counter(file, first);
          graph.router(id, file, line(first), false);
          router.events.push({ type: 'mount', prefix: literal(argumentsOf(base)[0]), child: id, declarations: [], file, line: call.line });
          if (callee.endsWith('resource')) for (const part of nested) { if (part.name === 'route' && part.args[0]) verbRoute(id, '', part.args[0], file, part.line); else if (part.name === 'wrap') apply(id, [part], file); }
          else apply(id, nested, file);
        } else {
          const name = first.text().split('::').at(-1)!;
          for (const item of attributed.get(name) ?? []) { registered.add(name); router.events.push({ type: 'route', route: route(item.method, item.path, name, item.file, item.line, item.wraps) }); }
        }
      } else if (call.name === 'route' && first && second) verbRoute(target, literal(first), second, file, call.line);
      else if (call.name === 'configure' && first) { const found = definition(first.text()); if (found) configure(target, found.node, found.file); }
    }
  }
  function verbRoute(target: string, value: string | null, expression: Node, file: string, at: number): void {
    const method = expression.text().match(/web::(get|post|put|patch|delete|head)\(\)/)?.[1]?.toUpperCase() ?? 'ANY';
    const handler = chainOf(expression).calls.find(call => call.name === 'to')?.args[0]?.text();
    if (handler) graph.routers.get(target)!.events.push({ type: 'route', route: route(method, value, handler, file, at) });
  }
  const visited = new Set<string>();
  function configure(target: string, fn: Node, file: string): void {
    if (visited.has(counter(file, fn))) return; visited.add(counter(file, fn));
    for (const call of all(fn, 'call_expression')) {
      if (call.parent()?.kind() === 'field_expression' || call.ancestors().some(ancestor => ancestor.kind() === 'arguments' && ancestor.ancestors().some(a => a.id() === fn.id()) && ancestor.parent()?.kind() === 'call_expression' && /service|route|configure/.test(field(ancestor.parent()!, 'function')?.text() ?? ''))) continue;
      const { calls } = chainOf(call);
      if (calls.some(item => ['service', 'route', 'configure'].includes(item.name))) apply(target, calls, file);
    }
  }
  const configured = new Set(sources.flatMap(({ root }) => all(root, 'call_expression').filter(call => /\.configure$/.test(field(call, 'function')?.text() ?? '')).map(call => argumentsOf(call)[0]?.text().split('::').at(-1))));
  for (const [name, items] of functions) if (!configured.has(name)) for (const item of items) if (/App::new\(\)/.test(item.node.text())) configure('actix', item.node, item.file);
  for (const [name, items] of attributed) if (!registered.has(name)) for (const item of items) {
    graph.warnings.push(`${item.file}:${item.line}: handler registration was not observed; paths may be missing a prefix.`);
    app.events.push({ type: 'route', route: route(item.method, item.path, name, item.file, item.line, item.wraps) });
  }
  return graph.resolve();
}

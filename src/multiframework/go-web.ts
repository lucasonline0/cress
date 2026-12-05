import path from 'node:path';
import { all, field, kids, line, literal, looksLikeCheck, parseSource, short, type Node } from './ast.js';
import type { ProjectFile } from './detection.js';
import { RouterGraph, type Observed, type RouteResult, type Router } from './graph.js';

export type GoFramework = 'go-gin' | 'go-echo' | 'go-fiber' | 'go-mux';
export const goModules: Record<GoFramework, string> = { 'go-gin': 'github.com/gin-gonic/gin', 'go-echo': 'github.com/labstack/echo', 'go-fiber': 'github.com/gofiber/fiber', 'go-mux': 'github.com/gorilla/mux' };
const constructors: Record<GoFramework, RegExp> = { 'go-gin': /^gin\.(?:Default|New)$/, 'go-echo': /^echo\.New$/, 'go-fiber': /^fiber\.New$/, 'go-mux': /^mux\.NewRouter$/ };
const routerTypes: Record<GoFramework, RegExp> = { 'go-gin': /^\*?gin\.(?:Engine|RouterGroup|IRouter|IRoutes)$/, 'go-echo': /^\*?echo\.(?:Echo|Group)$/, 'go-fiber': /^\*?fiber\.(?:App|Router|Group)$/, 'go-mux': /^\*?mux\.Router$/ };
const verbName = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|Get|Post|Put|Patch|Delete|Head|Options|Any|All)$/;

interface Call { name: string; args: Node[]; node: Node; line: number }
function argumentsOf(node: Node): Node[] { const list = field(node, 'arguments'); return list ? kids(list) : []; }
function chainOf(node: Node): { base: Node; calls: Call[] } {
  const calls: Call[] = []; let current = node;
  while (current.kind() === 'call_expression') {
    const callee = field(current, 'function');
    if (callee?.kind() !== 'selector_expression') break;
    const name = field(callee, 'field')!;
    calls.unshift({ name: name.text(), args: argumentsOf(current), node: current, line: line(name) });
    current = field(callee, 'operand')!;
  }
  return { base: current, calls };
}

export function analyzeGoSources(framework: GoFramework, files: ProjectFile[]): RouteResult {
  const graph = new RouterGraph();
  const sources = files.filter(file => file.file.endsWith('.go') && !file.file.endsWith('_test.go')).map(file => ({ file: file.file, root: parseSource('go', file.content) }));
  const functions: Array<{ file: string; name: string; node: Node }> = sources.flatMap(({ file, root }) =>
    [...all(root, 'function_declaration'), ...all(root, 'method_declaration')].map(node => ({ file, name: field(node, 'name')!.text(), node })));
  const helpers = new Map<string, Array<{ id: string; file: string }>>();
  const parameterRouters = new Map<string, string>();
  const scope = (file: string, node: Node) => `${file}:${node.range().start.index}`;
  for (const { file, name, node } of functions) {
    for (const declaration of kids(field(node, 'parameters')!)) {
      const type = field(declaration, 'type')?.text(); const variable = field(declaration, 'name')?.text();
      if (!type || !variable || !routerTypes[framework].test(type)) continue;
      const id = `fn:${scope(file, node)}`;
      graph.router(id, file, line(node));
      parameterRouters.set(`${scope(file, node)}#${variable}`, id);
      helpers.set(name, [...(helpers.get(name) ?? []), { id, file }]);
    }
  }
  const observed = (file: string, node: Node, kind: Observed['kind'], where: Observed['scope']): Observed => ({ expression: short(node.text()), kind, scope: where, source: { file, line: line(node) } });
  function checks(file: string, handler: Node): Observed[] {
    let fn = handler.kind() === 'func_literal' ? handler : undefined; let owner = file;
    if (!fn) {
      const name = handler.text().split('.').at(-1)!;
      const found = functions.filter(item => item.name === name);
      if (found.length === 1) { fn = found[0]!.node; owner = found[0]!.file; }
    }
    return fn ? all(fn, 'call_expression').filter(call => looksLikeCheck(field(call, 'function')?.text() ?? '')).slice(0, 20).map(call => observed(owner, call, 'handler check', 'handler')) : [];
  }
  function helper(name: string, file: string): string | undefined {
    const parts = name.split('.'); const found = helpers.get(parts.at(-1)!) ?? [];
    if (found.length < 2) return found[0]?.id;
    const near = found.filter(item => parts.length > 1 ? path.posix.basename(path.posix.dirname(item.file)) === parts[0] : path.posix.dirname(item.file) === path.posix.dirname(file));
    return near.length === 1 ? near[0]!.id : undefined;
  }

  for (const { file, root } of sources) {
    const blocks = [...all(root, 'function_declaration'), ...all(root, 'method_declaration')];
    for (const fn of blocks) {
      const body = field(fn, 'body'); if (!body) continue;
      const variables = new Map<string, string>();
      const lookup = (name: string, at: Node): string | undefined => {
        for (const ancestor of at.ancestors()) { const id = parameterRouters.get(`${scope(file, ancestor)}#${name}`); if (id) return id; }
        return variables.get(name);
      };
      const evaluated = new Map<string, string | undefined>();
      /** Apply one chain; returns the router the expression evaluates to. */
      function evaluate(expression: Node, declare?: string): string | undefined {
        // A group passed to a helper is visited twice; register it only once.
        const at = `${expression.range().start.index}:${expression.range().end.index}`;
        if (evaluated.has(at)) { const known = evaluated.get(at); if (declare && known) variables.set(declare, known); return known; }
        const result = register(expression, declare);
        evaluated.set(at, result);
        return result;
      }
      function register(expression: Node, declare?: string): string | undefined {
        const { base, calls } = chainOf(expression);
        let current: string | undefined;
        let rest = calls;
        if (base.kind() === 'identifier' && calls[0] && constructors[framework].test(`${base.text()}.${calls[0].name}`)) {
          current = `${scope(file, expression)}`;
          graph.router(current, file, line(expression), true);
          rest = calls.slice(1);
        } else if (base.kind() === 'identifier') current = lookup(base.text(), expression);
        if (!current) return undefined;
        let methods: string[] | undefined; let pathPrefix: string | null | undefined;
        for (const call of calls.slice(calls.length - rest.length)) if (call.name === 'Methods') methods = call.args.map(arg => literal(arg) ?? arg.text().replace(/^http\.Method/, '').toUpperCase());
        for (const call of rest) {
          const router: Router = graph.routers.get(current!)!;
          const [first, second] = call.args;
          const warn = (message: string) => graph.warnings.push(`${file}:${call.line}: ${message}`);
          const route = (method: string, pathArg: Node | undefined, handler: Node | undefined, middleware: Node[]) => {
            if (!handler) return;
            const value = pathPrefix !== undefined ? pathPrefix : literal(pathArg);
            if (value === null) warn('dynamic route path requires review.');
            router.events.push({ type: 'route', route: { method, path: value === null ? null : value.replace(/\{([^}:]+):[^}]*\}/g, '{$1}'), handler: handler.kind() === 'func_literal' ? 'inline handler' : short(handler.text()), file, line: call.line, declarations: [...middleware.map(item => observed(file, item, 'middleware', 'handler')), ...checks(file, handler)] } });
          };
          const child = (prefix: string | null, middleware: Node[]) => {
            const id = scope(file, call.node);
            graph.router(id, file, call.line);
            router.events.push({ type: 'mount', prefix, child: id, declarations: middleware.map(item => observed(file, item, 'middleware', 'router')), file, line: call.line });
            return id;
          };
          if (framework !== 'go-mux' && verbName.test(call.name) && call.args.length >= 2) {
            const method = /^(any|all)$/i.test(call.name) ? 'ANY' : call.name.toUpperCase();
            if (framework === 'go-echo') route(method, first, second, call.args.slice(2));
            else route(method, first, call.args.at(-1), call.args.slice(1, -1));
          } else if (framework === 'go-gin' && call.name === 'Handle' && call.args.length >= 3) route(literal(first) ?? 'UNRESOLVED', second, call.args.at(-1), call.args.slice(2, -1));
          else if ((framework === 'go-echo' || framework === 'go-fiber') && call.name === 'Add' && call.args.length >= 3) route(literal(first) ?? 'UNRESOLVED', second, call.args[2], call.args.slice(3));
          else if (framework === 'go-mux' && (call.name === 'HandleFunc' || call.name === 'Handle') && second) for (const method of methods ?? ['ANY']) route(method, first, second, []);
          else if (framework === 'go-mux' && call.name === 'PathPrefix') pathPrefix = literal(first);
          else if (call.name === 'Subrouter') { current = child(pathPrefix ?? '', []); pathPrefix = undefined; }
          else if (call.name === 'Group' && framework !== 'go-mux') {
            const prefix = literal(first);
            if (prefix === null) warn('dynamic group prefix requires review.');
            current = child(prefix, call.args.slice(1).filter(arg => arg.kind() !== 'func_literal'));
          } else if (framework === 'go-fiber' && call.name === 'Route' && second?.kind() === 'func_literal') {
            const variable = field(kids(field(second, 'parameters')!)[0]!, 'name')?.text();
            const id = child(literal(first), []);
            if (variable) parameterRouters.set(`${scope(file, second)}#${variable}`, id);
          } else if (call.name === 'Mount' && second) {
            const target = lookup(second.text(), call.node);
            if (target) router.events.push({ type: 'mount', prefix: literal(first), child: target, declarations: [], file, line: call.line });
            else warn('mounted router requires review.');
          } else if (call.name === 'Use') {
            const pattern = literal(first);
            router.events.push({ type: 'use', pattern: pattern ?? '', declarations: (pattern === null ? call.args : call.args.slice(1)).map(item => observed(file, item, 'middleware', router.app ? 'global' : 'router')) });
          }
        }
        if (declare && current) variables.set(declare, current);
        return current;
      }
      const statements = all(body, 'call_expression').filter(call => {
        // Only outermost calls of a chain: the parent is not a selector on this call.
        const parent = call.parent();
        return !(parent?.kind() === 'selector_expression' && parent.parent()?.kind() === 'call_expression');
      });
      for (const call of statements) {
        const parent = call.parent();
        const assignment = parent?.kind() === 'expression_list' ? parent.parent() : undefined;
        const declare = assignment && ['short_var_declaration', 'assignment_statement'].includes(String(assignment.kind())) ? field(assignment, 'left')?.text() : undefined;
        if (evaluate(call, declare)) {
          // A group passed straight to a helper is handled below.
        }
        const callee = field(call, 'function')?.text() ?? '';
        for (const argument of argumentsOf(call)) {
          if (!helpers.has(callee.split('.').at(-1)!)) break;
          const source = argument.kind() === 'identifier' ? lookup(argument.text(), call) : argument.kind() === 'call_expression' ? evaluate(argument) : undefined;
          const target = helper(callee, file);
          if (source && target) graph.routers.get(source)!.events.push({ type: 'mount', prefix: '', child: target, declarations: [], file, line: line(call) });
          else if (source) graph.warnings.push(`${file}:${line(call)}: ambiguous router helper requires review.`);
        }
      }
    }
  }
  return graph.resolve();
}

import { all, field, kid, kids, line, literal, looksLikeCheck, parseSource, short, type Node } from './ast.js';
import type { ProjectFile } from './detection.js';
import { joinPath, type Observed, type RawRoute, type RouteResult } from './graph.js';

const observed = (file: string, node: Node, kind: Observed['kind'], scope: Observed['scope']): Observed => ({ expression: short(node.text()), kind, scope, source: { file, line: line(node) } });
const securityAnnotation = /^(?:PreAuthorize|PostAuthorize|Secured|RolesAllowed|PermitAll|DenyAll|Authorize|AllowAnonymous|PreFilter|PostFilter)(?:Attribute)?$/;
const isSecurity = (name: string) => securityAnnotation.test(name) || looksLikeCheck(name);
/** Strings of an annotation argument such as "/a", {"/a", "/b"} or value = "/a". */
function strings(node: Node): string[] { return [...node.text().matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(match => match[1]!); }

export function analyzeSpringSources(files: ProjectFile[]): RouteResult {
  const routes: RawRoute[] = []; const warnings: string[] = [];
  const annotationsOf = (node: Node) => kids(kid(node, 'modifiers') ?? node).filter(item => ['annotation', 'marker_annotation'].includes(String(item.kind())));
  const name = (annotation: Node) => field(annotation, 'name')!.text().split('.').at(-1)!;
  const paths = (annotation: Node | undefined): string[] | null => {
    const list = annotation && field(annotation, 'arguments'); if (!list) return [''];
    const values = kids(list).filter(item => item.kind() !== 'element_value_pair' || /^(?:value|path)$/.test(field(item, 'key')!.text()));
    if (!values.length) return [''];
    const found = values.flatMap(strings);
    return found.length ? found : null;
  };
  for (const { file, content } of files) {
    if (!file.endsWith('.java') || /(?:^|\/)src\/test\//.test(file)) continue;
    const root = parseSource('java', content);
    for (const type of all(root, 'class_declaration')) {
      const classAnnotations = annotationsOf(type);
      if (!classAnnotations.some(item => /^(?:RestController|Controller)$/.test(name(item)))) continue;
      const base = paths(classAnnotations.find(item => name(item) === 'RequestMapping'));
      const classDeclarations = classAnnotations.filter(item => isSecurity(name(item))).map(item => observed(file, item, 'decorator', 'router'));
      for (const method of kids(field(type, 'body')!).filter(item => item.kind() === 'method_declaration')) {
        const annotations = annotationsOf(method);
        const mapping = annotations.find(item => /^(?:Get|Post|Put|Patch|Delete|Request)Mapping$/.test(name(item)));
        if (!mapping) continue;
        const verb = name(mapping).replace('Mapping', '').toUpperCase();
        const methods = verb !== 'REQUEST' ? [verb] : [...(mapping.text().match(/\bmethod\s*=\s*(\{[^}]*\}|[\w.]+)/)?.[1] ?? '').matchAll(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)\b/g)].map(match => match[1]!);
        const own = paths(mapping);
        if (!base || !own) warnings.push(`${file}:${line(mapping)}: dynamic route path requires review.`);
        const declarations = [...classDeclarations,
          ...annotations.filter(item => item !== mapping && isSecurity(name(item))).map(item => observed(file, item, 'decorator', 'handler')),
          ...all(method, 'method_invocation').filter(call => looksLikeCheck(field(call, 'name')!.text())).slice(0, 20).map(call => observed(file, call, 'handler check', 'handler'))];
        for (const httpMethod of methods.length ? methods : ['ANY']) for (const prefix of base ?? [null]) for (const suffix of own ?? [null]) {
          routes.push({ method: httpMethod, path: prefix === null || suffix === null ? null : joinPath(prefix, suffix), handler: `${field(type, 'name')!.text()}#${field(method, 'name')!.text()}`, file, line: line(mapping), declarations });
        }
      }
    }
    // SecurityFilterChain request matchers apply by pattern at runtime, so they stay observations on the file.
    for (const call of all(root, 'method_invocation')) if (/^(?:requestMatchers|antMatchers)$/.test(field(call, 'name')!.text())) { warnings.push(`${file}:${line(call)}: security filter chain matchers are not applied to individual routes.`); break; }
  }
  return { routes, warnings };
}

export function analyzeAspNetSources(files: ProjectFile[]): RouteResult {
  const routes: RawRoute[] = []; const warnings: string[] = []; const globals: Observed[] = [];
  const attributesOf = (node: Node) => node.children().filter(item => item.kind() === 'attribute_list').flatMap(list => kids(list).filter(item => item.kind() === 'attribute'));
  const name = (attribute: Node) => field(attribute, 'name')!.text().split('.').at(-1)!.replace(/Attribute$/, '');
  const template = (attribute: Node | undefined) => (attribute ? strings(attribute)[0] ?? '' : '');
  const clean = (value: string) => value.replace(/\{\*{0,2}(\w+)[^}]*\}/g, '{$1}');
  const sources = files.filter(file => file.file.endsWith('.cs') && !/(?:^|\/)[^/]*Tests?\//.test(file.file)).map(file => ({ file: file.file, root: parseSource('csharp', file.content) }));
  const invoked = (node: Node) => { const callee = field(node, 'function'); return callee?.kind() === 'member_access_expression' ? { name: field(callee, 'name')!.text().replace(/<.*$/, ''), target: field(callee, 'expression')! } : undefined; };
  const args = (node: Node) => { const list = field(node, 'arguments'); return list ? kids(list).map(item => kids(item).at(-1) ?? item) : []; };
  for (const { file, root } of sources) for (const call of all(root, 'invocation_expression')) {
    const found = invoked(call);
    if (found && /^(?:UseAuthentication|UseAuthorization|UseMiddleware)$/.test(found.name)) globals.push(observed(file, call, 'middleware', 'global'));
  }
  for (const { file, root } of sources) {
    for (const type of all(root, 'class_declaration')) {
      const attributes = attributesOf(type); const className = field(type, 'name')!.text();
      const controller = attributes.some(item => name(item) === 'ApiController') || /Controller(?:Base)?\b/.test(kid(type, 'base_list')?.text() ?? '');
      if (!controller) continue;
      const base = template(attributes.find(item => name(item) === 'Route'));
      const classDeclarations = attributes.filter(item => isSecurity(name(item))).map(item => observed(file, item, 'decorator', 'router'));
      for (const method of kids(field(type, 'body')!).filter(item => item.kind() === 'method_declaration')) {
        const own = attributesOf(method);
        const verbs = own.filter(item => /^Http(?:Get|Post|Put|Patch|Delete|Head|Options)$/.test(name(item)));
        if (!verbs.length) continue;
        const handler = field(method, 'name')!.text();
        const declarations = [...classDeclarations, ...own.filter(item => isSecurity(name(item))).map(item => observed(file, item, 'decorator', 'handler')),
          ...all(method, 'invocation_expression').filter(item => looksLikeCheck(field(item, 'function')!.text())).slice(0, 20).map(item => observed(file, item, 'handler check', 'handler'))];
        for (const verb of verbs) {
          const suffix = template(verb) || template(own.find(item => name(item) === 'Route'));
          const full = suffix.startsWith('/') || suffix.startsWith('~/') ? suffix.replace(/^~/, '') : joinPath(base, suffix);
          routes.push({ method: name(verb).slice(4).toUpperCase(), path: clean(joinPath('', full.replaceAll('[controller]', className.replace(/Controller$/, '').toLowerCase()).replaceAll('[action]', handler))), handler: `${className}#${handler}`, file, line: line(verb), declarations: [...globals, ...declarations] });
        }
      }
    }
    // Minimal APIs: MapGroup prefixes and fluent authorization calls.
    const groups = new Map<string, { prefix: string | null; declarations: Observed[] }>();
    const chain = (node: Node): { prefix: string | null; declarations: Observed[] } => {
      if (node.kind() === 'identifier') return groups.get(node.text()) ?? { prefix: '', declarations: [] };
      if (node.kind() !== 'invocation_expression') return { prefix: '', declarations: [] };
      const found = invoked(node); if (!found) return { prefix: '', declarations: [] };
      const inner = chain(found.target);
      if (found.name === 'MapGroup') { const value = literal(args(node)[0]); return { prefix: inner.prefix === null || value === null ? null : joinPath(inner.prefix, value), declarations: inner.declarations }; }
      if (/^(?:RequireAuthorization|AllowAnonymous|AddEndpointFilter|RequireRole|RequireCors)$/.test(found.name)) return { prefix: inner.prefix, declarations: [...inner.declarations, { expression: short(`.${node.text().slice(found.target.text().length).replace(/^\s*\./, '')}`), kind: 'route option', scope: 'router', source: { file, line: line(field(node, 'function')!) + 0 } }] };
      return inner;
    };
    for (const declarator of all(root, 'variable_declarator')) {
      const value = kids(declarator).at(-1); const variable = kid(declarator, 'identifier')?.text();
      if (variable && value?.kind() === 'invocation_expression' && /MapGroup/.test(value.text())) groups.set(variable, chain(value));
    }
    for (const call of all(root, 'invocation_expression')) {
      const found = invoked(call);
      const verb = found?.name.match(/^Map(Get|Post|Put|Patch|Delete|Methods)?$/);
      if (!found || !verb) continue;
      const values = args(call); if (values.length < 2) continue;
      const group = chain(found.target);
      // Fluent calls after the Map call wrap it in further invocations.
      const fluent: Observed[] = []; let current = call;
      while (current.parent()?.kind() === 'member_access_expression' && current.parent()!.parent()?.kind() === 'invocation_expression') {
        const outer = current.parent()!.parent()!; const next = invoked(outer)!;
        if (/^(?:RequireAuthorization|AllowAnonymous|AddEndpointFilter)$/.test(next.name)) fluent.push({ expression: short(`.${next.name}${field(outer, 'arguments')!.text()}`), kind: 'route option', scope: 'handler', source: { file, line: line(outer) } });
        current = outer;
      }
      const value = literal(values[0]); const handler = values.at(-1)!;
      if (value === null) warnings.push(`${file}:${line(call)}: dynamic route path requires review.`);
      const lambda = ['lambda_expression', 'anonymous_method_expression'].includes(String(handler.kind()));
      const attributes = lambda ? attributesOf(handler).filter(item => isSecurity(name(item))).map(item => observed(file, item, 'decorator', 'handler')) : [];
      const checks = lambda ? all(handler, 'invocation_expression').filter(item => looksLikeCheck(field(item, 'function')!.text())).map(item => observed(file, item, 'handler check', 'handler')) : [];
      routes.push({ method: verb[1] && verb[1] !== 'Methods' ? verb[1].toUpperCase() : 'ANY', path: value === null || group.prefix === null ? null : clean(joinPath(group.prefix, value)), handler: lambda ? 'inline handler' : short(handler.text()), file, line: line(field(call, 'function')!), declarations: [...globals, ...group.declarations, ...fluent, ...attributes, ...checks] });
    }
  }
  return { routes, warnings };
}

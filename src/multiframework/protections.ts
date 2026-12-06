import { brackets, lex } from './lex.js';
import type { ProjectFile } from './detection.js';
import { written } from './redact.js';
import type { ProjectAnalysis } from './project.js';

/**
 * Protections known by name, looked for in source whether or not a route reader reaches them: a reader
 * that misses a route must not also miss that its protection went away.
 */
const ANNOTATION = 'PreAuthorize|PostAuthorize|Secured|RolesAllowed|DenyAll|PreFilter|PostFilter|UseGuards|Roles|HasPermission|RequiresScope|RequirePermissions?|Authorize|IsGranted|login_required|permission_required|user_passes_test|staff_member_required|jwt_required|auth_required|roles_required|require_auth';
const annotations = new RegExp(`@(?:\\w+:)?(?:[\\w$]+\\.)*(${ANNOTATION})(?![\\w$])`, 'g');
/** One item of a C# `[...]` or PHP `#[...]` list, however it is qualified. */
const attribute = new RegExp(`^(\\s*(?:\\w+:(?!:)\\s*)?)((?:\\\\?[\\w]+(?:\\.|\\\\|::))*\\\\?(${ANNOTATION})(?:Attribute)?)(?![\\w])`);
const names = /(?<![\w$])(requireAuth|requireAuthentication|requireLogin|requireRoles?|requirePermissions?|ensureAuthenticated|ensureLoggedIn|isAuthenticated|isAuthorized|authMiddleware|verifyToken|authenticateToken|authenticateJWT|verifyJWT|verifyJwt|isAuth|checkJwt|jwtAuth|bearerAuth|basicAuth|csrfProtection|RequireAuth|RequireAuthentication|RequireAuthorization|RequireAuthorizationLayer|RequireRole|AuthMiddleware|JWTAuth|authenticate_user!|load_and_authorize_resource|authorize_resource)(?![\w$])/g;
const pythonNames = /(?<![\w$])(login_required|permission_required|staff_member_required|jwt_required|[A-Z]\w*RequiredMixin|UserPassesTestMixin|IsAuthenticated|IsAuthenticatedOrReadOnly|IsAdminUser|DjangoModelPermissions)(?![\w$])/g;
const assigned = /(?<![\w$])(permission_classes|authentication_classes)(?![\w$])/g;
const calls = /(?<![\w$])(passport\.authenticate|lusca\.csrf|(?:fastify|server|app)\.authenticate|Security(?=\s*\()|Depends(?=\s*\(\s*[\w.]*(?:current|auth|require|verify|admin|permission))|denyAccessUnlessGranted(?=\s*\())|(?:->|::)\s*(authorize|can)(?=\s*\()/gi;
const ruby = /^[ \t]*(before_action|prepend_before_action)\b(?=[^\n]*:(?:authenticate|require|authorize)\w*)[^\n]*|^[ \t]*(authorize!?)(?=[ \t(])[^\n]*/gm;
/** Laravel names its middleware in a string, so this one is searched with strings kept. */
const middlewareString = /(?<![\w$])(?:(middleware)\s*\(\s*(?:\[[^\]]*?)?|\$(middleware)\s*=\s*(?:\[[^\];]*?)?|['"](middleware)['"]\s*=>\s*(?:\[[^\];]*?)?)['"](?:auth|can:|role:|permission:|verified)/g;
const controller = /@(?:RestController|Controller)(?![\w$])|\[[^\]\n]*\bApiController\b|:\s*(?:Controller|ControllerBase)(?![\w])/;

const searched = /\.(?:ts|tsx|js|jsx|mjs|cjs|go|py|java|kt|cs|php|rb|rs)$/;
const isTest = (file: string) => !/(?:^|\/)src\/main\//.test(file)
  && (/(?:^|\/)(?:src\/test|tests?|__tests__|[^/]*\.Tests?)\//.test(file) || /(?:^|\/)spec\/.*\.(?:rb|[jt]sx?)$|[._](?:spec|test)\.\w+$/.test(file));
const sourceFiles = (files: ProjectFile[]) => files.filter(f => searched.test(f.file) && !isTest(f.file));

export interface Protection { file: string; line: number; name: string; text: string; anchor: string; linked: boolean }

const keep = (text: string) => text.replace(/[^\n]/g, ' ');
const imports: Array<[RegExp, RegExp]> = [
  [/\.(?:[mc]?[jt]sx?)$/, /^[ \t]*(?:import\b(?!\s*\()[^;()'"]*?(?:\bfrom\b[^\n]*|$)|import\s+['"][^\n]*|export\s*(?:\{[^}]*\}|\*)[^\n]*|(?:const|let|var)\s*\{[^}]*\}\s*=\s*require\b[^\n]*)/gm],
  [/\.py$/, /^[ \t]*(?:from\s+[\w.]+\s+import\s*(?:\([^)]*\)|[^\n]*)|import\s[^\n]*)/gm],
  [/\.(?:java|kt)$/, /^[ \t]*(?:import|package)\s[^\n]*/gm],
  [/\.cs$/, /^[ \t]*(?:global\s+)?using\s+(?:static\s+)?[\w.]+(?:\s*=\s*[\w.<>]+)?\s*;/gm],
  [/\.php$/, /^[ \t]*(?:use|namespace)\s+[\w\\ ,{}]+;/gm],
  [/\.rb$/, /^[ \t]*require(?:_relative)?[ \t]+['"(][^\n]*/gm],
  [/\.rs$/, /^[ \t]*(?:pub\s+)?use\s[^;]*;/gm],
];
const LONGEST = 4000;
type Pairs = Map<number, number>;
/** Just past the bracket that closes the one at `open`; an unclosed one takes the rest of its line. */
function closes(mask: string, pairs: Pairs, open: number): number {
  const end = pairs.get(open);
  if (end !== undefined) return end + 1;
  const line = mask.slice(open, open + LONGEST).indexOf('\n'); return line < 0 ? Math.min(mask.length, open + LONGEST) : open + line;
}
/** A brace that opens a function body: what runs inside a wrapped handler is not part of the wrapper. */
const body = /(?:=>|\bfunction\b[^(){}]*\([^()]*\)[^(){};]*|\bfunc\s*\([^()]*\)[^(){}]*(?:\([^()]*\))?)\s*$/;
function captured(mask: string, kept: string, pairs: Pairs, start: number, end: number): string {
  let text = '';
  for (let i = start; i < end && text.length < LONGEST; i++) {
    const close = mask[i] === '{' ? pairs.get(i) : undefined;
    if (close !== undefined && body.test(mask.slice(Math.max(start, i - 200), i))) { text += '{}'; i = close; } else text += kept[i];
  }
  // Layout, trailing commas and the choice of quote are not part of what is written.
  return text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\s+/g, (_, string: string | undefined) => string === undefined ? '' : /^'[^"'\\]*'$/.test(string) ? `"${string.slice(1, -1)}"` : string)
    .replace(/,(?=[)\]}])/g, '');
}
/** The name of what a decoration sits on, so that moving it to something else is seen. */
function anchorAfter(mask: string, pairs: Pairs, from: number): string {
  let at = from;
  for (let guard = 0; guard < 40; guard++) {
    const next = /^\s*(?:\]|,[^\n\]]*\]|#?\[|@(?!interface)(?:\w+:)?[\w$.]+)/.exec(mask.slice(at, at + 200));
    if (!next) break;
    at += next[0].length;
    if (next[0].trim().endsWith('[')) at = closes(mask, pairs, at - 1);
    else if (/^\s*\(/.test(mask.slice(at, at + 40))) at = closes(mask, pairs, mask.indexOf('(', at));
  }
  const rest = mask.slice(at, at + 300);
  return (/^[^({;]*?\b(?:class|interface)\s+([\w$]+)/.exec(rest) ?? /([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\s*\(/.exec(rest))?.[1] ?? '';
}

/** Whether `offset` sits inside brackets opened on the line a declaration starts on. */
function within(mask: string, from: number, offset: number): boolean {
  const lineEnd = mask.indexOf('\n', from);
  if (lineEnd < 0 || offset <= lineEnd) return offset >= from;
  let depth = 0;
  for (let i = from; i < offset; i++) {
    if ('([{'.includes(mask[i]!)) depth++;
    else if (')]}'.includes(mask[i]!)) depth--;
    if (i > lineEnd && depth <= 0) return false;
  }
  return depth > 0;
}

export function findProtections(files: ProjectFile[], analysis: Pick<ProjectAnalysis, 'routes' | 'globalDeclarations'>): Protection[] {
  const declared = new Map<string, Array<{ line: number; expression: string }>>();
  for (const d of [...analysis.routes.flatMap(r => r.declarations), ...analysis.globalDeclarations.map(g => g.declaration)]) {
    const list = declared.get(d.source.file) ?? [];
    list.push({ line: d.source.line, expression: written(d) ?? '' }); declared.set(d.source.file, list);
  }
  return sourceFiles(files).flatMap(source => {
    const lexed = lex(source.file, source.content); const kept = lexed.kept; let mask = lexed.mask;
    for (const [files, statement] of imports) if (files.test(source.file)) mask = mask.replace(statement, keep);
    const pairs = brackets(mask);
    const starts = [0]; for (let i = 0; i < mask.length; i++) if (mask[i] === '\n') starts.push(i + 1);
    const lineAt = (offset: number) => { let low = 0, high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid]! <= offset) low = mid; else high = mid - 1; } return low + 1; };
    const near = declared.get(source.file);
    const found = new Map<number, Protection>();
    const add = (name: string, start: number, nameEnd: number, options: { end?: number; decoration?: boolean } = {}) => {
      if (found.has(nameEnd)) return;
      let end = options.end ?? nameEnd;
      if (options.end === undefined && /^\s*\(/.test(mask.slice(nameEnd, nameEnd + 40))) end = closes(mask, pairs, mask.indexOf('(', nameEnd));
      const text = captured(mask, kept, pairs, start, end);
      const line = lineAt(start);
      const linked = !!near && near.some(d => d.line <= line && line - d.line < 200 && d.expression.includes(name) && within(mask, starts[d.line - 1] ?? 0, start));
      found.set(nameEnd, { file: source.file, line, name, text, anchor: options.decoration ? anchorAfter(mask, pairs, end) : '', linked });
    };
    for (const m of mask.matchAll(annotations)) add(m[1]!, m.index, m.index + m[0].length, { decoration: true });
    if (/\.(?:cs|php)$/.test(source.file)) {
      const lists = source.file.endsWith('.cs') ? /(?<=(?:^|[\]\n(,{;}])[ \t]*)\[/g : /#\[/g;
      for (const open of mask.matchAll(lists)) {
        const first = open.index + open[0].length; const end = closes(mask, pairs, first - 1) - 1;
        // Split the list at its top-level commas.
        for (let i = first, depth = 0, item = first; i <= end; i++) {
          if ('([{'.includes(mask[i]!)) depth++; else if (')]}'.includes(mask[i]!) && i < end) depth--;
          if (i !== end && !(mask[i] === ',' && depth === 0)) continue;
          const m = attribute.exec(mask.slice(item, i));
          if (m) add(m[3]!, item + m[1]!.length, item + m[0].length, { decoration: true });
          item = i + 1;
        }
      }
    }
    for (const m of mask.matchAll(names)) {
      const before = mask.slice(Math.max(0, m.index - 120), m.index); const after = mask.slice(m.index + m[0].length, m.index + m[0].length + 200);
      // A definition, an assignment to the name, a type member or component state is not a use.
      if (/(?:function|def|fn|const|let|var|class|interface|type)\s+$|\bfunc\s+(?:\([^)]*\)\s*)?$|\[\s*$(?<=(?:const|let|var)\s*\[\s*)/.test(before)) continue;
      if (/^\s*=(?![=>])/.test(after)) continue;
      const member = /^\??:(?!:)/.test(after.trimStart()) && /(?:^|[{,;(\n])\s*$/.test(before);
      const option = member ? /^\s*:\s*(?:true|false)(?![\w$])/.exec(after) : null;
      if (member && !option) continue;
      // Only where a method can be defined: a condition such as `if !isAuthorized(r) {` is a use.
      if (/\.(?:[mc]?[jt]sx?|java|kt|cs)$/.test(source.file) && /^\s*\([^()]*\)\s*(?:(?::|throws)\s*[\w<>[\], .]+)?\{/.test(after)
        && /(?:^|[{};\n]|\b(?:public|private|protected|internal|static|final|async|override|virtual|boolean|bool|void|fun|[A-Z]\w*(?:<[^<>]*>)?))[ \t]*$/.test(before)) continue;
      const chain = /(?:[\w$]+(?:\.|::))*$/.exec(before)![0];
      // In a component these two are usually state, not a guard.
      if (/\.[jt]sx$/.test(source.file) && /^is(?:Authenticated|Authorized)$/.test(m[1]!) && !chain && !/^\s*\(/.test(after)) continue;
      add(m[1]!, m.index - chain.length, m.index + m[0].length, option ? { end: m.index + m[0].length + option[0].length } : {});
    }
    if (source.file.endsWith('.py')) for (const m of mask.matchAll(pythonNames)) add(m[1]!, m.index, m.index + m[0].length);
    for (const m of mask.matchAll(assigned)) {
      const from = m.index + m[0].length; const stop = mask.indexOf('\n', from); const line = stop < 0 ? mask.length : stop;
      const open = mask.slice(from, line).search(/[([{]/);
      add(m[1]!, m.index, from, { end: open < 0 ? line : closes(mask, pairs, from + open) });
    }
    for (const m of mask.matchAll(calls)) add(m[1] ?? m[2]!, m.index, m.index + m[0].length);
    if (source.file.endsWith('.rb')) for (const m of mask.matchAll(ruby)) {
      // The whole statement: what it covers is part of the protection.
      const name = (m[1] ?? m[2])!; add(name, m.index + m[0].indexOf(name), m.index + m[0].length, { end: m.index + m[0].length });
    }
    if (source.file.endsWith('.php')) for (const m of kept.matchAll(middlewareString)) {
      const called = m[1] !== undefined; const stop = m.index + m[0].length; const rest = /^[^\];\n]*\]?/.exec(kept.slice(stop, stop + 200))![0];
      add('middleware', m.index, m.index + m[0].indexOf('middleware') + 10, called ? {} : { end: stop + rest.length });
    }
    return [...found.values()];
  });
}

/** Protections no read route carries that the head no longer has, as written. */
export function removedProtections(base: Protection[], head: Protection[]): Protection[] {
  const group = (items: Protection[]) => items.reduce((map, p) => { const key = JSON.stringify([p.file, p.name, p.text, p.anchor]); map.set(key, [...(map.get(key) ?? []), p]); return map; }, new Map<string, Protection[]>());
  const now = group(head);
  return [...group(base)].flatMap(([key, items]) => {
    const here = now.get(key) ?? [];
    const unlinked = items.filter(p => !p.linked);
    // One that is still there but newly read, or newly unread, was not removed.
    return unlinked.slice(0, Math.max(0, items.length - here.length));
  });
}

/** Why an application cannot be called fully read: protections and controllers with no route. */
export function unlinkedReasons(files: ProjectFile[], analysis: Pick<ProjectAnalysis, 'routes' | 'globalDeclarations'>): Array<{ file: string; kind: 'protection' | 'controller'; line: number }> {
  const routed = new Set(analysis.routes.map(r => r.source.file));
  return [
    ...findProtections(files, analysis).filter(p => !p.linked).map(p => ({ file: p.file, kind: 'protection' as const, line: p.line })),
    ...sourceFiles(files).filter(f => /\.(?:ts|js|java|kt|cs)$/.test(f.file) && !routed.has(f.file) && controller.test(lex(f.file, f.content).mask)).map(f => ({ file: f.file, kind: 'controller' as const, line: 1 })),
  ];
}

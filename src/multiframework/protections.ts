import { blank, closing, code } from './opt-outs.js';
import type { ProjectFile } from './detection.js';
import { written } from './redact.js';
import type { ProjectAnalysis } from './project.js';

/**
 * Protections known by name, looked for in source whether or not a route reader reaches them: a reader
 * that misses a route must not also miss that its protection went away.
 */
const annotations = /(?:@|#\[\s*|(?<=^[ \t]*)\[)(?:[\w$]+\.)*(PreAuthorize|PostAuthorize|Secured|RolesAllowed|DenyAll|PreFilter|PostFilter|UseGuards|Roles|HasPermission|RequiresScope|RequirePermissions?|Authorize|IsGranted|login_required|permission_required|user_passes_test|staff_member_required|jwt_required|auth_required|roles_required|require_auth)(?![\w$])/gm;
const names = /(?<![\w$])(requireAuth|requireAuthentication|requireLogin|requireRoles?|requirePermissions?|ensureAuthenticated|ensureLoggedIn|isAuthenticated|isAuthorized|authMiddleware|verifyToken|checkJwt|jwtAuth|bearerAuth|basicAuth|csrfProtection|RequireAuth|RequireAuthentication|RequireAuthorization|RequireAuthorizationLayer|RequireRole|AuthMiddleware|JWTAuth|authenticate_user!|load_and_authorize_resource|authorize_resource)(?![\w$])/g;
const assigned = /(?<![\w$])(permission_classes|authentication_classes)(?![\w$])/g;
const calls = /(?<![\w$])(passport\.authenticate|lusca\.csrf|Security(?=\s*\()|Depends(?=\s*\(\s*[\w.]*(?:current|auth|require|verify|admin|permission)))|->\s*(authorize|can)(?=\s*\()/gi;
const ruby = /(?:^[ \t]*)(before_action[ \t]+:(?:authenticate|require|authorize)\w*[!?]?|authorize[!]?(?=[ \t(]))/gm;
/** Laravel names its middleware in a string, so this one is searched with strings kept. */
const middlewareString = /(?<![\w$])(middleware)\s*\(\s*\[?\s*['"](?:auth|can:|role:|permission:|verified)/g;
const controller = /(?:@(?:RestController|Controller)(?![\w$])|\[ApiController\])/;

const searched = /\.(?:ts|tsx|js|jsx|mjs|cjs|go|py|java|kt|cs|php|rb|rs)$/;
const testFile = /(?:^|\/)(?:tests?|__tests__|spec|[^/]*\.Tests?)\/|[._](?:spec|test)\.\w+$|Tests?\.(?:java|kt|cs)$/;
const sourceFiles = (files: ProjectFile[]) => files.filter(f => searched.test(f.file) && !testFile.test(f.file));

export interface Protection { file: string; line: number; name: string; text: string; linked: boolean }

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
    const mask = blank(source, false); const kept = blank(source, true); const live = code(source).split('\n');
    const starts = [0]; for (let i = 0; i < mask.length; i++) if (mask[i] === '\n') starts.push(i + 1);
    const lineAt = (offset: number) => { let low = 0, high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid]! <= offset) low = mid; else high = mid - 1; } return low + 1; };
    const found = new Map<number, Protection>();
    const add = (name: string, start: number, nameEnd: number, assignment = false) => {
      const line = lineAt(start);
      if (!live[line - 1]?.trim() || found.has(nameEnd)) return;
      let end = nameEnd;
      if (assignment) { const stop = mask.indexOf('\n', nameEnd); end = stop < 0 ? mask.length : stop; const open = mask.slice(nameEnd, end).search(/[([]/); if (open >= 0 && !/[)\]]/.test(mask.slice(nameEnd, end))) { const close = mask.slice(end).search(/[)\]]/); if (close >= 0) end += close + 1; } }
      else if (/^\s*\(/.test(mask.slice(nameEnd))) end = closing(mask, mask.indexOf('(', nameEnd));
      const text = kept.slice(start, end).replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\s+/g, (_, string: string | undefined) => string ?? '');
      const linked = (declared.get(source.file) ?? []).some(d => d.expression.includes(name) && d.line <= line && within(mask, starts[d.line - 1] ?? 0, start));
      found.set(nameEnd, { file: source.file, line, name, text, linked });
    };
    for (const m of mask.matchAll(annotations)) add(m[1]!, m.index, m.index + m[0].length);
    for (const m of mask.matchAll(names)) {
      const before = mask.slice(Math.max(0, m.index - 80), m.index); const after = mask.slice(m.index + m[0].length, m.index + m[0].length + 40);
      // A definition, an assignment to the name or a type member is not a use.
      if (/(?:function|def|func|fn|const|let|var|class|interface|type)\s+$/.test(before) || /^\s*(?:=(?![=>])|\??:(?!:))/.test(after)) continue;
      const chain = /(?:[\w$]+(?:\.|::))*$/.exec(before)![0];
      add(m[1]!, m.index - chain.length, m.index + m[0].length);
    }
    for (const m of mask.matchAll(assigned)) add(m[1]!, m.index, m.index + m[0].length, true);
    for (const m of mask.matchAll(calls)) add(m[1] ?? m[2]!, m.index, m.index + m[0].length);
    if (source.file.endsWith('.rb')) for (const m of mask.matchAll(ruby)) add(m[1]!.split(/[ \t]/)[0]!, m.index + m[0].length - m[1]!.length, m.index + m[0].length);
    if (source.file.endsWith('.php')) for (const m of kept.matchAll(middlewareString)) add('middleware', m.index, m.index + m[1]!.length);
    return [...found.values()];
  });
}

/** Protections no read route carries that the head no longer has, as written. */
export function removedProtections(base: Protection[], head: Protection[]): Protection[] {
  const group = (items: Protection[]) => items.reduce((map, p) => { const key = JSON.stringify([p.file, p.name, p.text]); map.set(key, [...(map.get(key) ?? []), p]); return map; }, new Map<string, Protection[]>());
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
    ...sourceFiles(files).filter(f => /\.(?:ts|js|java|kt|cs)$/.test(f.file) && !routed.has(f.file) && controller.test(code(f))).map(f => ({ file: f.file, kind: 'controller' as const, line: 1 })),
  ];
}

import { redact } from './redact.js';
import type { ProjectFile } from './detection.js';

/** Names that switch a check off. Projects can add their own in `.cress.json`; nothing removes these. */
export const DEFAULT_OPT_OUTS = ['Public', 'AllowAnonymous', 'permitAll', 'PermitAll', 'csrf_exempt', 'SkipAuth', 'IsPublic'];

export interface OptOut { file: string; name: string; line: string; context: string }

const manifest = /(?:\.json|\.toml|\.xml|\.mod|\.txt|\.csproj|\.gradle(?:\.kts)?|Pipfile|Gemfile)$/;
const hashComments = /\.(?:py|rb|php)$/;
const keepLines = (text: string) => text.replace(/[^\n]/g, '');

/** Source without comments, strings and imports, so only code that can act is searched. Line numbers survive. */
function strip({ file, content }: ProjectFile): string {
  const hash = hashComments.test(file) ? '|#(?!\\[)[^\\n]*' : '';
  const noise = new RegExp(`"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`|/\\*[\\s\\S]*?\\*/|//[^\\n]*${hash}`, 'g');
  return content.replace(noise, keepLines);
}
export function code(source: ProjectFile): string {
  return strip(source)
    .replace(/^[ \t]*(?:import\s[^;()]*?\sfrom\b|from\s+[\w.]+\s+import\s*\([^)]*\)|(?:import|from|using|use|package)\b)[^\n]*/gm, keepLines);
}

const decoratorOnly = /^(?:@[\w.]+(?:\([^{]*\))?|\[[^\]]*\]|#\[.*\])$/;
/** A call that says what a chain applies to: walking back stops once it is included. */
const subject = /^(?:\w*[Mm]atchers?|anyRequest|anyExchange|pathMatchers|Map[A-Z]\w*|route|path)$/;

/** The same text with comments blanked, and strings too unless kept. Offsets and lines do not move. */
export function blank({ file, content }: ProjectFile, keepStrings: boolean): string {
  const hash = hashComments.test(file) ? '|#(?!\\[)[^\\n]*' : '';
  const noise = new RegExp(`("""[\\s\\S]*?"""|'''[\\s\\S]*?'''|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|/\\*[\\s\\S]*?\\*/|//[^\\n]*${hash}`, 'g');
  const spaces = (text: string) => text.replace(/[^\n]/g, ' ');
  return content.replace(noise, (match, string: string | undefined) => string !== undefined && keepStrings ? match : spaces(match));
}
/** The index just after the parenthesis that closes the one at `open`. */
export function closing(mask: string, open: number): number {
  for (let i = open, depth = 0; i < mask.length; i++) {
    if (mask[i] === '(') depth++;
    else if (mask[i] === ')' && --depth === 0) return i + 1;
  }
  return mask.length;
}
/** Where the chain feeding the call whose dot ends at `dot` starts, up to the call that names its subject. */
function chainStart(mask: string, dot: number): number {
  let at = dot;
  while (at >= 0 && mask[at] === '.') {
    let i = at - 1;
    while (i >= 0 && /\s/.test(mask[i]!)) i--;
    if (mask[i] === ')') for (let depth = 0; i >= 0; i--) {
      if (mask[i] === ')') depth++;
      else if (mask[i] === '(' && --depth === 0) { i--; break; }
    }
    let start = i;
    while (start >= 0 && /[\w$]/.test(mask[start]!)) start--;
    const name = mask.slice(start + 1, i + 1);
    at = start;
    while (at >= 0 && /\s/.test(mask[at]!)) at--;
    if (subject.test(name) || mask[at] !== '.') return start + 1;
  }
  return at + 1;
}

/** Every use of an opt-out name, with the line it sits on and the declaration it applies to. */
export function findOptOuts(files: ProjectFile[], names: string[]): OptOut[] {
  return files.filter(f => !manifest.test(f.file)).flatMap(source => {
    const mask = blank(source, false); const written = blank(source, true);
    // An opt-out imported under another name is used under that name: the import counts, and so does each use.
    const aliases = [...mask.matchAll(new RegExp(`(?<![\\w$])(?:${names.join('|')})\\s+as\\s+([A-Za-z_$][\\w$]*)`, 'g'))];
    const word = new RegExp(`(?<![\\w$])(?:${[...names, ...aliases.map(a => a[1]!.replaceAll('$', '\\$'))].join('|')})(?![\\w$])`, 'g');
    const searched = code(source).split('\n'); const lines = source.content.split('\n').map(l => l.trim());
    let offset = 0;
    return mask.split('\n').flatMap((masked, index) => {
      const start = offset; offset += masked.length + 1;
      const kept = searched[index] ?? '';
      return [...masked.matchAll(word)].flatMap(match => {
        const imported = !kept.trim();
        if (imported && !/^\s+as\s+[A-Za-z_$]/.test(masked.slice(match.index + match[0].length))) return [];
        const at = start + match.index;
        let before = at - 1;
        while (before >= 0 && /\s/.test(mask[before]!)) before--;
        if (mask[before] === '.' && !imported) {
          // A chained call means what the chain before it says; comments and other rules are not part of it.
          let end = at + match[0].length;
          if (/^\s*\(/.test(mask.slice(end))) end = closing(mask, mask.indexOf('(', end));
          const compact = (from: number, to: number) => written.slice(from, to).replace(/\s+/g, '');
          return [{ file: source.file, name: match[0], line: compact(at, end), context: compact(chainStart(mask, before), before) }];
        }
        const line = lines[index] ?? '';
        const next = decoratorOnly.test(line) ? lines.slice(index + 1).find(l => l && !decoratorOnly.test(l)) ?? '' : '';
        return [{ file: source.file, name: match[0], line, context: next.split('{')[0]!.trim() }];
      });
    });
  });
}

/** Spring filter-chain requirements. Cress does not read matchers as declarations, so losing one is found here. */
const REQUIREMENTS = ['authenticated', 'fullyAuthenticated', 'denyAll', 'hasRole', 'hasAnyRole', 'hasAuthority', 'hasAnyAuthority'];
export function removedRequirements(before: ProjectFile[], after: ProjectFile[]): OptOut[] {
  const jvm = (files: ProjectFile[]) => files.filter(f => /\.(?:java|kt)$/.test(f.file));
  return addedOptOuts(jvm(after), jvm(before), REQUIREMENTS);
}

/** Opt-outs the head has and the base did not. Compared as written; reported redacted. */
export function addedOptOuts(before: ProjectFile[], after: ProjectFile[], names: string[]): OptOut[] {
  const key = (o: OptOut) => JSON.stringify([o.file, o.name, o.line, o.context]);
  const available = new Map<string, number>();
  for (const item of findOptOuts(before, names)) available.set(key(item), (available.get(key(item)) ?? 0) + 1);
  return findOptOuts(after, names)
    .filter(item => { const left = available.get(key(item)) ?? 0; if (left) available.set(key(item), left - 1); return !left; })
    .map(item => ({ ...item, line: redact(item.line), context: redact(item.context) }));
}

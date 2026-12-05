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
function code(source: ProjectFile): string {
  return strip(source)
    .replace(/^[ \t]*(?:import\s[^;()]*?\sfrom\b|from\s+[\w.]+\s+import\s*\([^)]*\)|(?:import|from|using|use|package)\b)[^\n]*/gm, keepLines);
}

const decoratorOnly = /^(?:@[\w.]+(?:\([^{]*\))?|\[[^\]]*\]|#\[.*\])$/;

/** Every use of an opt-out name, with the line it sits on and the declaration it applies to. */
export function findOptOuts(files: ProjectFile[], names: string[]): OptOut[] {
  // An opt-out imported under another name is used under that name, so the import itself counts.
  const renamed = new RegExp(`(?<![\\w$])(?:${names.join('|')})(?=\\s+as\\s+[A-Za-z_$])`, 'g');
  const word = new RegExp(`(?<![\\w$])(?:${names.join('|')})(?![\\w$])`, 'g');
  return files.filter(f => !manifest.test(f.file)).flatMap(source => {
    const lines = source.content.split('\n').map(l => l.trim());
    const whole = strip(source).split('\n');
    return code(source).split('\n').flatMap((kept, index) => [...kept.matchAll(word), ...(kept.trim() ? [] : (whole[index] ?? '').matchAll(renamed))].map(match => {
      const line = lines[index] ?? '';
      const next = decoratorOnly.test(line) ? lines.slice(index + 1).find(l => l && !decoratorOnly.test(l)) ?? '' : '';
      // A chained call means what the statement before it says, so a matcher on an earlier line counts.
      const statement: string[] = [];
      if (/^[.)]/.test(line)) for (let i = index - 1; i >= 0 && statement.length < 20 && !/[;{}]$/.test(lines[i]!); i--) statement.unshift(lines[i]!);
      return { file: source.file, name: match[0], line, context: statement.length ? statement.join(' ') : next.split('{')[0]!.trim() };
    }));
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

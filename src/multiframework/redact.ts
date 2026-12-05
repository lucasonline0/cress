/**
 * Declarations are source text, and source text can hold passwords and keys. Every literal is replaced
 * unless it is a short identifier passed directly, alone or in one array, to a call listed here.
 * Nothing derived from a replaced value is kept. When in doubt, redact.
 */
export const REDACTED = '‹redacted›';

/** Exact names only: a function that merely mentions "role" is not listed. */
const roleCalls = new Set([
  'Roles', 'roles', 'RolesAllowed', 'Secured', 'hasRole', 'hasAnyRole', 'hasAuthority', 'hasAnyAuthority',
  'requireRole', 'requireRoles', 'requiresRole', 'checkRole', 'RequireRole', 'RequireRoles', 'require_role', 'require_roles', 'has_role',
  'authorize', 'authorizeRoles', 'requirePermission', 'requirePermissions', 'requiresPermission', 'checkPermission', 'hasPermission',
  'RequirePermission', 'RequirePermissions', 'require_permission', 'require_permissions', 'has_permission', 'permission_required', 'Permissions',
  'Scopes', 'requireScopes', 'requiredScopes', 'RequireAuthorization', 'middleware', 'can',
]);
const roleName = /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/;
/** Identifier-shaped values that still read like a key or token. */
const keyShaped = /^(?:sk|pk|rk|ghp|gho|github_pat|xox[a-z]|AKIA|eyJ)[_\-A-Z0-9]|(?=[A-Za-z0-9]*[0-9])(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{16,}/;

const token = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$|%[qQwWiI]?(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\})|%[qQwWiI](?:\|[^|\n]*\||![^!\n]*!|<[^>\n]*>|\^[^^\n]*\^|\/[^/\n]*\/)|[rRbBuUfF]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|[A-Za-z_$@][\w$]*|\d[\d_.]*|["'`][\s\S]*$|[\s\S]/g;

/** Syntax the tokenizer cannot follow, where a literal could pass for code: regexes, comments, heredocs, raw and verbatim strings. */
function unreadable(tokens: string[]): boolean {
  return tokens.some((part, i) => {
    const next = tokens[i + 1] ?? '';
    if (part === '/' || (part === '#' && next !== '[') || (part === '<' && next === '<') || /^["'`]/.test(part) && (part.length < 2 || part.at(-1) !== part[0])) return true;
    if (/^[@$]+$/.test(part) && /^[@$"']/.test(next)) return true;
    // A raw string does not escape its quote, so these may have been split in the wrong place.
    return (/^[rRbB]{1,2}["']/.test(part) && /[rR]/.test(part.slice(0, 2)) || part.startsWith('`')) && /\\["'`]/.test(part);
  });
}

export function redact(expression: string): string {
  const all = expression.match(token) ?? [];
  if (unreadable(all)) {
    const callee = /^@?[A-Za-z_$][\w$.]*(?=\()/.exec(expression)?.[0];
    return callee ? `${callee}(${REDACTED})` : REDACTED;
  }
  let output = ''; let previous = ''; let word = '';
  /** One entry per open bracket: the callee for "(", or the bracket itself. */
  const open: string[] = [];
  const tokens = all;
  for (let i = 0; i < tokens.length; i++) {
    const part = tokens[i]!;
    if (part.startsWith('/*') || part.startsWith('//')) continue;
    if (part.startsWith('%') && part.length > 1) { output += `${part.slice(0, /[A-Za-z]/.test(part[1]!) ? 3 : 2)}${REDACTED}${part.slice(-1)}`; previous = part; continue; }
    const quoted = /^([rRbBuUfF]{0,2})("""|'''|"|'|`)([\s\S]*)$/.exec(part);
    if (quoted) {
      const [, prefix = '', quote = '"', rest = ''] = quoted;
      const closed = rest.endsWith(quote);
      const value = closed ? rest.slice(0, -quote.length) : rest;
      const next = tokens.slice(i + 1).find(t => t.trim() && !t.startsWith('/*')) ?? '';
      const top = open.at(-1); const outer = open.at(-2);
      const direct = top === '[' ? outer !== undefined && roleCalls.has(outer) : top !== undefined && roleCalls.has(top);
      const alone = /^[([,]$/.test(previous) && /^[,)\]]$/.test(next);
      const keep = closed && !prefix && quote !== '`' && direct && alone && roleName.test(value) && !keyShaped.test(value);
      output += keep ? part : `${prefix}${quote}${REDACTED}${closed ? quote : ''}`;
      previous = part; continue;
    }
    if (/^\d/.test(part) && part.replace(/\D/g, '').length >= 4) { output += REDACTED; previous = part; continue; }
    if (part === '(') open.push(/^[A-Za-z_$@]/.test(previous) ? word.replace(/^@/, '') : '(');
    else if (part === '[' || part === '{') open.push(part);
    else if (part === ')' || part === ']' || part === '}') open.pop();
    if (/^[A-Za-z_$@]/.test(part)) word = part;
    output += part;
    if (part.trim()) previous = part;
  }
  return output;
}

/** A role value already taken out of its quotes. */
export const redactRole = (value: string): string => redact(`Roles('${value.replace(/['\\]/g, '\\$&')}')`) === `Roles('${value}')` ? value : REDACTED;

const originals = new WeakMap<object, string>();
/** Replace the expression of a declaration, remembering the original in memory only. */
export function seal<T extends { expression: string | null }>(declaration: T): T {
  if (declaration.expression === null) return declaration;
  const sealed = { ...declaration, expression: redact(declaration.expression) };
  originals.set(sealed, originals.get(declaration) ?? declaration.expression);
  return sealed;
}
/** The expression as written, for in-memory comparison only. Never print or store the result. */
export const written = (declaration: { expression: string | null }): string | null => originals.get(declaration) ?? declaration.expression;

import csharp from '@ast-grep/lang-csharp';
import go from '@ast-grep/lang-go';
import java from '@ast-grep/lang-java';
import php from '@ast-grep/lang-php';
import python from '@ast-grep/lang-python';
import ruby from '@ast-grep/lang-ruby';
import rust from '@ast-grep/lang-rust';
import { parse, registerDynamicLanguage, type SgNode } from '@ast-grep/napi';

// ast-grep accepts dynamic languages once per process, so every grammar is registered here.
registerDynamicLanguage({ csharp, go, java, php, python, ruby, rust });

export type Node = SgNode;
export type Language = 'csharp' | 'go' | 'java' | 'php' | 'python' | 'ruby' | 'rust' | 'TypeScript' | 'Tsx' | 'JavaScript';
export function parseSource(language: Language, content: string): Node { return parse(language, content).root(); }
export function kids(node: Node): Node[] { return node.children().filter(child => child.isNamed() && !String(child.kind()).includes('comment')); }
export function kid(node: Node, ...kinds: string[]): Node | undefined { return node.children().find(child => kinds.includes(String(child.kind()))); }
export function all(node: Node, kind: string): Node[] { return node.findAll({ rule: { kind } }); }
export function line(node: Node): number { return node.range().start.line + 1; }
export function field(node: Node, name: string): Node | undefined { return node.field(name) ?? undefined; }
/** A string literal with no interpolation, or null. */
export function literal(node: Node | undefined): string | null {
  if (!node) return null;
  const text = node.text();
  const match = text.match(/^[rbu@]*("""|'''|"|'|`)([\s\S]*)\1$/i);
  if (!match || (match[1] === '`' && match[2]!.includes('${'))) return null;
  if (/^f/i.test(text) || node.children().some(child => String(child.kind()).includes('interpolation'))) return null;
  return match[2]!;
}
export function short(text: string): string {
  const flat = text.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, '$1').replace(/\s+/g, ' ').trim();
  return flat.length > 160 ? `${flat.slice(0, 157)}…` : flat;
}

const authWords = /(auth|permi|role|session|guard|access|acess|exigir|autoriz|autentic|sess[aã]o|jwt|token|polic|login|logged|ability|current_?user|principal|acl\b|forbid|unauthor|protect|secure|verify|tenant|owner|admin)/i;
const authPrefixes = /(?:^|[.:>])(?:can|cannot|require|requires|ensure|check|assert|verificar|validar|exigir|garantir|pode)(?:[A-Z_][\w]*)?[?!]?$/;
/** Whether a whole declaration expression mentions authorization. Naming evidence only. */
export function readsAsAuthorization(expression: string): boolean { return authWords.test(expression); }
/** Whether a callee or declaration name reads like an authorization check. Naming evidence only. */
export function looksLikeCheck(callee: string): boolean {
  // In a chain such as `db.select({ role }).from(x).where` only the final name describes the call.
  const name = /[([{`]/.test(callee) ? callee.slice(callee.lastIndexOf('.') + 1) : callee;
  if (/(?:^|[.:>])(?:require|assert)$/.test(name)) return false;
  return authWords.test(name) || authPrefixes.test(name);
}

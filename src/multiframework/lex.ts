/**
 * One linear pass over a source file: `mask` has comments, strings and regex literals blanked, `kept`
 * only comments. Offsets and lines do not move. An opening with no end is read as ordinary text.
 */
export function lex(file: string, content: string): { mask: string; kept: string } {
  const mask = content.split(''); const kept = content.split('');
  const hash = /\.(?:py|rb|php)$/.test(file); const javascript = /\.(?:[mc]?[jt]sx?)$/.test(file);
  const rust = file.endsWith('.rs'); const go = file.endsWith('.go'); const jsx = /\.[jt]sx$/.test(file); const cComments = !/\.(?:py|rb)$/.test(file); const triple = /\.(?:py|java|kt)$/.test(file);
  const blankOut = (target: string[], from: number, to: number) => { for (let i = from; i < to; i++) if (target[i] !== '\n') target[i] = ' '; };
  /** Where a search already failed, so that it is not repeated: this keeps the pass linear. */
  const hopeless = new Map<string, number>();
  const closing = (quote: string, from: number, oneLine: boolean): number => {
    if (from < (hopeless.get(quote) ?? 0)) return -1;
    let i = from;
    for (; i < content.length; i++) {
      if (content[i] === '\\' && !(go && quote === '`')) { i++; continue; }
      if (oneLine && content[i] === '\n') break;
      if (content.startsWith(quote, i)) return i + quote.length;
    }
    hopeless.set(quote, i); return -1;
  };
  /** A template literal, whose `${}` may hold strings and further templates. */
  const template = (from: number): number => {
    if (from < (hopeless.get('${') ?? 0)) return -1;
    const open: string[] = ['`'];
    let i = from + 1;
    for (; i < content.length && open.length < 50; i++) {
      const c = content[i]!; const top = open.at(-1);
      if (c === '\\') i++;
      else if (top === '`') { if (c === '`') { open.pop(); if (!open.length) return i + 1; } else if (c === '$' && content[i + 1] === '{') { open.push('{'); i++; } }
      else if (c === '`' || c === '{') open.push(c);
      else if (c === '}') open.pop();
      else if (c === '"' || c === "'") { const end = closing(c, i + 1, true); if (end >= 0) i = end - 1; }
    }
    hopeless.set('${', i); return -1;
  };
  let previous = '';
  for (let i = 0; i < content.length; i++) {
    const c = content[i]!; const next = content[i + 1];
    if ((c === '/' && next === '/' && !(hash && !file.endsWith('.php'))) || (c === '#' && hash && next !== '[')) {
      const end = content.indexOf('\n', i); const stop = end < 0 ? content.length : end;
      blankOut(mask, i, stop); blankOut(kept, i, stop); i = stop - 1; continue;
    }
    // In JSX text `/admin/*` is a path, not a comment.
    if (cComments && c === '/' && next === '*' && !(jsx && /[\w/]/.test(content[i - 1] ?? ''))) {
      const found = hopeless.has('*/') ? -1 : content.indexOf('*/', i + 2);
      if (found >= 0) { blankOut(mask, i, found + 2); blankOut(kept, i, found + 2); i = found + 1; continue; }
      hopeless.set('*/', content.length);
    }
    if (rust && c === "'" && /^'[A-Za-z_]\w*(?![\w'])/.test(content.slice(i, i + 80))) continue;
    if (c === '"' || c === "'" || c === '`') {
      const long = triple && content.startsWith(c.repeat(3), i);
      const end = long ? closing(c.repeat(3), i + 3, false) : javascript && c === '`' ? template(i) : closing(c, i + 1, c !== '`');
      if (end >= 0) { blankOut(mask, i, end); i = end - 1; previous = c; continue; }
    }
    if (javascript && c === '/' && next !== '*' && (previous === '' || '=(,:!&|?{};['.includes(previous) || /(?:=>|(?<![\w$.])(?:return|typeof|case|yield|await))\s*$/.test(content.slice(Math.max(0, i - 12), i)))) {
      let end = -1;
      for (let j = i + 1, group = false; j < Math.min(content.length, i + 300) && content[j] !== '\n'; j++) {
        if (content[j] === '\\') j++; else if (content[j] === '[') group = true; else if (content[j] === ']') group = false; else if (content[j] === '/' && !group) { end = j + 1; break; }
      }
      if (end >= 0) { blankOut(mask, i, end); i = end - 1; previous = '/'; continue; }
    }
    if (!/\s/.test(c)) previous = c;
  }
  return { mask: mask.join(''), kept: kept.join('') };
}

/** Each opening bracket's partner, found once for the whole file. */
export function brackets(mask: string): Map<number, number> {
  const pairs = new Map<number, number>(); const open: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i]!;
    if (c === '(' || c === '[' || c === '{') open.push(i);
    else if ((c === ')' || c === ']' || c === '}') && open.length) pairs.set(open.pop()!, i);
  }
  return pairs;
}

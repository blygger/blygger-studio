// The blockquote button's edit (0.80.0). Its own module, not format-shortcuts.ts,
// because the formatting oracles rebuild the app against main's copy of that
// file as their baseline: a new export there breaks every baseline build.
import MarkdownIt from 'markdown-it';
import type { FormatEdit } from './format-shortcuts.ts';

function inFence(text: string, at: number) {
  const prefix = text.slice(0, at);
  const line = prefix.split(/\r\n?|\n/).length - 1;
  // Complete the prefix so an open fence includes an empty EOF line.
  return new MarkdownIt({ html: false }).parse(prefix + '\n\n', {})
    .some(token => token.type === 'fence' && token.map !== null && token.map[1] > line);
}

/**
 * A plain blockquote: `> ` before each selected line, or before the caret's
 * line; pressed on lines that are all quoted, it takes one level off. This is
 * ordinary quoting, not a transclusion: the quote is always its own block, a
 * blank line above and below, because `>` lines directly under a `![[id]]`
 * line would attach to it as a verified partial quote (§10.1), and a line
 * directly after would run into the quote as a lazy continuation. Blank lines
 * inside the selection become `>` so the passage stays one quote. Refused
 * (null) inside a fenced code block, where `>` is literal.
 */
export function blockquoteEdit(text: string, from: number, to: number): FormatEdit | null {
  if (inFence(text, from)) return null;
  const start = text.lastIndexOf('\n', from - 1) + 1;
  const stop = to > from && text[to - 1] === '\n' ? to - 1 : to;
  const endAt = text.indexOf('\n', stop);
  const end = endAt < 0 ? text.length : endAt;
  const lines = text.slice(start, end).split('\n');
  const QUOTED = /^( {0,3})> ?/;
  if (lines.some((line) => line.trim()) && lines.every((line) => !line.trim() || QUOTED.test(line))) {
    const body = lines.map((line) => line.replace(QUOTED, '$1')).join('\n');
    return { from: start, to: end, insert: body, start, end: start + body.length };
  }
  const body = lines.length === 1 && !lines[0].trim() ? '> ' : lines.map((line) => (line.trim() ? `> ${line}` : '>')).join('\n');
  const above = start > 0 ? text.slice(text.lastIndexOf('\n', start - 2) + 1, start - 1) : '';
  const below = end < text.length ? text.slice(end + 1, (text.indexOf('\n', end + 1) + 1 || text.length + 1) - 1) : '';
  const lead = above.trim() ? '\n' : '';
  const tail = below.trim() ? '\n' : '';
  const at = start + lead.length;
  return body === '> '
    ? { from: start, to: end, insert: lead + body + tail, start: at + 2, end: at + 2 }
    : { from: start, to: end, insert: lead + body + tail, start: at, end: at + body.length };
}

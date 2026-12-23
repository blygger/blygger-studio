/** This oracle owns how an `impyrt` scope names its sources, checked on the scope
 * `parseScopes(text)` returns for one scope. It owns how parseScopes reads an
 * impyrt scope: `src/tk.ts#readImpyrt` and `#namedSources`.
 *
 * ```ts
 * parseScopes('[TK]impyrt=pasted[/TK]')                                // → imported, no model, names nothing, output "pasted"
 * parseScopes('[TK]impyrt claude ![[id]] [a page](https://x/?q=1)=t[/TK]') // → imported, model "claude", names id then the page
 * parseScopes('[TK]impyrt ![[id]] ![[id | again]][=]t[/TK]')            // → imported, no model, names id once
 * parseScopes('[TK]impyrt claude stray=t[/TK]')                         // → not imported: a scope never generated
 * ```
 *
 * Text generated elsewhere names what it drew on in the instruction slot, after
 * the keyword and an optional model (decision #125). Where does the slot end?
 * The inline spelling has always ended it at the first `=`, so pasted text may
 * hold `=` freely; a web page's address may hold one too, so a named source is
 * read whole and the `=` after the last one ends the slot. A model is the one
 * word before the first source; a source in its place is a source, not a model.
 *
 * Three parts decide a parse: the keyword with its optional model, the named
 * sources, and the pasted text. A named source is an item directive, with or
 * without a label, or a markdown link to an http(s) page.
 *
 * Law "names in the slot": for every impyrt scope written in either spelling,
 * with or without a model, naming any sequence of items and pages, the scope is
 * imported, carries the model as written, names each item and page once in the
 * order of its first naming, and its output is the pasted text exactly; a scope
 * that names nothing is the impyrt scope it was before. A word in the slot that
 * is neither a model in first place nor a source leaves the scope an ordinary
 * scope that was never generated, as before. Authority: decision #125
 * (blygger-spec v0.4-plan §33.4); Decision by Venkat Rao (GitHub vgururao),
 * 2026-12-22: laws 1–6 of studio#211 adopted.
 *
 * How the oracle knows: histories are the parts themselves, and the driver
 * writes them into a scope; the model reads the parts, never the text. Pasted
 * text is drawn from an alphabet that holds `=`, `!`, `[`, `(` and newlines but
 * no `]`, so it can never spell a TK token. Limits: one scope per text, no
 * surrounding prose; sources are separated by spaces or tabs; whether a named
 * source resolves is the saving oracle's concern.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { parseScopes } from '../src/tk.ts';

const IDS = ['0abcdefghjkmnpqrstvwxyz123', '1bcdefghjkmnpqrstvwxyz2345', '2cdefghjkmnpqrstvwxyz34567'] as const;
const PAGES = ['https://example.net/a', 'https://example.org/p?q=1&r=two', 'http://example.com/x_y'] as const;
type Name = { kind: 'item'; id: typeof IDS[number]; label: string | null } | { kind: 'page'; url: typeof PAGES[number]; label: string };
type History = { spelling: 'inline' | 'eq'; model: string | null; names: Name[]; gap: ' ' | '\t'; stray: boolean; text: string };

const name: fc.Arbitrary<Name> = fc.oneof(
  fc.record({ kind: fc.constant('item' as const), id: fc.constantFrom(...IDS), label: fc.constantFrom(null, 'again', 'a = b', 'that one') }),
  fc.record({ kind: fc.constant('page' as const), url: fc.constantFrom(...PAGES), label: fc.constantFrom('a page', 'p', 'the = source') }),
);
const arbitrary: fc.Arbitrary<History> = fc.record({
  spelling: fc.constantFrom('inline' as const, 'eq' as const),
  model: fc.constantFrom(null, 'claude', 'gpt-5.1', 'llama3.1-8b', 'q'),
  names: fc.array(name, { maxLength: 4 }),
  gap: fc.constantFrom(' ' as const, '\t' as const),
  stray: fc.boolean(),
  text: fc.string({ unit: fc.constantFrom(...'abc xyz=!([/:.\n'), minLength: 1, maxLength: 24 }),
});

/** The instruction slot as written: keyword, model, a stray word after the first word, sources. */
function slot(history: History): string {
  const ref = (n: Name) => n.kind === 'item' ? `![[${n.id}${n.label === null ? '' : ` | ${n.label}`}]]` : `[${n.label}](${n.url})`;
  const words = [...(history.model === null ? [] : [history.model]), ...history.names.map(ref)];
  // In first place any plain word is a model, so a stray word follows the first.
  if (strays(history)) words.splice(1, 0, 'stray');
  return ['impyrt', ...words].join(history.gap);
}
const separator = (history: History) => history.spelling === 'inline' ? '=' : '[=]';
/** The scope as an author or a client writes it. */
const write = (history: History) => `[TK]${slot(history)}${separator(history)}${history.text}[/TK]`;

/** A stray word needs a first word to follow. */
const strays = (h: History) => h.stray && (h.model !== null || h.names.length > 0);

// Each item or page once, at its first naming; a label is the author's and names nothing.
// The scope spans the whole text, alone in it, so it is a block. Its output, when it
// has one, is the pasted text, starting right after the separator.
function model(history: History) {
  const length = write(history).length, textAt = length - '[/TK]'.length - history.text.length;
  const span = { start: 0, end: length, block: true };
  const ids = [...new Set(history.names.flatMap((n) => n.kind === 'item' ? [n.id] : []))];
  // A stray word: an ordinary scope, whose sources are the items its instruction names
  // (decision #60). Inline, the whole inside is its instruction and it was never
  // generated; with [=], its instruction is the slot.
  if (strays(history)) return history.spelling === 'inline'
    ? { ...span, instruction: `${slot(history)}=${history.text}`.trim(), output: null, outputStart: null, sourceIds: ids, imported: null }
    : { ...span, instruction: slot(history), output: history.text, outputStart: textAt, sourceIds: ids, imported: null };
  const named: ({ id: string } | { url: string })[] = [];
  for (const n of history.names) {
    const key = n.kind === 'item' ? { id: n.id } : { url: n.url };
    if (!named.some((seen) => JSON.stringify(seen) === JSON.stringify(key))) named.push(key);
  }
  return { ...span, instruction: 'impyrt', output: history.text, outputStart: textAt, sourceIds: [], imported: { ...(history.model === null ? {} : { model: history.model }), named } };
}

const states = ['inline, model and sources', 'eq, sources without model', 'names nothing', 'repeated source', 'stray word'];
const base: History = { spelling: 'inline', model: 'claude', names: [], gap: ' ', stray: false, text: 'abc = xyz' };
oracleProperty({
  id: 'impyrt-grammar',
  owns: ['src/tk.ts#readImpyrt', 'src/tk.ts#namedSources'],
  law: {
    statement: 'For every impyrt scope written in either spelling, with or without a model, naming any sequence of items and pages, the scope is imported, carries the model as written, names each item and page once in the order of its first naming, and its output is the pasted text exactly; a scope that names nothing is the impyrt scope it was before, and a word in the slot that is neither a first-place model nor a source leaves an ordinary scope that was never generated.',
    authority: 'Decision #125 (blygger-spec docs/v0.4-plan.md §33.4); Decision by Venkat Rao (GitHub vgururao), 2026-12-22: laws 1–6 of studio#211 adopted.',
    limits: 'One scope per text and no surrounding prose; sources separated by spaces or tabs; three item ids and three pages; resolution is the saving oracle\'s concern.',
  },
  histories: {
    arbitrary, runs: 100, fixedSeeds: [20261222], states,
    constructed: [
      { name: states[0], enters: [states[0]], build: (): History => ({ ...base, names: [{ kind: 'item', id: IDS[0], label: null }, { kind: 'page', url: PAGES[1], label: 'the = source' }] }) },
      { name: states[1], enters: [states[1]], build: (): History => ({ ...base, spelling: 'eq', model: null, gap: '\t', names: [{ kind: 'item', id: IDS[1], label: 'a = b' }] }) },
      { name: states[2], enters: [states[2]], build: (): History => ({ ...base }) },
      { name: states[3], enters: [states[3]], build: (): History => ({ ...base, names: [{ kind: 'item', id: IDS[2], label: null }, { kind: 'page', url: PAGES[0], label: 'p' }, { kind: 'item', id: IDS[2], label: 'again' }] }) },
      { name: states[4], enters: [states[4]], build: (): History => ({ ...base, stray: true, names: [{ kind: 'item', id: IDS[0], label: null }] }) },
    ],
  },
  reached: (h: History) => [
    ...(!strays(h) && h.spelling === 'inline' && h.model !== null && h.names.length ? [states[0]] : []),
    ...(!strays(h) && h.spelling === 'eq' && h.model === null && h.names.length ? [states[1]] : []),
    ...(!strays(h) && !h.names.length ? [states[2]] : []),
    ...(!strays(h) && new Set(h.names.map((n) => n.kind === 'item' ? n.id : n.url)).size < h.names.length ? [states[3]] : []),
    ...(strays(h) ? [states[4]] : []),
  ],
  model,
  // A parse that throws is an observation the check rejects, never a crash of the run.
  driver: (history: History, observe) => {
    try {
      const { scopes, errors } = parseScopes(write(history));
      const scope = scopes[0];
      observe('impyrt scope', {
        scopes: scopes.length,
        errors: errors.length,
        ...(scope ? { start: scope.start, end: scope.end, block: scope.block, instruction: scope.instruction, output: scope.output, outputStart: scope.outputStart, sourceIds: scope.sourceIds, imported: scope.imported ?? null } : {}),
      });
    } catch (error) {
      observe('impyrt scope', { threw: error instanceof Error ? error.name : String(error) });
    }
  },
  check: (_history, trace, expected) => {
    const seen = trace.find((entry) => entry.checkpoint === 'impyrt scope');
    return differs('impyrt scope', 'names in the slot', seen?.value, { scopes: 1, errors: 0, ...expected }) ?? pass;
  },
  calibrations: [
    { name: 'a repeated source named twice', law: 'names in the slot', history: { constructed: states[3] },
      corrupt: (trace) => trace.map((entry) => entry.checkpoint === 'impyrt scope' ? { ...entry, value: { ...(entry.value as object), imported: { model: 'claude', named: [{ id: IDS[2] }, { url: PAGES[0] }, { id: IDS[2] }] } } } : entry) },
    { name: 'a source read as the model', law: 'names in the slot', history: { constructed: states[1] },
      corrupt: (trace) => trace.map((entry) => entry.checkpoint === 'impyrt scope' ? { ...entry, value: { ...(entry.value as object), imported: { model: `![[${IDS[1]}`, named: [] } } } : entry) },
  ],
});

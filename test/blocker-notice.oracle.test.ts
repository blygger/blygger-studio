/**
 * This oracle owns the standard notice's rewrite of a working copy:
 * `withNotices(contentMd, notices, published)` replaces each blocked quote
 * occurrence, and only it, with its notice. It owns
 * `src/blocker-notice.ts#withNotices`.
 *
 * ```ts
 * withNotices('![[A]]\n> one\n\n![[A]]\n> two', [{ id: 'A', occurrence: 1, text: 'N' }], ['A', 'A'])
 * // → '![[A]]\n> one\n\n[TK]impyrt=N[/TK]': the second quote of A goes, the first stays
 * withNotices('```\n![[A]]\n```\n\n![[A]]', [{ id: 'A', occurrence: 0, text: 'N' }], ['A'])
 * // → '```\n![[A]]\n```\n\n[TK]impyrt=N[/TK]': the fenced example is text (§10.1), not occurrence 0
 * withNotices('[TK]say[=]\n![[A]]\n> one\n[/TK]', [{ id: 'A', occurrence: 0, text: 'N' }], ['A'])
 * // → '[TK]say[=]\nN\n[/TK]': inside generated text the notice is plain words, so no scope nests
 * ```
 *
 * Why does the notice name an occurrence rather than an id? A thread can quote
 * two passages from one source. When one passage leaves the source, only that
 * quote is blocked; the other still resolves and stays. Replacing every
 * directive with the blocked id removes words the author still has a right to
 * quote (found by Kyle Mathews on #228). The published version's
 * `transclusions[]` list says which occurrence of the id is blocked; the
 * rewrite finds the same occurrence among the directives a publish resolves.
 *
 * Which directives count? Those a publish resolves: own-line, outside code
 * (§10.1, #54), outside comments to self (publish removes them first), and
 * outside a TK scope's instruction. One inside a scope's output is a real
 * quote (decision #60) and counts; its notice is written as plain words,
 * since the span around it is already disclosed and scopes cannot nest. When
 * the working copy's count of an id differs from the published count, the
 * blocked one cannot be told apart and the rewrite refuses (null).
 *
 * Law "only the blocked occurrences": for every working copy built from prose,
 * plain blockquotes, code fences, indented code, comments to self, generated
 * scopes and directives (labelled or not, indented up to four spaces, with or
 * without an attached passage), and every choice of blocked occurrences, the
 * result is the working copy with exactly the chosen active directives and
 * their attached passages replaced by their notices, every other byte
 * unchanged. Authority: blygger-spec docs/quote-refresh-plan.md §9.3 (b) and
 * §9.6 law 9; spec §10.1 (directives are inert in code, #54; the partial
 * form, #49, #76); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: the
 * quoted words are dropped and the notice is disclosed as generated.
 *
 * How the oracle knows: a history is a list of labelled segments joined by
 * blank lines. Each active directive segment carries its occurrence label,
 * assigned by the generator in document order per source id. The model builds
 * the expected text from the segments and the published list from the active
 * ones; it never parses markdown.
 *
 * Limits: segments are separated by blank lines, so a lazy line crosses into
 * the next segment only inside a passage. That the rewritten thread publishes,
 * including a notice inside a generated span, is the editorial queue oracle's.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { withNotices, type PlacedNotice } from '../src/blocker-notice.ts';

const IDS = ['0aaaaaaaaaaaaaaaaaaaaaaaaa', '1bbbbbbbbbbbbbbbbbbbbbbbbb', '2ccccccccccccccccccccccccc'] as const;
type Directive = { id: number; indent: number; label: boolean; passage: number; lazy: boolean };
type Segment =
  | { kind: 'prose'; text: number }
  | { kind: 'quote' }
  | { kind: 'fence'; id: number }
  | { kind: 'comment'; id: number }
  | { kind: 'instruction'; id: number }
  | { kind: 'directive'; d: Directive }
  | { kind: 'generated'; d: Directive };
/** `blocked` picks, among the active directives in document order, which are blocked (by index into that list). */
type Plan = { segments: Segment[]; blocked: number[] };

const PROSE = ['My own words.', `Inline ![[${IDS[0]}]] is not a directive.`, `A link [[${IDS[1]}]] stays.`, '`![[' + IDS[2] + ']]` in code.'];
// Two sources, so repeated quotes of one source are common.
const directive: fc.Arbitrary<Directive> = fc.record({ id: fc.integer({ min: 0, max: 1 }), indent: fc.integer({ min: 0, max: 4 }), label: fc.boolean(), passage: fc.integer({ min: 0, max: 2 }), lazy: fc.boolean() });
const segment: fc.Arbitrary<Segment> = fc.oneof(
  fc.record({ kind: fc.constant('prose' as const), text: fc.integer({ min: 0, max: PROSE.length - 1 }) }),
  fc.record({ kind: fc.constant('quote' as const) }),
  fc.record({ kind: fc.constant('fence' as const), id: fc.integer({ min: 0, max: 2 }) }),
  fc.record({ kind: fc.constant('comment' as const), id: fc.integer({ min: 0, max: 2 }) }),
  fc.record({ kind: fc.constant('instruction' as const), id: fc.integer({ min: 0, max: 2 }) }),
  { arbitrary: fc.record({ kind: fc.constant('directive' as const), d: directive }), weight: 3 },
  fc.record({ kind: fc.constant('generated' as const), d: directive }),
);
const plans = fc.record({ segments: fc.array(segment, { minLength: 1, maxLength: 7 }), blocked: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { maxLength: 4 }) });

const notice = (k: number) => `Notice ${k}: a quotation stood here.`;
const head = (d: Directive) => `${' '.repeat(d.indent)}![[${IDS[d.id]}${d.label ? ' | the label' : ''}]]`;
const body = (d: Directive) => [head(d), ...Array.from({ length: d.passage }, (_, k) => `> passage line ${k}`), ...(d.passage && d.lazy ? ['lazy continuation'] : [])];
/** A directive publishes as a quote: under four spaces of indent (four after a blank line is indented code). */
const resolves = (d: Directive) => d.indent < 4;

/** One segment's lines as the author wrote them; `replace` swaps an active directive's lines. */
function lines(s: Segment, replace?: string): string[] {
  switch (s.kind) {
    case 'prose': return [PROSE[s.text]];
    case 'quote': return ['> A plain quote of my own.'];
    case 'fence': return ['```', `![[${IDS[s.id]}]]`, '```'];
    case 'comment': return ['/* a note to self:', `![[${IDS[s.id]}]]`, '*/'];
    case 'instruction': return [`[TK]summarize`, `![[${IDS[s.id]}]]`, `[=]Generated summary.[/TK]`];
    case 'directive': return replace !== undefined ? [`[TK]impyrt=${replace}[/TK]`] : body(s.d);
    // Generated text never starts with indent here: a scope's output is its own document.
    case 'generated': return ['[TK]quote it[=]', ...(replace !== undefined ? [replace] : body({ ...s.d, indent: 0 })), '[/TK]'];
  }
}
const text = (plan: Plan) => plan.segments.map(s => lines(s).join('\n')).join('\n\n');

/** The active directives, in document order, each with its segment index and its occurrence of its id. */
function actives(plan: Plan) {
  const seen = new Map<number, number>();
  const out: { segment: number; id: number; occurrence: number }[] = [];
  plan.segments.forEach((s, i) => {
    if ((s.kind === 'directive' && resolves(s.d)) || s.kind === 'generated') {
      const id = s.d.id, occurrence = seen.get(id) ?? 0;
      seen.set(id, occurrence + 1);
      out.push({ segment: i, id, occurrence });
    }
  });
  return out;
}
const chosen = (plan: Plan) => { const a = actives(plan); return plan.blocked.filter(k => k < a.length).map(k => ({ ...a[k], k })); };

/** The expected rewrite, from the segments. */
function model(plan: Plan): string {
  const blocked = new Map(chosen(plan).map(c => [c.segment, notice(c.k)]));
  return plan.segments.map((s, i) => lines(s, blocked.get(i)).join('\n')).join('\n\n');
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const notices: PlacedNotice[] = chosen(plan).map(c => ({ id: IDS[c.id], occurrence: c.occurrence, text: notice(c.k) }));
  observe('rewritten', withNotices(text(plan), notices, actives(plan).map(a => IDS[a.id])));
}

const LAW = 'only the blocked occurrences';
function check(_plan: Plan, trace: readonly Observation[], expected: string) {
  return differs('rewritten', LAW, trace.find(o => o.checkpoint === 'rewritten')?.value, expected) ?? pass;
}

const STATES = [
  'first of two quotes of one source blocked', 'last of two quotes of one source blocked', 'both quotes of one source blocked', 'neither quote of one source blocked',
  'blocked with a passage', 'blocked with a lazy line', 'blocked and labelled', 'blocked and indented below four',
  'blocked inside generated text', 'blocked id also in a fence', 'blocked id also in indented code', 'blocked id also in a comment', 'blocked id also in an instruction',
  'detached plain quote after a blocked one',
];
function reached(plan: Plan) {
  const out = new Set<string>(), a = actives(plan), picked = chosen(plan), at = new Set(picked.map(c => c.segment));
  for (const id of [0, 1]) {
    const mine = a.filter(x => x.id === id);
    if (mine.length < 2) continue;
    const hits = mine.filter(x => at.has(x.segment)).length;
    if (hits === 0) out.add('neither quote of one source blocked');
    else if (hits === mine.length) out.add('both quotes of one source blocked');
    else {
      if (at.has(mine[0].segment)) out.add('first of two quotes of one source blocked');
      if (at.has(mine[mine.length - 1].segment)) out.add('last of two quotes of one source blocked');
    }
  }
  for (const c of picked) {
    const s = plan.segments[c.segment];
    if (s.kind === 'generated') out.add('blocked inside generated text');
    if (s.kind === 'directive') {
      if (s.d.passage) out.add('blocked with a passage');
      if (s.d.passage && s.d.lazy) out.add('blocked with a lazy line');
      if (s.d.label) out.add('blocked and labelled');
      if (s.d.indent > 0) out.add('blocked and indented below four');
      if (plan.segments[c.segment + 1]?.kind === 'quote') out.add('detached plain quote after a blocked one');
    }
    for (const t of plan.segments) {
      if (t.kind === 'fence' && t.id === c.id) out.add('blocked id also in a fence');
      if (t.kind === 'comment' && t.id === c.id) out.add('blocked id also in a comment');
      if (t.kind === 'instruction' && t.id === c.id) out.add('blocked id also in an instruction');
      if (t.kind === 'directive' && !resolves(t.d) && t.d.id === c.id) out.add('blocked id also in indented code');
    }
  }
  return out;
}

const D = (id: number, passage = 1, extra: Partial<Directive> = {}): Directive => ({ id, indent: 0, label: false, passage, lazy: false, ...extra });
const dir = (d: Directive): Segment => ({ kind: 'directive', d });
const constructed = [
  { name: 'two passages of one source, the first blocked', enters: ['first of two quotes of one source blocked', 'blocked with a passage'], build: () => ({ segments: [dir(D(0)), { kind: 'prose' as const, text: 0 }, dir(D(0, 2))], blocked: [0] }) },
  { name: 'two passages of one source, the last blocked, a detached quote after', enters: ['last of two quotes of one source blocked', 'blocked with a lazy line', 'detached plain quote after a blocked one'], build: () => ({ segments: [dir(D(0)), dir(D(0, 2, { lazy: true })), { kind: 'quote' as const }], blocked: [1] }) },
  { name: 'both and neither', enters: ['both quotes of one source blocked', 'neither quote of one source blocked', 'blocked and labelled', 'blocked and indented below four'], build: () => ({ segments: [dir(D(0, 1, { label: true })), dir(D(0, 0, { indent: 2 })), dir(D(1)), dir(D(1))], blocked: [0, 1] }) },
  { name: 'inert copies of the blocked id around a generated quote', enters: ['blocked inside generated text', 'blocked id also in a fence', 'blocked id also in a comment', 'blocked id also in an instruction', 'blocked id also in indented code'], build: () => ({ segments: [{ kind: 'fence' as const, id: 0 }, { kind: 'comment' as const, id: 0 }, { kind: 'instruction' as const, id: 0 }, dir(D(0, 1, { indent: 4 })), { kind: 'generated' as const, d: D(0, 2) }, dir(D(0))], blocked: [0] }) },
];

const replaceRewritten = (trace: readonly Observation[], f: (s: string) => string) => trace.map(o => o.checkpoint === 'rewritten' ? { ...o, value: f(String(o.value)) } : o);
oracleProperty({
  id: 'blocker-notice',
  owns: ['src/blocker-notice.ts#withNotices'],
  law: {
    statement: 'For every working copy built from prose, plain blockquotes, code fences, indented code, comments to self, TK instructions, generated scopes and directives (labelled or not, indented up to four spaces, with or without an attached passage and a lazy line), and every choice of blocked occurrences among the directives a publish resolves, withNotices replaces exactly the chosen directives and their attached passages by their notices (`[TK]impyrt=<notice>[/TK]` in the author\'s text, the plain notice inside generated text) and leaves every other byte unchanged.',
    authority: 'blygger-spec docs/quote-refresh-plan.md §9.3 (b) and §9.6 law 9; spec §10.1 (inert in code, #54; the partial form, #49, #76); decision #60 (a directive in generated output is a quote); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: the quoted words are dropped and the notice is disclosed as generated.',
    limits: 'Segments are separated by blank lines, so a lazy line crosses into the next segment only inside a passage. Publishing the rewritten thread is the editorial queue oracle\'s.',
  },
  histories: { arbitrary: plans, runs: 400, fixedSeeds: [20261207, 20261211], states: STATES, constructed },
  resolve: (plan: Plan) => plan, model, driver, reached, check,
  calibrations: [
    { name: 'the passage left behind', law: LAW, history: { constructed: 'two passages of one source, the last blocked, a detached quote after' }, corrupt: trace => replaceRewritten(trace, s => s.replace('[/TK]', '[/TK]\n> passage line 0')) },
    { name: 'every quote of the blocked source replaced', law: LAW, history: { constructed: 'two passages of one source, the first blocked' }, corrupt: trace => replaceRewritten(trace, s => s.replace(/!\[\[0a+\]\]\n> passage line 0\n> passage line 1/, '[TK]impyrt=x[/TK]')) },
    { name: 'an inert comment changed', law: LAW, history: { constructed: 'inert copies of the blocked id around a generated quote' }, corrupt: trace => replaceRewritten(trace, s => s.replace(`/* a note to self:\n![[${IDS[0]}]]`, '/* a note to self:\n[TK]impyrt=x[/TK]')) },
    { name: 'a detached quotation consumed', law: LAW, history: { constructed: 'two passages of one source, the last blocked, a detached quote after' }, corrupt: trace => replaceRewritten(trace, s => s.replace('\n\n> A plain quote of my own.', '')) },
  ],
});

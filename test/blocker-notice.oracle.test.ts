/**
 * This oracle owns the standard notice's rewrite of a working copy:
 * `withNotices(contentMd, notices)` replaces each blocked quote, and only it,
 * with its notice as a generated span. It owns
 * `src/blocker-notice.ts#withNotices`.
 *
 * ```ts
 * withNotices('![[A]]\n> passage\n\nMy words.', new Map([['A', 'N']]))
 * // → '[TK]impyrt=N[/TK]\n\nMy words.': the directive and its attached passage go, the rest stays
 * withNotices('```\n![[A]]\n```', new Map([['A', 'N']]))
 * // → unchanged: a directive in code is text (§10.1)
 * withNotices('    ![[A]]', new Map([['A', 'N']]))
 * // → unchanged: four spaces make an indented code block
 * ```
 *
 * Why is a line reading `    ![[A]]` left alone when `  ![[A]]` is replaced?
 * After a blank line, four spaces of indent make an indented code block, so
 * the first is code and publishes as text, while two spaces still make a
 * directive. A rewrite that matches the directive's spelling without asking
 * whether it stands in code replaces words the author meant as an example.
 *
 * Three parts make the rewrite. The blocked quote: an own-line directive
 * outside code whose id has a notice. Its passage: the blockquote attached to
 * it (no blank line between), lazy continuation included, which is the
 * partial selection and goes with it. The notice: `[TK]impyrt=…[/TK]`, the
 * disclosed form of generated text (#37), in the directive's place.
 *
 * Law "only the blocked quotes": for every working copy built from prose,
 * plain blockquotes, code fences, indented code and directives (labelled or
 * not, indented up to four spaces, with or without an attached passage), and
 * every set of blocked ids, `withNotices` returns the working copy with each
 * blocked quote and its passage replaced by its notice, and every other line
 * unchanged. Authority: blygger-spec docs/quote-refresh-plan.md §9.3 (b) and
 * §9.6 law 9; spec §10.1 (directives are inert in code, #54; the partial
 * form, #49, #76); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: the
 * quoted words are dropped and the notice is disclosed as generated.
 *
 * How the oracle knows: a history is a list of segments, each one a known
 * kind, joined by blank lines. The model builds the expected text from the
 * segments, replacing each blocked directive segment; it never parses
 * markdown. The driver calls `withNotices` on the joined text.
 *
 * Limits: segments are separated by blank lines, so a lazy line from one
 * segment into the next is generated only inside a passage. That the rewritten
 * thread then publishes is checked by the editorial queue oracle.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { withNotices } from '../src/blocker-notice.ts';

const IDS = ['0aaaaaaaaaaaaaaaaaaaaaaaaa', '1bbbbbbbbbbbbbbbbbbbbbbbbb', '2ccccccccccccccccccccccccc'] as const;
type Segment =
  | { kind: 'prose'; text: number }
  | { kind: 'quote' }
  | { kind: 'fence'; id: number }
  | { kind: 'directive'; id: number; indent: number; label: boolean; passage: number; lazy: boolean };
type Plan = { segments: Segment[]; blocked: number[] };

const PROSE = ['My own words.', `Inline ![[${IDS[0]}]] is not a directive.`, `A link [[${IDS[1]}]] stays.`, '`![[' + IDS[2] + ']]` in code.'];
const segment: fc.Arbitrary<Segment> = fc.oneof(
  fc.record({ kind: fc.constant('prose' as const), text: fc.integer({ min: 0, max: PROSE.length - 1 }) }),
  fc.record({ kind: fc.constant('quote' as const) }),
  fc.record({ kind: fc.constant('fence' as const), id: fc.integer({ min: 0, max: 2 }) }),
  fc.record({ kind: fc.constant('directive' as const), id: fc.integer({ min: 0, max: 2 }), indent: fc.integer({ min: 0, max: 4 }), label: fc.boolean(), passage: fc.integer({ min: 0, max: 2 }), lazy: fc.boolean() }),
);
const plans = fc.record({ segments: fc.array(segment, { minLength: 1, maxLength: 6 }), blocked: fc.uniqueArray(fc.integer({ min: 0, max: 2 }), { maxLength: 3 }) });

const notice = (id: number) => `Notice for ${id}: a quotation stood here.`;
/** One segment's lines as the author wrote them. */
function lines(s: Segment): string[] {
  switch (s.kind) {
    case 'prose': return [PROSE[s.text]];
    case 'quote': return ['> A plain quote of my own.'];
    case 'fence': return ['```', `![[${IDS[s.id]}]]`, '```'];
    case 'directive': {
      const head = `${' '.repeat(s.indent)}![[${IDS[s.id]}${s.label ? ' | the label' : ''}]]`;
      const passage = Array.from({ length: s.passage }, (_, k) => `> passage line ${k}`);
      return [head, ...passage, ...(s.passage && s.lazy ? ['lazy continuation'] : [])];
    }
  }
}
const text = (plan: Plan) => plan.segments.map(s => lines(s).join('\n')).join('\n\n');

/** The expected rewrite, from the segments: a blocked directive outside code becomes its notice. */
function model(plan: Plan): string {
  return plan.segments.map(s => {
    // Four spaces after a blank line (or at the start) is an indented code block.
    if (s.kind === 'directive' && s.indent < 4 && plan.blocked.includes(s.id)) return `[TK]impyrt=${notice(s.id)}[/TK]`;
    return lines(s).join('\n');
  }).join('\n\n');
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  observe('rewritten', withNotices(text(plan), new Map(plan.blocked.map(i => [IDS[i], notice(i)]))));
}

const LAW = 'only the blocked quotes';
function check(_plan: Plan, trace: readonly Observation[], expected: string) {
  return differs('rewritten', LAW, trace.find(o => o.checkpoint === 'rewritten')?.value, expected) ?? pass;
}

const STATES = ['blocked with a passage', 'blocked with a lazy line', 'blocked and labelled', 'blocked in a fence', 'blocked in indented code', 'blocked and indented below four', 'unblocked directive kept', 'detached plain quote after a blocked one'];
function reached(plan: Plan) {
  const out = new Set<string>(), blocked = (id: number) => plan.blocked.includes(id);
  plan.segments.forEach((s, i) => {
    if (s.kind === 'directive' && blocked(s.id)) {
      if (s.indent >= 4) out.add('blocked in indented code');
      else {
        if (s.passage) out.add('blocked with a passage');
        if (s.passage && s.lazy) out.add('blocked with a lazy line');
        if (s.label) out.add('blocked and labelled');
        if (s.indent > 0) out.add('blocked and indented below four');
        if (plan.segments[i + 1]?.kind === 'quote') out.add('detached plain quote after a blocked one');
      }
    }
    if (s.kind === 'fence' && blocked(s.id)) out.add('blocked in a fence');
    if (s.kind === 'directive' && !blocked(s.id)) out.add('unblocked directive kept');
  });
  return out;
}

const D = (id: number, indent: number, label: boolean, passage: number, lazy: boolean): Segment => ({ kind: 'directive', id, indent, label, passage, lazy });
const constructed = [
  { name: 'a blocked passage with a lazy line, then a detached quote', enters: ['blocked with a passage', 'blocked with a lazy line', 'detached plain quote after a blocked one'], build: () => ({ segments: [D(0, 0, false, 2, true), { kind: 'quote' as const }, { kind: 'prose' as const, text: 0 }], blocked: [0] }) },
  { name: 'labelled and indented, beside an unblocked one', enters: ['blocked and labelled', 'blocked and indented below four', 'unblocked directive kept'], build: () => ({ segments: [D(1, 2, true, 0, false), D(2, 0, false, 1, false)], blocked: [1] }) },
  { name: 'the blocked id in a fence and in indented code', enters: ['blocked in a fence', 'blocked in indented code'], build: () => ({ segments: [{ kind: 'prose' as const, text: 1 }, { kind: 'fence' as const, id: 0 }, D(0, 4, false, 1, false)], blocked: [0] }) },
];

oracleProperty({
  id: 'blocker-notice',
  owns: ['src/blocker-notice.ts#withNotices'],
  law: {
    statement: 'For every working copy built from prose, plain blockquotes, code fences, indented code and directives (labelled or not, indented up to four spaces, with or without an attached passage and a lazy line), and every set of blocked ids, withNotices replaces each own-line directive outside code whose id is blocked, together with its attached passage, by `[TK]impyrt=<notice>[/TK]`, and leaves every other line unchanged.',
    authority: 'blygger-spec docs/quote-refresh-plan.md §9.3 (b) and §9.6 law 9; spec §10.1 (inert in code, #54; the partial form, #49, #76); Decision by Venkat Rao (GitHub vgururao), 2026-12-07: the quoted words are dropped and the notice is disclosed as generated.',
    limits: 'Segments are separated by blank lines, so a lazy line crosses into the next segment only inside a passage. Publishing the rewritten thread is the editorial queue oracle\'s.',
  },
  histories: { arbitrary: plans, runs: 300, fixedSeeds: [20261207], states: STATES, constructed },
  resolve: (plan: Plan) => plan, model, driver, reached, check,
  calibrations: [
    { name: 'the passage left behind', law: LAW, history: { constructed: 'a blocked passage with a lazy line, then a detached quote' }, corrupt: trace => trace.map(o => o.checkpoint === 'rewritten' ? { ...o, value: String(o.value).replace('[/TK]', '[/TK]\n> passage line 0') } : o) },
    { name: 'a fenced example rewritten', law: LAW, history: { constructed: 'the blocked id in a fence and in indented code' }, corrupt: trace => trace.map(o => o.checkpoint === 'rewritten' ? { ...o, value: String(o.value).replace(`![[${IDS[0]}]]\n\`\`\``, '[TK]impyrt=x[/TK]\n```') } : o) },
  ],
});

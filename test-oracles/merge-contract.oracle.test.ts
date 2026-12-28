/**
 * The merge contract (spec 0.4 §16.17, decision #127; law approved by Venkat
 * Rao, session 109, 2026-12-27): the API's published description of
 * merge-in matches what it does.
 *
 * Contract: a withdrawal may name, as `mergedInto`, a version reference (an
 * origin URL, an id, a whole version of at least 1) and nothing of another
 * shape, and is still accepted without one; a merge must name one source of
 * that same shape; the merge tool is described to agents as a draft write
 * (owner:draft, writing items), not destructive, and possibly reaching the
 * network, since merging another blyg's version fetches it; a Reading entry is
 * described with its `key` and an optional `mergedInto` naming the absorbing
 * item's origin, id, version, where it is held, and its label.
 * Model: each probe's owed answer, fixed by the law: accepted or refused for a
 * request or entry sample, the route's method and path, the tool's hints.
 * History grammar: any non-empty sequence of the probes, repeats allowed.
 * Driver: in Node, not the Worker pool, whose startup loads these definitions
 * before any test could see them fail. The route definitions are loaded inside
 * the run (src/contract/routes.ts,
 * the module every surface describes itself from), so a definition that fails
 * to load is an observation rather than a broken test file; request samples go
 * through each route's own body schema, hints through operationHints, the one
 * rule MCP uses, and entry samples through ReadingEntrySchema's fields.
 * Refinement: after every probe, its answer.
 * Limits: merge-in's routes and fields only; the rendered openapi.json is
 * generated from these definitions and checked by npm run check:contract.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import type { z } from 'zod';

const REF = { origin: 'https://friend.example/blyg/', id: 'abc123', version: 2 };
/** Each probe, and what the law owes for it. */
const OWED = {
  'withdraw without a pointer': true,
  'withdraw with a reference': true,
  'withdraw with version 0': false,
  'withdraw with a fractional version': false,
  'withdraw with a string pointer': false,
  'withdraw with no origin': false,
  'withdraw with a non-URL origin': false,
  'merge with a reference': true,
  'merge without a source': false,
  'merge with version 0': false,
  'merge with an extra member': false,
  'withdraw route': 'post /items/{id}/withdraw',
  'merge route': 'post /items/{id}/merge',
  'merge hints': { readOnlyHint: false, destructiveHint: false, openWorldHint: true, scopes: ['owner:draft'], writes: ['items'] },
  'entry key is a string': true,
  'entry key is required': true,
  'entry without mergedInto': true,
  'entry mergedInto complete': true,
  'entry mergedInto without label': false,
  'entry mergedInto without sub': false,
  'entry mergedInto with version 0': false,
} as const;
type Probe = keyof typeof OWED;
const PROBES = Object.keys(OWED) as Probe[];
type Plan = { probes: Probe[] };

type Contract = { routes: Record<string, { method: string; path: string; policy: any; request?: any }>; ReadingEntrySchema: z.ZodObject<any> };
const accepts = (schema: z.ZodType | undefined, value: unknown) => !!schema && schema.safeParse(value).success;

async function answer(probe: Probe, c: Contract, hints: (policy: any) => Record<string, boolean>): Promise<unknown> {
  const body = (id: string) => c.routes[id].request?.body?.content['application/json']?.schema as z.ZodType | undefined;
  const withdraw = (extra: object) => accepts(body('withdrawItem'), { expectedRevision: 1, ...extra });
  const merge = (extra: object) => accepts(body('mergeItem'), { expectedRevision: 1, ...extra });
  const field = (name: string) => c.ReadingEntrySchema.shape[name] as z.ZodType | undefined;
  const into = { ...REF, sub: '~own', label: 'a fragment' };
  switch (probe) {
    case 'withdraw without a pointer': return withdraw({});
    case 'withdraw with a reference': return withdraw({ mergedInto: REF });
    case 'withdraw with version 0': return withdraw({ mergedInto: { ...REF, version: 0 } });
    case 'withdraw with a fractional version': return withdraw({ mergedInto: { ...REF, version: 1.5 } });
    case 'withdraw with a string pointer': return withdraw({ mergedInto: `${REF.origin}items/${REF.id}` });
    case 'withdraw with no origin': return withdraw({ mergedInto: { id: REF.id, version: 1 } });
    case 'withdraw with a non-URL origin': return withdraw({ mergedInto: { ...REF, origin: 'friend' } });
    case 'merge with a reference': return merge({ source: REF });
    case 'merge without a source': return merge({});
    case 'merge with version 0': return merge({ source: { ...REF, version: 0 } });
    case 'merge with an extra member': return merge({ source: { ...REF, extra: true } });
    case 'withdraw route': return `${c.routes.withdrawItem.method} ${c.routes.withdrawItem.path}`;
    case 'merge route': return `${c.routes.mergeItem.method} ${c.routes.mergeItem.path}`;
    case 'merge hints': { const p = c.routes.mergeItem.policy; return { ...hints(p), scopes: p.scopes, writes: p.effects.writes }; }
    case 'entry key is a string': return accepts(field('key'), 'own:x') && !accepts(field('key'), 1);
    case 'entry key is required': return !!field('key') && !field('key')!.safeParse(undefined).success;
    case 'entry without mergedInto': return accepts(field('mergedInto'), undefined);
    case 'entry mergedInto complete': return accepts(field('mergedInto'), into);
    case 'entry mergedInto without label': { const { label: _, ...rest } = into; return accepts(field('mergedInto'), rest); }
    case 'entry mergedInto without sub': { const { sub: _, ...rest } = into; return accepts(field('mergedInto'), rest); }
    case 'entry mergedInto with version 0': return accepts(field('mergedInto'), { ...into, version: 0 });
  }
}

async function driver({ probes }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  try {
    // Loaded here, not at the top: a definition that cannot load is this law's failure, not a missing test file.
    const contract = await import('../src/contract/routes.ts') as unknown as Contract;
    const { operationHints } = await import('../src/operation-policy.ts');
    for (const probe of probes) observe(probe, await answer(probe, contract, operationHints));
  } catch (error) {
    observe('merge contract load error', error instanceof Error ? error.message : String(error));
  }
}

const reference = ({ probes }: Plan): Observation[] => probes.map((p) => ({ checkpoint: p, value: OWED[p] }));
const LAW = 'the published merge contract matches what merge-in does';
const check = (_plan: Plan, trace: readonly Observation[], expected: Observation[]) => {
  for (let i = 0; i < expected.length; i++) {
    const mismatch = differs(trace[i]?.checkpoint ?? expected[i].checkpoint, LAW, trace[i], expected[i]);
    if (mismatch) return mismatch;
  }
  return differs('merge contract completion', LAW, trace.length, expected.length) ?? pass;
};

oracleProperty({
  id: 'merge-contract',
  owns: ['src/contract/routes.ts#withdrawal', 'src/contract/routes.ts#ReadingEntrySchema', 'src/contract/routes.ts#routes'],
  law: {
    statement: 'A withdrawal request may name as mergedInto a version reference (origin URL, id, whole version at least 1) and nothing of another shape, and is accepted without one; a merge request must name one source of that shape; the merge tool is described as a draft write of items, not destructive, possibly reaching the network; and each Reading entry is described with a required string key and an optional mergedInto carrying origin, id, version, sub and label.',
    authority: 'Spec 0.4 §16.17 (decision #127, Fable 5.2, session 109) for the fields; src/operation-policy.ts operationHints for how tool hints follow from a policy; law approved by Venkat Rao (GitHub vgururao), 2026-12-27.',
    limits: 'Merge-in routes and fields only; the generated openapi.json is checked against these definitions by npm run check:contract, not here.',
  },
  histories: {
    arbitrary: fc.record({ probes: fc.array(fc.constantFrom(...PROBES), { minLength: 1, maxLength: 30 }) }),
    runs: 20, fixedSeeds: [20261227], states: PROBES,
    constructed: [{ name: 'every probe once', enters: PROBES, build: () => ({ probes: [...PROBES] }) }],
  },
  model: reference, driver,
  reached: ({ probes }: Plan) => new Set(probes),
  check,
  calibrations: [
    { name: 'the merge tool hides its network reach', law: LAW, history: { constructed: 'every probe once' },
      corrupt: (trace) => trace.map((e) => (e.checkpoint === 'merge hints' ? { ...e, value: { ...(e.value as object), openWorldHint: false } } : e)) },
    { name: 'a version 0 pointer accepted', law: LAW, history: { constructed: 'every probe once' },
      corrupt: (trace) => trace.map((e) => (e.checkpoint === 'withdraw with version 0' ? { ...e, value: true } : e)) },
  ],
});

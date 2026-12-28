// The merge-in reference model (spec 0.4 §16.17, decision #127): a target T
// and two sources, S on this blyg and R on another, all published at the
// start. It states what a user relies on, not how the code does it:
// - a merge needs a pinned version of its source, a target that is not
//   withdrawn and is not the source itself; it appends the source's text at
//   the bottom of T's working copy and is pending until T next publishes, one
//   pending entry per source, the latest merge winning;
// - the version T then publishes names exactly the pending versions, forever;
// - restoring T's working copy brings back the published text and cancels the
//   pending merges;
// - S may be withdrawn with a pointer only to a version of T, on this blyg,
//   that names S; any later publish of S drops the pointer;
// - the pointer is shown iff S is withdrawn with it and T is public.
export type Op = 'merge' | 'mergeRemote' | 'mergeSelf' | 'mergeMissing' | 'mergeBadSource' | 'publishT' | 'restoreT' | 'publishS' | 'pinS' | 'withdrawS' | 'withdrawT';
export type Pointer = { to: 'T'; version: number } | { to: 'foreign'; version: number } | { to: 'self' };
export type Action = { op: Op; version?: number; pointer?: Pointer | null; quote?: boolean };
type Ref = { src: 'S' | 'R'; version: number };
export type Model = {
  s: { pinned: boolean; withdrawn: boolean; text: string }[];
  sStatus: 'public' | 'withdrawn';
  sPointer: number | null;
  sEdits: number;
  t: { mergedFrom: Ref[]; withdrawn: boolean; text: string }[];
  tStatus: 'public' | 'withdrawn';
  tWork: string;
  pending: Ref[];
};
export type Plan = { actions: Action[] };
export type Instruction = { choice: number; version: number; pointer: number };

/** R, the stranger's item: three published versions, of which 1 and 3 are pinned. */
export const REMOTE_PINNED = [1, 3];
export const REMOTE_VERSIONS = 3;
export const remoteText = (v: number) => `remote words ${v}`;
export const sourceText = (n: number) => `source words ${n}`;
/** Q, a third item of ours that a version of S may quote. */
export const QUOTED_TEXT = 'quoted words';
/**
 * A version of S that quotes Q, as a merge copies it (§16.17 copies as a fork
 * does, decision #63): the quote becomes a plain blockquote with an
 * attribution line linking Q's page, written here as "Q".
 */
export const quotingSourceText = (n: number) => `${sourceText(n)}\n\n> ${QUOTED_TEXT}\n>\n> — quoted from Q`;
export const TARGET_TEXT = 'target words';

export const initial = (): Model => ({
  s: [{ pinned: false, withdrawn: false, text: sourceText(0) }], sStatus: 'public', sPointer: null, sEdits: 0,
  t: [{ mergedFrom: [], withdrawn: false, text: TARGET_TEXT }], tStatus: 'public', tWork: TARGET_TEXT, pending: [],
});

const pinnedS = (m: Model) => m.s.flatMap((v, i) => (v.pinned && !v.withdrawn ? [i + 1] : []));
const append = (m: Model, text: string) => {
  const body = m.tWork.trimEnd();
  m.tWork = `${body}${body ? '\n\n' : ''}${text.trim()}\n`;
};
const pend = (m: Model, ref: Ref) => { m.pending = [...m.pending.filter((p) => p.src !== ref.src), ref]; };

/** The HTTP status the owner sees, then the model's new state. */
export function step(m: Model, a: Action): number {
  switch (a.op) {
    case 'merge':
      if (m.tStatus === 'withdrawn') return 409;
      if (!m.s[a.version! - 1]?.pinned || m.s[a.version! - 1].withdrawn) return 400;
      append(m, m.s[a.version! - 1].text);
      pend(m, { src: 'S', version: a.version! });
      return 200;
    case 'mergeRemote':
      if (m.tStatus === 'withdrawn') return 409;
      if (!REMOTE_PINNED.includes(a.version!)) return 400;
      append(m, remoteText(a.version!));
      pend(m, { src: 'R', version: a.version! });
      return 200;
    case 'mergeSelf':
      return m.tStatus === 'withdrawn' ? 409 : 400;
    case 'mergeMissing':
      return 404;
    case 'mergeBadSource':
      return 400;
    case 'publishT':
      m.t.push({ mergedFrom: m.pending, withdrawn: false, text: m.tWork });
      m.pending = [];
      m.tStatus = 'public';
      return 200;
    case 'restoreT':
      m.tWork = m.t[m.t.length - 1].text;
      m.pending = [];
      return 200;
    case 'publishS':
      m.sEdits++;
      m.s.push({ pinned: false, withdrawn: false, text: a.quote ? quotingSourceText(m.sEdits) : sourceText(m.sEdits) });
      m.sStatus = 'public';
      m.sPointer = null;
      return 200;
    case 'pinS':
      m.s[a.version! - 1].pinned = true;
      return 200;
    case 'withdrawS': {
      const p = a.pointer;
      if (p && (p.to !== 'T' || !m.t[p.version - 1]?.mergedFrom.some((r) => r.src === 'S'))) return 400;
      m.s.push({ pinned: false, withdrawn: true, text: '' });
      m.sStatus = 'withdrawn';
      m.sPointer = p ? (p as { version: number }).version : null;
      return 200;
    }
    case 'withdrawT':
      m.t.push({ mergedFrom: [], withdrawn: true, text: '' });
      m.tStatus = 'withdrawn';
      return 200;
  }
}

/** Every generated instruction becomes a legal-shaped action; refusals are part of the domain. */
export function resolveInstructions({ instructions }: { instructions: Instruction[] }): Plan {
  const m = initial(), actions: Action[] = [];
  for (const token of instructions) {
    const sNormal = m.s.flatMap((v, i) => (!v.withdrawn ? [i + 1] : []));
    const unpinned = sNormal.filter((n) => !m.s[n - 1].pinned);
    const ops: Op[] = ['merge', 'publishT', 'publishS', 'mergeRemote', 'mergeSelf', ...(unpinned.length ? ['pinS' as const] : []), ...(m.sStatus === 'public' ? ['withdrawS' as const] : []), ...(m.tStatus === 'public' ? ['withdrawT' as const, 'restoreT' as const] : [])];
    // Two refusals sit outside the rotation, so constructions keep their indices: 31 and 32.
    const op = token.choice === 31 ? 'mergeMissing' : token.choice === 32 ? 'mergeBadSource' : ops[token.choice % ops.length];
    let action: Action;
    if (op === 'merge') {
      // Mostly a pinned version; sometimes an unpinned one, which must be refused.
      const pins = pinnedS(m), pool = pins.length && token.version % 4 !== 3 ? pins : sNormal;
      action = { op, version: pool[token.version % pool.length] };
    } else if (op === 'mergeRemote') action = { op, version: (token.version % REMOTE_VERSIONS) + 1 };
    else if (op === 'publishS') action = { op, quote: token.version % 2 === 1 };
    else if (op === 'pinS') action = { op, version: unpinned[token.version % unpinned.length] };
    else if (op === 'withdrawS') {
      // None, a version of T (one past the last is missing), T's id and a version of it at another blyg, or S itself.
      const kind = token.pointer % 5;
      action = { op, pointer: kind === 0 ? null : kind === 3 ? { to: 'foreign', version: (token.pointer % m.t.length) + 1 } : kind === 4 ? { to: 'self' } : { to: 'T', version: (token.pointer % (m.t.length + 1)) + 1 } };
    } else action = { op };
    actions.push(action);
    step(m, action);
  }
  return { actions };
}

export type Snapshot = {
  status: number | null;
  explained: boolean;
  targetHistory: { version: number; mergedFrom: string[] }[];
  pending: string[];
  working: string;
  namedPinned: boolean[];
  sourceDoc: { withdrawn: boolean; mergedInto: number | null };
  pageLink: { to: string; version: number } | null;
  readingPointer: number | null;
  outbound: string[];
};
export const label = (r: Ref) => `${r.src}${r.version}`;

export function observe(m: Model, status: number | null): Snapshot {
  const shown = m.sStatus === 'withdrawn' && m.sPointer !== null && m.tStatus === 'public';
  // §16.17 rule 4: a published remote merge is a mention to R's item, kept at the first version T recorded.
  const remote = m.t.flatMap((v) => v.mergedFrom.filter((r) => r.src === 'R'));
  return {
    status,
    explained: status !== null && status >= 400,
    // On the wire a stranger's version carries its frozen citation (§5.9) and ours does not.
    targetHistory: m.t.map((v, i) => ({ version: i + 1, mergedFrom: v.mergedFrom.map((r) => (r.src === 'R' ? `${label(r)}+cited` : label(r))) })),
    pending: m.pending.map(label),
    working: m.tWork,
    namedPinned: m.t.flatMap((v) => v.mergedFrom.map(() => true)),
    sourceDoc: { withdrawn: m.sStatus === 'withdrawn', mergedInto: m.sStatus === 'withdrawn' ? m.sPointer : null },
    pageLink: shown ? { to: 'T', version: m.sPointer! } : null,
    readingPointer: shown ? m.sPointer : null,
    outbound: remote.length ? [label(remote[0])] : [],
  };
}

export function reference({ actions }: Plan) {
  const m = initial(), trace: { checkpoint: string; value: unknown }[] = [];
  trace.push({ checkpoint: 'merge state', value: observe(m, null) });
  for (const a of actions) {
    const status = step(m, a);
    trace.push({ checkpoint: 'merge state', value: observe(m, status) });
  }
  return trace;
}

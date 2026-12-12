/**
 * This oracle owns whose words a publish discloses as generated: the record a
 * generate writes follows its scope through every edit (studio#226). It owns
 * `src/tk-records.ts` (realign, withGenerated, storedPositions).
 *
 * ```ts
 * PATCH /items/id({contentMd: '[TK]a[=]By hand.[/TK]\n\n[TK]b[=]Model text.[/TK]'})
 * POST /items/id/publish // → blyg-tk-gen around "Model text." alone, one generated[] entry
 * ```
 *
 * Which text is the model's, once the author has typed a scope above it? Records
 * were kept by position, so the author's words went out marked as generated and
 * the model's went out unmarked. An autosave makes it harder: a half-typed scope
 * hides the ones after it, and a cut scope is in no save until it is pasted back.
 *
 * Law "disclosure follows the words": for every sequence of edits after a
 * generate, a published `blyg-tk-gen` span is exactly the output of a scope the
 * server generated or the author imported, and every such output still in the
 * text is disclosed, with the model that wrote it. Authority: studio#226;
 * decision #37 (blygger-spec §5.7); Decision by Venkat Rao (GitHub vgururao),
 * 2026-12-10: matched by content, unmatched records kept, nothing moved by a
 * half-typed save.
 *
 * How the oracle knows: the model is a list of blocks, each the author's, a
 * model's or imported, that insert, move, cut, paste, copy and edit act on. It
 * never parses text. Each generate answers as its own model, so a record handed
 * to another generated scope shows too.
 *
 * Limits: no two blocks share words, nor an instruction unless one is a copy or asks what the other asks; one
 * edit per save; no source lists. A scope whose instruction and output are both
 * replaced in one save is another scope, by design, and is not generated here.
 */
import fc from 'fast-check';
import { env } from 'cloudflare:test';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { apiJson, login } from './helpers.ts';
import { withOracleStorage } from './oracle-storage.ts';
import { createDraft, getItem, putSettings } from '../src/model.ts';
import { runGenerateScope } from '../src/tk-generate.ts';

const OPS = ['hand', 'generate', 'move', 'cut', 'paste', 'half-typed', 'import', 'reword', 'copy', 'instruct', 'rewrite', 'upgrade', 'echo', 'clear', 'replace', 'publish'] as const;
type Op = (typeof OPS)[number];
type Step = { op: Op; x: number; y: number };
const plans = fc.array(fc.record({ op: fc.constantFrom(...OPS), x: fc.nat(5), y: fc.nat(5) }), { minLength: 1, maxLength: 9 });

type Block = { kind: 'hand' | 'model' | 'import'; id: number; text: string; instruction: string };
const WORDS = ['amber', 'birch', 'cobalt', 'dune', 'ember', 'fjord', 'grove', 'heron', 'indigo', 'juniper'];
/** A block's words: its own, so no two look like one text under edit. */
const words = (id: number) => Array.from({ length: 4 }, () => WORDS[id]).join(' ');
const write = (b: Block) => b.kind === 'import' ? `[TK]impyrt=${b.text}[/TK]` : `[TK]${b.instruction}[=]${b.text}[/TK]`; // an emptied scope keeps its [=]
const document = (blocks: Block[]) => [...blocks.map(write), 'Plain words.'].join('\n\n');
const splice = <T>(list: readonly T[], from: number, drop: number, ...add: T[]): T[] => [...list.slice(0, from), ...add, ...list.slice(from + drop)];
const at = (n: number, length: number) => length ? n % length : -1;

/** What each step does to the blocks, and the text saved for it. A step with nothing to act on does nothing. */
type Act = { kind: 'save'; text: string } | { kind: 'generate'; text: string; scope: number; id: number } | { kind: 'publish' } | { kind: 'upgrade' };
function run(plan: readonly Step[]) {
  let blocks: Block[] = [], clip: Block[] = [], next = 0;
  const acts: Act[] = [], published: { text: string; model: string }[][] = [], reached = new Set<string>();
  const generated = () => blocks.some((b) => b.kind === 'model');
  const firstModel = () => blocks.findIndex((b) => b.kind === 'model');
  const save = () => acts.push({ kind: 'save', text: document(blocks) });
  const publish = () => {
    acts.push({ kind: 'publish' });
    published.push(blocks.filter((b) => b.kind !== 'hand').map((b) => ({ text: b.text, model: b.kind === 'model' ? `model-${b.id}` : 'impyrt' })));
  };
  for (const { op, x, y } of [...plan, { op: 'publish' as const, x: 0, y: 0 }]) {
    const i = at(x, blocks.length), to = at(y, blocks.length + 1);
    if (op === 'hand' || op === 'import' || op === 'generate') {
      if (next === WORDS.length) continue;
      const id = next++, block: Block = { kind: op === 'generate' ? 'model' : op, id, text: words(id), instruction: `ask ${WORDS[id]}` };
      if (generated() && to <= firstModel()) reached.add(op === 'hand' ? 'hand scope above a generated one' : op === 'import' ? 'import above a generated one' : 'second generate above the first');
      const position = blocks.filter((_, n) => n < to).length;
      blocks = splice(blocks, position, 0, block);
      if (op !== 'generate') save();
      else acts.push({ kind: 'generate', scope: position, id, text: blocks.map((b, n) => n === position ? `[TK]${b.instruction}[/TK]` : write(b)).concat('Plain words.').join('\n\n') });
    } else if (op === 'publish') {
      publish();
    } else if (op === 'upgrade') {
      // A row from before migration 0073 has only the records by position. It had
      // nothing kept aside, so a cut generated scope is not in one.
      if (clip.some((b) => b.kind === 'model')) continue;
      if (generated()) reached.add('records from before the upgrade');
      acts.push({ kind: 'upgrade' });
    } else if (op === 'paste') {
      const from = at(x, clip.length);
      if (from === -1) continue;
      if (clip[from].kind === 'model') reached.add('generated scope pasted back');
      blocks = splice(blocks, to, 0, clip[from]);
      clip = splice(clip, from, 1);
      save();
    } else if (i === -1) {
      continue;
    } else if (op === 'half-typed') {
      if (blocks.slice(i).some((b) => b.kind === 'model')) reached.add('half-typed above a generated scope');
      const all = [...blocks.map(write), 'Plain words.'];
      acts.push({ kind: 'save', text: splice(all, i, 0, '[TK]half').join('\n\n') });
      // Migration 0073 may find a row as it stands half-typed.
      if (y % 2 && !clip.some((b) => b.kind === 'model')) {
        if (generated()) reached.add('upgraded while half-typed');
        acts.push({ kind: 'upgrade' });
      }
    } else if (op === 'echo') {
      // The author writes a scope that asks what another asks, in words of their own.
      if (blocks[i].kind === 'import' || next === WORDS.length) continue;
      if (blocks[i].kind === 'model') reached.add('hand scope asks what a generated one asks');
      const id = next++;
      blocks = splice(blocks, to, 0, { kind: 'hand', id, text: words(id), instruction: blocks[i].instruction });
      save();
    } else if (op === 'replace') {
      // Every word rewritten under the same request: still the scope that was generated.
      if (blocks[i].kind === 'import' || blocks[i].text === '' || next === WORDS.length) continue;
      if (blocks[i].kind === 'model') reached.add('generated words replaced');
      blocks = splice(blocks, i, 1, { ...blocks[i], text: words(next++) });
      save();
    } else if (op === 'clear') {
      // The words are deleted and the scope left empty; they wait to be pasted back.
      if (blocks[i].kind === 'import' || blocks[i].text === '') continue;
      if (blocks[i].kind === 'model') reached.add('generated words cleared');
      clip = [...clip, blocks[i]];
      blocks = splice(blocks, i, 1, { kind: 'hand', id: -1, text: '', instruction: blocks[i].instruction });
      save();
    } else if (op === 'cut') {
      if (blocks[i].kind === 'model') {
        reached.add('generated scope cut');
        if (blocks.slice(i + 1).some((b) => b.kind === 'hand')) reached.add('generated scope cut, hand scope after it');
      }
      clip = [...clip, blocks[i]];
      blocks = splice(blocks, i, 1);
      save();
    } else if (op === 'move') {
      const moved = blocks[i], rest = splice(blocks, i, 1), where = at(y, rest.length + 1);
      if (where !== i && generated()) reached.add('scopes reordered');
      blocks = splice(rest, where, 0, moved);
      save();
    } else if (op === 'copy') {
      if (blocks[i].kind === 'model') reached.add('generated scope copied');
      blocks = splice(blocks, to, 0, blocks[i]);
      save();
    } else if (op === 'rewrite') {
      // The instruction and some of the words in one save: still the same text under edit.
      if (blocks[i].kind === 'import' || blocks[i].text === '') continue;
      if (blocks[i].kind === 'model') reached.add(y % 2 ? 'generated text rewritten at its start' : 'generated text rewritten at its end');
      const b = blocks[i];
      blocks = splice(blocks, i, 1, { ...b, instruction: `${b.instruction} anew`, text: y % 2 ? `so ${b.text}` : `${b.text} still` });
      save();
    } else {
      if (op === 'reword' && blocks[i].text === '') continue;
      if (blocks[i].kind === 'model') reached.add(op === 'reword' ? 'generated text reworded' : 'instruction edited');
      const b = blocks[i];
      blocks = splice(blocks, i, 1, op === 'reword' ? { ...b, text: `${b.text} still` } : { ...b, instruction: `${b.instruction} again` });
      save();
    }
    // What a half-typed save hid is whole again before the publish.
    if (op === 'half-typed') save();
  }
  if (published.length > 1) reached.add('published twice');
  return { acts, published, reached };
}

async function driver(plan: readonly Step[], observe: (checkpoint: string, value: unknown) => void) {
  await withOracleStorage(async () => {
    await putSettings(env.DB, { ai_model: 'claude-opus-5' });
    const cookie = await login();
    const { id } = await createDraft(env.DB, 'Plain words.', 'thread');
    for (const act of run(plan).acts) {
      if (act.kind === 'publish') {
        const sent = await apiJson(cookie, 'POST', `/blyg/api/items/${id}/publish`, {});
        const row = await env.DB.prepare('SELECT content_html, generated_json FROM versions WHERE item_id = ? ORDER BY version DESC LIMIT 1').bind(id).first<{ content_html: string; generated_json: string | null }>();
        const marked = [...(row?.content_html ?? '').matchAll(/<div class="blyg-tk-gen"><p>(.*?)<\/p>\s*<\/div>/gs)].map((m) => m[1]);
        const models = (JSON.parse(row?.generated_json ?? '[]') as { model?: string }[]).map((g) => g.model ?? 'impyrt');
        observe('published', { status: sent.status, marked, models });
        continue;
      }
      if (act.kind === 'upgrade') {
        await env.DB.prepare('UPDATE items SET tk_records_json = NULL WHERE id = ?').bind(id).run();
        continue;
      }
      const saved = await apiJson(cookie, 'PATCH', `/blyg/api/items/${id}`, { contentMd: act.text });
      if (saved.status !== 200) observe('save refused', saved.status);
      if (act.kind !== 'generate') continue;
      const result = await runGenerateScope({ ...env, AI_PROVIDER_KEY: 'k' }, (await getItem(env.DB, id))!, act.scope, async () => ({
        ok: true, status: 200, text: async () => JSON.stringify({ model: `model-${act.id}`, content: [{ type: 'text', text: words(act.id) }] }),
      }));
      if (!result.ok) observe('generate refused', result.status);
    }
  });
  observe('completed', true);
}

const LAW = 'disclosure follows the words';
type Expected = { text: string; model: string }[][];
const model = (plan: readonly Step[]): Expected => run(plan).published;
function check(_plan: readonly Step[], trace: readonly Observation[], expected: Expected) {
  const seen = trace.map((o) => ({ checkpoint: o.checkpoint, value: o.value }));
  const wanted = [...expected.map((blocks) => ({ checkpoint: 'published', value: { status: 200, marked: blocks.map((b) => b.text), models: blocks.map((b) => b.model) } })), { checkpoint: 'completed', value: true }];
  return differs('published', LAW, seen, wanted) ?? pass;
}

const STATES = ['hand scope above a generated one', 'import above a generated one', 'second generate above the first', 'scopes reordered', 'generated scope cut', 'generated scope cut, hand scope after it', 'generated scope pasted back', 'half-typed above a generated scope', 'generated text reworded', 'instruction edited', 'generated scope copied', 'published twice', 'records from before the upgrade', 'generated text rewritten at its start', 'generated text rewritten at its end', 'upgraded while half-typed', 'hand scope asks what a generated one asks', 'generated words cleared', 'generated words replaced'];
const S = (op: Op, x = 0, y = 0): Step => ({ op, x, y });
const G = S('generate');
const constructed = [
  { name: 'a hand scope typed above', enters: ['hand scope above a generated one'], build: () => [G, S('hand')] },
  { name: 'an import placed above', enters: ['import above a generated one'], build: () => [G, S('import')] },
  { name: 'a second generate above the first', enters: ['second generate above the first'], build: () => [G, S('generate')] },
  { name: 'the hand scope above is deleted', enters: [], build: () => [S('hand'), S('generate', 0, 1), S('cut', 0)] },
  { name: 'the generated scope is deleted above a hand one', enters: ['generated scope cut, hand scope after it'], build: () => [G, S('hand', 0, 1), S('cut', 0)] },
  { name: 'the two change places', enters: ['scopes reordered'], build: () => [G, S('hand', 0, 1), S('move', 0, 1)] },
  { name: 'half-typed above, then finished', enters: ['half-typed above a generated scope', 'hand scope above a generated one'], build: () => [G, S('half-typed'), S('hand')] },
  { name: 'cut, then pasted below', enters: ['generated scope cut, hand scope after it', 'generated scope pasted back'], build: () => [G, S('hand', 0, 1), S('cut', 0), S('paste', 0, 1)] },
  { name: 'cut, published without it, pasted back', enters: ['published twice', 'generated scope pasted back'], build: () => [G, S('cut', 0), S('publish'), S('paste')] },
  { name: 'cut, half-typed, pasted back', enters: ['generated scope cut', 'generated scope pasted back'], build: () => [G, S('hand', 0, 1), S('cut', 0), S('half-typed'), S('paste')] },
  { name: 'reworded, its instruction edited, then one typed above', enters: ['generated text reworded', 'instruction edited'], build: () => [G, S('reword'), S('instruct'), S('hand')] },
  { name: 'copied, and one of the two cut', enters: ['generated scope copied', 'generated scope cut'], build: () => [G, S('copy', 0, 1), S('cut', 0)] },
  { name: 'from before the upgrade, a hand scope typed above', enters: ['records from before the upgrade', 'hand scope above a generated one'], build: () => [G, S('upgrade'), S('hand')] },
  { name: 'from before the upgrade, the two change places', enters: ['records from before the upgrade', 'scopes reordered'], build: () => [S('hand'), G, S('upgrade'), S('move', 0, 1)] },
  { name: 'from before the upgrade, copied, then half-typed above', enters: ['records from before the upgrade', 'generated scope copied', 'half-typed above a generated scope'], build: () => [G, S('copy', 0, 1), S('upgrade'), S('half-typed'), S('cut', 1)] },
  { name: 'from before the upgrade, with an import and a hand scope', enters: ['records from before the upgrade'], build: () => [S('import'), G, S('hand', 0, 0), S('upgrade'), S('publish'), S('cut', 0)] },
  { name: 'upgraded while half-typed above', enters: ['upgraded while half-typed', 'half-typed above a generated scope'], build: () => [S('hand'), G, S('half-typed', 0, 1), S('move', 0, 1)] },
  { name: 'a hand scope asks the same, typed above', enters: ['hand scope asks what a generated one asks'], build: () => [G, S('echo', 0, 0)] },
  { name: 'a hand scope asks the same, then the generated one is reworded', enters: ['hand scope asks what a generated one asks', 'generated text reworded'], build: () => [G, S('echo', 0, 1), S('reword', 0)] },
  { name: 'words replaced, then one typed above', enters: ['generated words replaced', 'hand scope above a generated one'], build: () => [G, S('replace', 0), S('hand')] },
  { name: 'words replaced beside a hand scope, then they change places', enters: ['generated words replaced', 'scopes reordered'], build: () => [G, S('hand', 0, 1), S('replace', 0), S('move', 0, 1)] },
  { name: 'words cleared and published empty', enters: ['generated words cleared'], build: () => [S('hand'), G, S('clear', 0)] },
  { name: 'words cleared, published, then pasted back below', enters: ['generated words cleared', 'generated scope pasted back', 'published twice'], build: () => [G, S('clear', 0), S('publish'), S('paste', 0, 1)] },
  { name: 'rewritten at its end, then one typed above', enters: ['generated text rewritten at its end'], build: () => [G, S('hand', 0, 1), S('rewrite', 0, 0), S('hand')] },
  { name: 'rewritten at its start, then they change places', enters: ['generated text rewritten at its start'], build: () => [G, S('hand', 0, 1), S('rewrite', 0, 1), S('move', 0, 1)] },
  { name: 'one of two generated is reworded after they change places', enters: ['scopes reordered'], build: () => [G, S('generate', 0, 1), S('move', 0, 1), S('reword', 0), S('reword', 1)] },
];

const firstMarked = (change: (marked: string[]) => string[]) => (trace: readonly Observation[]) => trace.map((o) => o.checkpoint === 'published' ? { ...o, value: { ...(o.value as { marked: string[] }), marked: change((o.value as { marked: string[] }).marked) } } : o);

oracleProperty({
  id: 'tk-provenance',
  owns: ['src/tk-records.ts#realign', 'src/tk-records.ts#withGenerated', 'src/tk-records.ts#storedPositions'],
  law: {
    statement: 'For every sequence of scopes typed, generated, imported, moved, cut, pasted, copied, reworded, rewritten, replaced, emptied or half-typed in the working copy, or asked for again in the author’s words, including one saved before migration 0073, each publish marks as generated exactly the outputs of the scopes the server generated or the author imported that are in the text, in order, each with the model that wrote it.',
    authority: 'studio#226; decision #37 (blygger-spec §5.7); Decision by Venkat Rao (GitHub vgururao), 2026-12-10: records matched by content, unmatched ones kept, nothing moved by a half-typed save.',
    limits: 'No two blocks share words, nor an instruction unless one is a copy or asks what the other asks; one edit per save; no source lists, comments or code fences. A scope whose instruction and output are both replaced in one save is another scope.',
  },
  histories: { arbitrary: plans, runs: 25, fixedSeeds: [20261210], states: STATES, constructed },
  resolve: (plan: Step[]) => plan, model, driver, check, timeout: 120_000,
  reached: (plan: readonly Step[]) => run(plan).reached,
  calibrations: [
    { name: 'the author\'s words marked as generated', law: LAW, history: { constructed: 'a hand scope typed above' }, corrupt: firstMarked(() => [words(1)]) },
    { name: 'generated words unmarked', law: LAW, history: { constructed: 'the hand scope above is deleted' }, corrupt: firstMarked(() => []) },
    { name: 'a record lost to a cut', law: LAW, history: { constructed: 'cut, then pasted below' }, corrupt: firstMarked((marked) => marked.slice(1)) },
  ],
});

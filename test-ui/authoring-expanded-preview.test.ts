import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { Draft } from '../src/ui/draft.ts';
import { createPacedDraftAction } from '../src/ui/paced-write.ts';

// Verify ItemRow fetches and displays server-resolved preview HTML when expanded
// on items that combine own prose with [[id]] / ![[id]] references (#275 / row 212).
const source = ts.createSourceFile(
  'authoring.tsx',
  readFileSync(new URL('../src/ui/authoring.tsx', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const itemRowDecl = source.statements.find(
  (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'ItemRow',
);
if (!itemRowDecl) throw new Error('Missing ItemRow declaration in src/ui/authoring.tsx');
const itemRowCode = itemRowDecl.getText(source);

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
function find(node: unknown, match: (node: Node) => boolean): Node {
  if (node && typeof node === 'object' && 'props' in node) {
    const element = node as Node;
    if (match(element)) return element;
    for (const child of element.children.flat(Infinity)) {
      try { return find(child, match); } catch { /* search next child */ }
    }
  }
  throw new Error('Element not found');
}

function harness(initialContent: string, initialKind: 'fragment' | 'thread' = 'thread') {
  const slots: any[] = [];
  let cursor = 0;
  const previewCalls: Array<{ contentMd: string; itemId: string; kind: string }> = [];
  const pending: Promise<unknown>[] = [];
  let previewHtml = '<p>resolved preview html</p>';

  const bindings = {
    Draft,
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef(initial: any) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useMemo(factory: () => unknown, deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || deps.some((dep, idx) => dep !== slots[i].deps[idx])) slots[i] = { deps, value: factory() };
      return slots[i].value;
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || deps.some((dep, idx) => dep !== prev.deps[idx])) {
        prev?.cleanup?.();
        const cleanup = effect();
        slots[i] = { deps, cleanup };
      }
    },
    client: {},
    unwrap: <T,>(p: Promise<T>) => p,
    BlyggerApi: {
      preview: ({ body }: { body: { contentMd: string; itemId: string; kind: string } }) => {
        previewCalls.push(body);
        const p = Promise.resolve({ html: previewHtml });
        pending.push(p);
        return p;
      },
    },
    useSettings: () => null,
    useSharing: () => ({}),
    useShelf: () => [],
    ownEntry: (remoteId: string) => ({ sub: '~own', remoteId }),
    shelfLabel: () => 'save',
    toggleShelf: async () => {},
    useAction: () => ({ busy: false, run: (fn: () => Promise<unknown>) => fn(), background: (fn: () => Promise<unknown>) => fn() }),
    useNoteConfirm: () => ({}),
    useBlocker: () => {},
    createDraftAction: () => createPacedDraftAction(async () => ({ revision: 1, contentMd: '' })),
    extractDirectives: (text: string) => ({ count: 0, withoutDirectives: text }),
    previewStrip: (text: string) => ({ text }),
    parseScopes: () => ({ scopes: [] }),
    withoutComments: (text: string) => text,
    useWithoutComments: (text: string) => text,
    parseComments: () => ({ ranges: [] }),
    renderMarkdown: (text: string) => `<p>${text}</p>`,
    previewFromHtml: (html: string) => {
      const plain = html.replace(/<[^>]+>/g, '').trim();
      return { title: plain, body: '' };
    },
    excerptHtml: (html: string) => html,
    headingHtml: (html: string) => html,
    inlineHtml: (html: string) => html,
    linkInline: () => /\[\[([0-9a-hjkmnp-tv-z]{26})\]\]/g,
    rowDot: () => 'draft',
    formatDateIn: () => '',
    Button: 'Button',
    Tooltip: 'Tooltip',
    Link: 'Link',
    Html: 'Html',
    Help: 'Help',
    Failure: 'Failure',
    UnresolvedSources: 'UnresolvedSources',
    mount: '',
    onFormatKey: () => {},
    CharCount: 'CharCount',
    DraftCounter: 'DraftCounter',
    boxClass: () => undefined,
    jsx: (type: unknown, props: Record<string, any>, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    Fragment: 'Fragment',
    useNavigate: () => async () => {},
    useLiveQuery: () => ({}),
    hoppers: {},
    stripStaleUploads: (text: string) => text,
    initiallyOpen: () => false,
    useUpload: () => ({}),
    useTextTools: () => ({}),
    useHeldOut: (text: string, _c: unknown, _i: unknown, edit: (t: string) => void) => ({ box: text, change: edit, notice: null }),
    confirm: async () => true,
  };

  const compiled = ts.transpileModule(itemRowCode, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'jsx', jsxFragmentFactory: 'Fragment' },
  }).outputText;
  const ItemRow = new Function(...Object.keys(bindings), `${compiled}\nreturn ItemRow;`)(...Object.values(bindings));

  let item = {
    id: '0123456789abcdefghjkmnpqrs',
    contentMd: initialContent,
    revision: 1,
    kind: initialKind,
    status: 'draft',
    version: 0,
    dirty: false,
    media: [],
    publishedMedia: [],
    pins: [],
    created: '2026-12-30T00:00:00Z',
    updated: '2026-12-30T00:00:00Z',
  };

  return {
    previewCalls,
    setPreviewHtml(html: string) { previewHtml = html; },
    setContent(contentMd: string) { item = { ...item, contentMd }; },
    render() { cursor = 0; return ItemRow({ item, onPublished() {} }); },
    async settle() {
      await Promise.all(pending.splice(0));
      await Promise.resolve();
    },
  };
}

test('expanded Compose card resolves [[id]] links via server preview without fetching while collapsed', async () => {
  const refId = '3qpdqm2hqd17tb15y444tqrnr2';
  const h = harness(`# Highlights\n\n[[${refId}]]`, 'thread');
  h.setPreviewHtml('<h1>Highlights</h1><p><a href="/t/3qpdqm2hqd17tb15y444tqrnr2/">Building blygoth</a></p>');

  // Collapsed row with own prose does not call /api/preview.
  const collapsed = h.render();
  expect(h.previewCalls).toHaveLength(0);

  // Expanding the card triggers /api/preview and renders resolved HTML.
  const headBtn = find(collapsed, (n) => n.type === 'button' && n.props.className === 'item-head');
  headBtn.props.onClick();
  h.render();
  expect(h.previewCalls).toHaveLength(1);
  expect(h.previewCalls[0]).toEqual({
    contentMd: `# Highlights\n\n[[${refId}]]`,
    itemId: '0123456789abcdefghjkmnpqrs',
    kind: 'thread',
  });

  await h.settle();
  const expanded = h.render();
  const htmlNode = find(expanded, (n) => n.type === 'Html');
  expect(htmlNode.props.html).toContain('Building blygoth');
  expect(htmlNode.props.html).not.toContain(`[[${refId}]]`);
});

test('expanded card without references skips /api/preview and renders local markdown directly', async () => {
  const h = harness('# Plain draft\n\nNo references here.', 'fragment');
  const collapsed = h.render();
  find(collapsed, (n) => n.type === 'button' && n.props.className === 'item-head').props.onClick();
  const expanded = h.render();
  expect(h.previewCalls).toHaveLength(0);
  const htmlNode = find(expanded, (n) => n.type === 'Html');
  expect(htmlNode.props.html).toContain('No references here.');
});

test('stale resolved preview is discarded when contentMd changes and references are removed', async () => {
  const refId = '3qpdqm2hqd17tb15y444tqrnr2';
  const h = harness(`# Highlights\n\n[[${refId}]]`, 'thread');
  h.setPreviewHtml('<h1>Highlights</h1><p><a href="/t/3qpdqm2hqd17tb15y444tqrnr2/">Building blygoth</a></p>');

  const collapsed = h.render();
  find(collapsed, (n) => n.type === 'button' && n.props.className === 'item-head').props.onClick();
  h.render();
  await h.settle();
  expect(find(h.render(), (n) => n.type === 'Html').props.html).toContain('Building blygoth');

  // Remove the reference: stale resolved HTML must not linger.
  h.setContent('# Highlights\n\nUpdated prose only.');
  const updated = h.render();
  const htmlNode = find(updated, (n) => n.type === 'Html');
  expect(htmlNode.props.html).toContain('Updated prose only.');
  expect(htmlNode.props.html).not.toContain('Building blygoth');
});

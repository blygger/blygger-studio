// Typed data blocks as cards (src/data-cards.ts). The rule the page runs,
// compiled from the same string EMBED_SCRIPT ships. The DOM half is exercised
// in a real browser by e2e/data-cards.spec.ts.
import { describe, expect, it } from 'vitest';
import { DATA_CARD_JS, DATA_CARD_MODEL_JS } from '../src/data-cards.ts';
import { EMBED_SCRIPT } from '../src/embeds.ts';

type Model = { type: string; title: string | null; fields: [string, string][]; link: string | null };
const model = new Function(`${DATA_CARD_MODEL_JS}; return dataCardModel;`)() as (type: string, text: string) => Model | null;

describe('dataCardModel, the rule the page runs', () => {
  it('a claim block: the field named like the type is the headline, scalars are rows in order', () => {
    const text = JSON.stringify({
      claim: 'The sun will rise tomorrow.',
      probability: 0.99,
      resolves_by: '2026-12-01',
      tags: ['astronomy', 'sure things'],
      check: { kind: 'manual' },
      commit: `sha256:${'a'.repeat(64)}`,
    });
    expect(model('claim', text)).toEqual({
      type: 'claim',
      title: 'The sun will rise tomorrow.',
      fields: [
        ['probability', '0.99'],
        ['resolves by', '2026-12-01'],
        ['tags', 'astronomy, sure things'],
        ['commit', `sha256:${'a'.repeat(13)}…${'a'.repeat(8)}`],
      ],
      link: null,
    });
  });

  it('any type gets a card; nothing is specific to claims', () => {
    expect(model('recipe', '{"servings": 4, "vegetarian": true, "notes": ""}')).toEqual({
      type: 'recipe', title: null, fields: [['servings', '4'], ['vegetarian', 'yes']], link: null,
    });
  });

  it('display hints replace the derived headline and rows', () => {
    const text = JSON.stringify({
      claim: 'ignored as headline',
      probability: 0.7,
      display: { title: 'Seventy percent', fields: [['Odds', '7 in 10'], ['bad'], [3, 'x'], ['Nested', { a: 1 }]], link: 'https://example.com/x' },
    });
    expect(model('claim', text)).toEqual({ type: 'claim', title: 'Seventy percent', fields: [['Odds', '7 in 10']], link: 'https://example.com/x' });
  });

  it.each([
    'javascript:alert(1)',
    'http://example.com/',
    'https://user:pw@example.com/',
    'not a url',
  ])('a display link that is not plain https is dropped: %s', (link) => {
    expect(model('claim', JSON.stringify({ claim: 'x', display: { link } }))?.link).toBeNull();
  });

  it.each([
    ['json', '{"a": 1}'],
    ['javascript', '{"a": 1}'],
    ['', '{"a": 1}'],
    ['claim', 'not json'],
    ['claim', '[1, 2]'],
    ['claim', '"a string"'],
    ['claim', 'null'],
    ['claim', '{}'],
    ['claim', '{"only": {"nested": true}}'],
    ['claim', JSON.stringify({ claim: 'x'.repeat(20001) })],
    ['Bad Type!', '{"a": 1}'],
  ])('no card for type %j with %s', (type, text) => {
    expect(model(type, text)).toBeNull();
  });

  it('caps rows and long values', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]));
    expect(model('data', JSON.stringify(many))!.fields).toHaveLength(12);
    const long = model('data', JSON.stringify({ text: 'word '.repeat(200) }))!.fields[0][1];
    expect(long.length).toBe(280);
    expect(long.endsWith('…')).toBe(true);
  });

  it('values are returned as text for textContent, never interpreted', () => {
    expect(model('note', '{"note": "<img src=x onerror=alert(1)>"}')!.title).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('the card script', () => {
  it('ships inside the public embed script', () => {
    expect(EMBED_SCRIPT).toContain(DATA_CARD_MODEL_JS);
    expect(EMBED_SCRIPT).toContain(DATA_CARD_JS);
    expect(() => new Function(EMBED_SCRIPT)).not.toThrow();
  });
});

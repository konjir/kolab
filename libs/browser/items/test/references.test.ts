import { describe, expect, test } from 'vitest';
import { CHANNEL_KIND, type ItemKind } from '@konjir/items';
import { References } from '../src/references.ts';
import { caretOutside, deleteRefBefore, insertRef } from '../src/composer.ts';
import { batchReads } from '../src/context.svelte.ts';
import { hintOf, metaOf } from '../src/format.ts';

const O = 'https://konnect.example.com';
const A = '01J0000000000000000000000A';
const B = '01J0000000000000000000000B';
const ARTIFACT: ItemKind = { kind: 'artifact', link: /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/artifacts\/([0-9A-HJKMNP-TV-Z]{26})(?:\?v=(\d{1,6}))?/ };
const UPLOAD: ItemKind = { kind: 'upload', link: /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/uploads\/([0-9A-HJKMNP-TV-Z]{26})\/([^\s?#]+)/ };
const refs = new References([CHANNEL_KIND, ARTIFACT, UPLOAD], { origin: O, team: 'hub' }, ['general', 'deploy']);
const art = (id = A) => `${O}/hub/artifacts/${id}`;

describe('finding references', () => {
  test('a markdown link is the whole reference, its label read; a bare link is itself', () => {
    const text = `See [Deploy \\[v2\\] runbook](${art()}) and ${art(B)}?v=3.`;
    const found = refs.find(text);
    expect(found.map((r) => [r.kind, r.id, r.version, r.label, r.raw])).toStrictEqual([
      ['artifact', A, null, 'Deploy [v2] runbook', `[Deploy \\[v2\\] runbook](${art()})`],
      ['artifact', B, 3, undefined, `${art(B)}?v=3`],
    ]);
    expect(text.slice(found[0]!.start, found[0]!.end)).toBe(found[0]!.raw);
  });

  test('a message\'s own link, a channel\'s address at a message, is no channel: it stays the whole address it was written as', () => {
    const link = `${O}/hub/c/channel/general?message=01J0000000000000000000000M`;
    expect(refs.find(`Look: ${link}`)).toStrictEqual([]);
    expect(refs.inline(`Look: ${link} and ${O}/hub/c/channel/general?`).map((p) => (typeof p === 'string' ? p : `<${p.kind}:${p.id}>`))).toStrictEqual([`Look: ${link} and `, '<channel:general>', '?']);
  });

  test('another host, another team, a relative link or one inside another address is no reference', () => {
    const text = [`${O}.evil/hub/artifacts/${A}`, `https://elsewhere.example/hub/artifacts/${A}`, `${O}/lab/artifacts/${A}`, `/hub/artifacts/${A}`, `https://x.example/?u=${art()}`].join('\n');
    expect(refs.find(text)).toStrictEqual([]);
  });

  test("#name is a channel only when the team has one so called, and not inside a word or a link", () => {
    const found = refs.find('ship it in #deploy, not #nowhere; a#general or /x#general or &#35; neither');
    expect(found.map((r) => [r.kind, r.id, r.raw])).toStrictEqual([['channel', 'deploy', '#deploy']]);
  });

  test('a channel inside an artifact link\'s label stays the label', () => {
    expect(refs.find(`[Notes for #deploy](${art()})`).map((r) => r.kind)).toStrictEqual(['artifact']);
  });

  test('inline: the words and the references between them, in order', () => {
    const pieces = refs.inline(`a #general b [X](${art()}) c`);
    expect(pieces.map((p) => (typeof p === 'string' ? p : `<${p.kind}:${p.label ?? p.id}>`))).toStrictEqual(['a ', '<channel:general>', ' b ', '<artifact:X>', ' c']);
  });

  test('links: those to read, each once, never a channel', () => {
    expect(refs.links(`#general ${art()} [again](${art()}) ${O}/hub/uploads/${B}/a.png`)).toStrictEqual([art(), `${O}/hub/uploads/${B}/a.png`]);
  });
});

describe('cards and chips', () => {
  test('on a line of its own a card, with the server\'s 📎 caption above it left out; inside a sentence a chip', () => {
    const text = `The plan, for review\n📎 Launch plan · document\n${art()}\nAnd inline [X](${art(B)}) here.`;
    expect(refs.layout(text)).toStrictEqual([
      { type: 'text', text: 'The plan, for review' },
      { type: 'card', ref: expect.objectContaining({ id: A }) },
      { type: 'text', text: `And inline [X](${art(B)}) here.` },
    ]);
  });

  test('every reference on its own line is a card, up to three; four are all chips', () => {
    const three = [A, B, A].map((id) => `[t](${art(id)})`).join('\n');
    expect(refs.layout(three).filter((b) => b.type === 'card')).toHaveLength(3);
    const four = `${three}\n${art(B)}`;
    expect(refs.layout(four)).toStrictEqual([{ type: 'text', text: four }]);
  });

  test("a channel is never a card, and a link inside a fence is no reference", () => {
    expect(refs.layout('#general')).toStrictEqual([{ type: 'text', text: '#general' }]);
    const fenced = `\`\`\`\n${art()}\n\`\`\``;
    expect(refs.layout(fenced)).toStrictEqual([{ type: 'text', text: fenced }]);
  });

  test('nothing inside code is a reference: a fence, or inline code; what is outside still is', () => {
    const text = `\`\`\`\n#general ${art()}\n\`\`\`\nrun \`curl ${art(B)}\` in #deploy, or \`\`#general\`\`, then [X](${art()})`;
    expect(refs.find(text).map((r) => r.kind === 'channel' ? `#${r.id}` : r.id)).toStrictEqual(['#deploy', A]);
    expect(refs.inline('see `#general` and #general').filter((p) => typeof p !== 'string')).toHaveLength(1);
    expect(refs.links(`\`${art()}\``)).toStrictEqual([]);
  });

  test('a message that is only a card has no words', () => {
    expect(refs.layout(`📎 X · document\n${art()}`)).toStrictEqual([{ type: 'card', ref: expect.objectContaining({ id: A }) }]);
  });
});

describe('the composer', () => {
  const ref = `[Deploy runbook](${art()})`;
  test('Backspace just after a reference deletes it whole; elsewhere it is the field\'s', () => {
    const text = `see ${ref} now`;
    const after = 4 + ref.length;
    expect(deleteRefBefore(text, after)).toStrictEqual({ text: 'see  now', cursor: 4 });
    expect(deleteRefBefore(text, after + 1)).toBeUndefined();
    expect(deleteRefBefore(text, after - 1)).toBeUndefined();
  });

  test('the caret never rests inside an address: on to its end, or back to its label', () => {
    const text = `see ${ref}`;
    const inside = text.indexOf('https') + 5;
    expect(caretOutside(text, inside)).toBe(text.length);
    expect(caretOutside(text, inside, 'start')).toBe(text.indexOf(']('));
    expect(caretOutside(text, 6)).toBe(6);
    expect(caretOutside(text, text.length)).toBe(text.length);
  });

  test('inserting puts a space after, unless one is there', () => {
    expect(insertRef('a #dep b', 2, 6, ref)).toStrictEqual({ text: `a ${ref} b`, cursor: 2 + ref.length + 1 });
    expect(insertRef('a #dep', 2, 6, ref)).toStrictEqual({ text: `a ${ref} `, cursor: 2 + ref.length + 1 });
  });
});

describe('reading', () => {
  test('links asked for in one turn are read in one call, each answered in its own', async () => {
    const calls: string[][] = [];
    const load = batchReads(async (links) => { calls.push(links); return links.map((link) => ({ link, state: 'gone' as const })); });
    const got = await Promise.all([load('a'), load('b'), load('a')]);
    expect(calls).toStrictEqual([['a', 'b']]);
    expect(got.map((r) => r.link)).toStrictEqual(['a', 'b', 'a']);
  });

  test('a server that fails every read fails each link, in a few calls', async () => {
    let calls = 0;
    const load = batchReads(async () => { calls++; throw new Error('offline'); });
    await expect(load('a')).rejects.toThrow('offline');
    const many = Array.from({ length: 50 }, (_, i) => load(`l${i}`));
    for (const p of many) await expect(p).rejects.toThrow('offline');
    expect(calls).toBe(1 + 3);
  });

  test('one link the server refuses fails no other: it is unknown, the rest are read', async () => {
    const calls: string[][] = [];
    const load = batchReads(async (links) => {
      calls.push(links);
      if (links.includes('bad')) throw new Error('links[3]: too long');
      return links.map((link) => ({ link, state: 'gone' as const }));
    });
    const names = ['a', 'b', 'c', 'bad', 'd', 'e', 'f', 'g'];
    const got = await Promise.all(names.map((l) => load(l)));
    expect(got.map((r) => `${r.link}:${r.state}`)).toStrictEqual(names.map((l) => `${l}:${l === 'bad' ? 'unknown' : 'gone'}`));
    expect(calls.length).toBeLessThanOrEqual(1 + 2 * Math.ceil(Math.log2(names.length)));
  });
});

describe('words', () => {
  const item = { kind: 'artifact', id: A, title: 'T', href: art(), ref: '', where: { label: '@bo', to: 'bo' }, by: 'bo', at: new Date(Date.now() - 3 * 86_400_000).toISOString(), glyph: 'markdown', detail: 'Document · v3' };
  test("a row's line: detail · where · by · age", () => {
    expect(metaOf(item)).toBe('Document · v3 · @bo · bo · 3d');
  });
  test('the hint: only for a direct conversation other than the one written in', () => {
    expect(hintOf(item, '#general')).toBe('Only you and @bo can open this');
    expect(hintOf(item, 'bo')).toBeUndefined();
    expect(hintOf({ ...item, where: { label: '@ann-claude and @cy', to: null } }, '#general')).toBe('Only @ann-claude and @cy can open this');
    expect(hintOf({ ...item, where: { label: '#design', to: '#design' } }, '#general')).toBeUndefined();
  });
});

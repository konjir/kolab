// The items contract on its own (docs/plans/konnect-references.md): kinds registered, links read
// in a message's text (to the installation's origin, in the reader's team, and nothing else), and
// searches and reads dispatched to each kind's provider. The providers here are fakes; the
// server's tests run the real ones.
import { expect, test } from '@jest/globals';
import { CHANNEL_KIND, channelTagsIn, Items, ItemKinds, LINK_MAX, markdownRef, type Item, type ItemProvider } from '../src/index.js';

// As @konjir/artifacts/kinds and @konjir/uploads/links have them.
const ARTIFACT = { kind: 'artifact', link: /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/artifacts\/([0-9A-HJKMNP-TV-Z]{26})(?:\?v=(\d{1,6}))?/ };
const UPLOAD = { kind: 'upload', link: /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/uploads\/([0-9A-HJKMNP-TV-Z]{26})\/([^\s?#]+)/ };
const O = 'https://konnect.example.com';
const at = { origin: O, team: 'hub' };
const A = '01JABCDEFGHJKMNPQRSTVWXYZ0';
const U = '01JZZZZZZZZZZZZZZZZZZZZZZ1';

const kinds = () => new ItemKinds([CHANNEL_KIND, ARTIFACT, UPLOAD]);

test('a link names an item only when it is to the installation\'s origin, in the reader\'s team: a relative one, another host\'s or another team\'s is unknown', () => {
  const k = kinds();
  expect(k.parse(`${O}/hub/artifacts/${A}`, at)).toMatchObject({ kind: 'artifact', team: 'hub', id: A, version: null });
  expect(k.parse(` ${O}/hub/artifacts/${A}?v=3 `, at)).toMatchObject({ kind: 'artifact', id: A, version: 3 });
  expect(k.parse(`${O}/hub/uploads/${U}/deploy.log`, at)).toMatchObject({ kind: 'upload', id: U });
  expect(k.parse(`${O}/hub/c/channel/deploy`, at)).toMatchObject({ kind: 'channel', id: 'deploy' });
  expect(k.parse('#deploy', at)).toMatchObject({ kind: 'channel', id: 'deploy', team: 'hub' });
  for (const bad of [
    `/hub/artifacts/${A}`, `https://evil.example.com/hub/artifacts/${A}`, `${O}.evil.com/hub/artifacts/${A}`, `${O}/other/artifacts/${A}`,
    `${O}/hub/artifacts/nope`, `${O}/hub/artifacts/${A} and more`, '#Deploy', '# deploy', '', `${O}/hub/c/dm/bo`,
  ]) expect(k.parse(bad, at)).toBeUndefined();
  // Nothing at all without an origin to check against.
  expect(k.parse(`${O}/hub/artifacts/${A}`, { origin: '', team: 'hub' })).toBeUndefined();
});

test('a channel\'s address with a query after it is an address of something in the channel (a message\'s own link), not the channel', () => {
  const k = kinds();
  const message = `${O}/hub/c/channel/deploy?message=01J0000000000000000000000M`;
  expect(k.parse(message, at)).toBeUndefined();
  expect(k.scan(`See ${message} and ${O}/hub/c/channel/deploy?pins=%23deploy.`, at)).toStrictEqual([]);
  // A question's mark after the channel's link is the sentence's.
  expect(k.scan(`Is it in ${O}/hub/c/channel/deploy? Or ${O}/hub/c/channel/general?`, at).map((r) => r.link)).toStrictEqual([`${O}/hub/c/channel/deploy`, `${O}/hub/c/channel/general`]);
});

test('scanning a message finds every reference of every kind, in order: in a sentence, on a line of its own, or as a markdown link\'s address', () => {
  const text = [
    `See [Deploy runbook](${O}/hub/artifacts/${A}?v=2), and the log:`,
    `${O}/hub/uploads/${U}/deploy-1214.log`,
    `Also ${O}/hub/c/channel/deploy. Not https://evil.example.com/hub/artifacts/${A}, nor /hub/artifacts/${A},`,
    `nor ${O}/other/artifacts/${A}, nor https://x.example.com/?u=${O}/hub/artifacts/${A}.`,
  ].join('\n');
  const found = kinds().scan(text, at);
  expect(found.map((r) => [r.kind, r.id, r.version, r.link])).toStrictEqual([
    ['artifact', A, 2, `${O}/hub/artifacts/${A}?v=2`],
    ['upload', U, null, `${O}/hub/uploads/${U}/deploy-1214.log`],
    ['channel', 'deploy', null, `${O}/hub/c/channel/deploy`],
  ]);
  // An upload's link in a markdown link keeps its name, not the `)`.
  expect(kinds().scan(`[log](${O}/hub/uploads/${U}/a.log)`, at).map((r) => r.link)).toStrictEqual([`${O}/hub/uploads/${U}/a.log`]);
  expect(kinds().scan('', at)).toStrictEqual([]);
});

test('a channel\'s name in a message: #name, once each, never inside a word or a link', () => {
  expect(channelTagsIn('ship it in #deploy, then #general (#deploy again) a#b /x#y &#35; #Caps #ok-2')).toStrictEqual([
    { name: 'deploy', index: 11 }, { name: 'general', index: 25 }, { name: 'ok-2', index: 71 },
  ]);
});

test('kinds are registered once each, in order', () => {
  const k = kinds();
  expect(k.names).toStrictEqual(['channel', 'artifact', 'upload']);
  expect(() => k.add({ kind: 'artifact', link: /x/ })).toThrow('items of kind artifact are registered already');
  expect(() => k.add({ kind: 'Bad Kind', link: /x/ })).toThrow(/lowercase/);
});

test('a reference\'s markdown: the title on one line, its brackets escaped', () => {
  expect(markdownRef('Plan [draft]\nv2', `${O}/hub/artifacts/${A}`)).toBe(`[Plan \\[draft\\] v2](${O}/hub/artifacts/${A})`);
});

function item(kind: string, id: string, title: string): Item {
  return { kind, id, title, href: `${O}/hub/${kind}/${id}`, ref: `[${title}](${O}/hub/${kind}/${id})`, where: { label: '#general', to: '#general' }, by: 'bo', at: '2026-12-17T00:00:00.000Z', glyph: 'file' };
}

test('Items dispatches a search to each kind asked for, in their order, and reads each link with one call per kind: forbidden, gone and unknown say nothing more', async () => {
  const calls: string[] = [];
  const provider = (kind: string, link: RegExp, states: Record<string, Item | 'forbidden' | 'gone'>): ItemProvider => ({
    kind, link,
    async search(token, q) { calls.push(`${kind} search ${token} ${q.query} ${q.in ?? '-'} ${q.limit}`); return [item(kind, 'x', q.query), item(kind, 'y', q.query)]; },
    async resolve(token, ids) { calls.push(`${kind} resolve ${ids.join(',')}`); return new Map(ids.filter((i) => states[i]).map((i) => [i, states[i]!])); },
  });
  const B = '01JBBBBBBBBBBBBBBBBBBBBBB2';
  const G = '01JGGGGGGGGGGGGGGGGGGGGGG3';
  const items = new Items(new ItemKinds<ItemProvider>([
    provider('artifact', ARTIFACT.link, { [A]: item('artifact', A, 'Runbook'), [B]: 'forbidden', [G]: 'gone' }),
    provider('upload', UPLOAD.link, {}),
  ]), async () => at);

  const found = await items.find('t', { query: '#dep', in: '#general', limit: 1 });
  expect(found.kinds).toStrictEqual(['artifact', 'upload']);
  expect(found.items.map((i) => `${i.kind}:${i.id}`)).toStrictEqual(['artifact:x', 'upload:x']);
  expect(calls.splice(0)).toStrictEqual(['artifact search t dep #general 1', 'upload search t dep #general 1']);
  expect((await items.find('t', { kinds: ['upload', 'nothing'] })).items.map((i) => i.kind)).toStrictEqual(['upload', 'upload']);
  calls.splice(0);

  const links = [`${O}/hub/artifacts/${A}`, `${O}/hub/artifacts/${B}`, `${O}/hub/artifacts/${G}`, `${O}/hub/artifacts/${A}?v=2`, `${O}/other/artifacts/${A}`, 'nonsense', `${O}/hub/uploads/${U}/a.log`];
  const { results } = await items.read('t', links);
  expect(results).toStrictEqual([
    { link: links[0], state: 'ok', item: item('artifact', A, 'Runbook') },
    { link: links[1], state: 'forbidden' },
    { link: links[2], state: 'gone' },
    { link: links[3], state: 'ok', item: item('artifact', A, 'Runbook') },
    { link: links[4], state: 'unknown' },
    { link: links[5], state: 'unknown' },
    { link: links[6], state: 'unknown' },
  ]);
  expect(calls).toStrictEqual([`artifact resolve ${A},${B},${G}`, `upload resolve ${U}`]);
  calls.splice(0);

  // A link too long to be a reference is unknown, and the others in the same read are read as ever.
  const long = `${O}/hub/uploads/${U}/${'x'.repeat(3000)}.log`;
  expect((await items.read('t', [long, links[0]!])).results).toStrictEqual([
    { link: long, state: 'unknown' },
    { link: links[0], state: 'ok', item: item('artifact', A, 'Runbook') },
  ]);
  expect(calls).toStrictEqual([`artifact resolve ${A}`]);
});

test('a link longer than LINK_MAX is no reference: scanning leaves it as words, and parsing it gives nothing', () => {
  const long = `${O}/hub/uploads/${U}/${'x'.repeat(LINK_MAX)}.log`;
  const short = `${O}/hub/artifacts/${A}`;
  expect(kinds().scan(`see ${long} and ${short}`, at).map((r) => r.link)).toStrictEqual([short]);
  expect(kinds().parse(long, at)).toBeUndefined();
  const justFits = `${O}/hub/uploads/${U}/${'x'.repeat(LINK_MAX - `${O}/hub/uploads/${U}/`.length)}`;
  expect(justFits).toHaveLength(LINK_MAX);
  expect(kinds().scan(justFits, at)).toHaveLength(1);
});

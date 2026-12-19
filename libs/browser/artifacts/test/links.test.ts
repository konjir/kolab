import { describe, expect, test } from 'vitest';
import { artifactHref, artifactInMessage, artifactsHref, closedHref, panelHref, panelOf, versionOf } from '../src/links.ts';
import { isFrame, isVersioned } from '../src/offline.ts';

const ID = '01JF3Z8Q4W5E6R7T8Y9V0K1M2P';
const ORIGIN = 'https://konnect.example';

describe('a message\'s artifact', () => {
  test('the server\'s card: the 📎 line and the link go, the words before them stay', () => {
    const text = `Here is the plan.\n\n📎 Pricing page · page\n${ORIGIN}/hub/artifacts/${ID}`;
    expect(artifactInMessage(text, 'hub', ORIGIN)).toStrictEqual({ ref: { team: 'hub', id: ID, version: null }, words: 'Here is the plan.' });
  });

  test('a card alone leaves no words; an update\'s card names its version', () => {
    expect(artifactInMessage(`📎 Pricing page · page · v2\n${ORIGIN}/hub/artifacts/${ID}`, 'hub', ORIGIN)).toStrictEqual({ ref: { team: 'hub', id: ID, version: null }, words: '' });
    expect(artifactInMessage(`📎 Updated Pricing page to v3\n${ORIGIN}/hub/artifacts/${ID}?v=3`, 'hub', ORIGIN))
      .toStrictEqual({ ref: { team: 'hub', id: ID, version: 3 }, words: '' });
  });

  test('a link pasted on its own line is a card; one in a sentence stays in it', () => {
    expect(artifactInMessage(`look:\n${ORIGIN}/hub/artifacts/${ID}?v=2\nthoughts?`, 'hub', ORIGIN))
      .toStrictEqual({ ref: { team: 'hub', id: ID, version: 2 }, words: 'look:\nthoughts?' });
    expect(artifactInMessage(`see ${ORIGIN}/hub/artifacts/${ID} for it`, 'hub', ORIGIN))
      .toStrictEqual({ ref: { team: 'hub', id: ID, version: null }, words: `see ${ORIGIN}/hub/artifacts/${ID} for it` });
    expect(artifactInMessage(`/hub/artifacts/${ID}`, 'hub', ORIGIN)?.ref.id).toBe(ID);
  });

  test('another team\'s, another installation\'s, or a path inside another address: no card', () => {
    expect(artifactInMessage(`${ORIGIN}/ops/artifacts/${ID}`, 'hub', ORIGIN)).toBeUndefined();
    expect(artifactInMessage(`https://elsewhere.example/hub/artifacts/${ID}`, 'hub', ORIGIN)).toBeUndefined();
    expect(artifactInMessage(`https://elsewhere.example/x/hub/artifacts/${ID}`, 'hub', ORIGIN)).toBeUndefined();
    expect(artifactInMessage('no artifact here', 'hub', ORIGIN)).toBeUndefined();
    expect(artifactInMessage(`${ORIGIN}/hub/artifacts/not-an-id`, 'hub', ORIGIN)).toBeUndefined();
  });

  test('the first of this team\'s, past one of another team\'s', () => {
    const text = `${ORIGIN}/ops/artifacts/${ID}\n📎 Notes · document\n${ORIGIN}/hub/artifacts/${ID}`;
    expect(artifactInMessage(text, 'hub', ORIGIN)).toStrictEqual({ ref: { team: 'hub', id: ID, version: null }, words: `${ORIGIN}/ops/artifacts/${ID}` });
  });
});

describe('artifacts\' addresses in the app', () => {
  test('its own page, and the lists', () => {
    expect(artifactHref('hub', ID)).toBe(`/hub/artifacts/${ID}`);
    expect(artifactHref('hub', ID, 2)).toBe(`/hub/artifacts/${ID}?v=2`);
    expect(artifactsHref('hub')).toBe('/hub/artifacts');
    expect(artifactsHref('hub', '#general')).toBe('/hub/artifacts?in=%23general');
  });

  test('the desk\'s panel in the address, beside what is there, and closed again', () => {
    const url = new URL(`${ORIGIN}/hub/c/channel/general?message=m4`);
    const open = panelHref(url, ID, 3);
    expect(open).toBe(`/hub/c/channel/general?message=m4&artifact=${ID}&v=3`);
    const at = new URL(open, ORIGIN);
    expect(panelOf(at)).toStrictEqual({ id: ID, version: 3 });
    expect(panelHref(at, ID)).toBe(`/hub/c/channel/general?message=m4&artifact=${ID}`);
    expect(closedHref(at)).toBe('/hub/c/channel/general?message=m4');
    expect(closedHref(new URL(`${ORIGIN}/hub/c/channel/general?artifact=${ID}`))).toBe('/hub/c/channel/general');
    expect(panelOf(new URL(`${ORIGIN}/hub?artifact=nonsense`))).toBeUndefined();
    expect([versionOf('2'), versionOf('0'), versionOf('x'), versionOf(null)]).toStrictEqual([2, null, null, null]);
  });

  test('the service worker keeps a version\'s bytes, never a download, a latest, or a frame', () => {
    const u = (p: string) => new URL(`${ORIGIN}${p}`);
    expect(isVersioned(u(`/api/teams/hub/artifacts/${ID}/content?v=2`))).toBe(true);
    expect(isVersioned(u(`/api/teams/hub/artifacts/${ID}/content`))).toBe(false);
    expect(isVersioned(u(`/api/teams/hub/artifacts/${ID}/content?v=2&download=1`))).toBe(false);
    expect(isVersioned(u(`/api/teams/hub/artifacts/${ID}/frame?v=2`))).toBe(false);
    expect(isFrame(u(`/api/teams/hub/artifacts/${ID}/frame?v=2`))).toBe(true);
    expect(isFrame(u('/api/public/artifacts/tok/frame'))).toBe(true);
    expect(isFrame(u(`/api/teams/hub/artifacts/${ID}/content`))).toBe(false);
  });
});

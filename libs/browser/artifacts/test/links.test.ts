import { describe, expect, test } from 'vitest';
import { artifactHref, artifactsHref, closedHref, panelHref, panelOf, versionOf } from '../src/links.ts';
import { isFrame, isVersioned } from '../src/offline.ts';

const ID = '01JF3Z8Q4W5E6R7T8Y9V0K1M2P';
const ORIGIN = 'https://konnect.example';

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

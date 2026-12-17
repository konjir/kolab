import { describe, expect, test } from 'vitest';
import { ArtifactHttpError, artifactsApi, publicArtifactApi, uploadHeaders, type Fetch } from '../src/api.ts';

/** A fetch that records each call and answers with `answer`. */
function recorder(answer: (url: string, init: RequestInit) => Response = () => Response.json({})) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f: Fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return answer(url, init);
  };
  return { calls, f };
}

describe('the artifacts API client', () => {
  test('addresses: the team by its path, a version by ?v, a download by download=1', () => {
    const api = artifactsApi('hub', { origin: 'https://konnect.example', fetch: recorder().f });
    expect(api.contentUrl('01J0000000000000000000000A', 3)).toBe('https://konnect.example/api/teams/hub/artifacts/01J0000000000000000000000A/content?v=3');
    expect(api.contentUrl('01J0000000000000000000000A', null, true)).toBe('https://konnect.example/api/teams/hub/artifacts/01J0000000000000000000000A/content?download=1');
    expect(api.frameUrl('01J0000000000000000000000A', 2)).toBe('https://konnect.example/api/teams/hub/artifacts/01J0000000000000000000000A/frame?v=2');
    expect(artifactsApi('a team').contentUrl('X')).toBe('/api/teams/a%20team/artifacts/X/content');
  });

  test('publishes the raw bytes as octet-stream, what they are in URI-encoded konnect-* headers', async () => {
    const { calls, f } = recorder(() => Response.json({ artifact: { id: 'A' }, message: 'm1' }, { status: 201 }));
    const out = await artifactsApi('hub', { fetch: f }).publish('# Hello', { to: '#general', title: 'Plan: Q1 · draft', kind: 'markdown', message: 'here it is\nsee', replyTo: 'm0' });
    expect(out).toStrictEqual({ artifact: { id: 'A' }, message: 'm1' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/teams/hub/artifacts');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.body).toBe('# Hello');
    expect(calls[0]!.init.headers).toStrictEqual({
      'content-type': 'application/octet-stream',
      'konnect-to': '%23general',
      'konnect-title': 'Plan%3A%20Q1%20%C2%B7%20draft',
      'konnect-kind': 'markdown',
      'konnect-message': 'here%20it%20is%0Asee',
      'konnect-reply-to': 'm0',
    });
  });

  test('a Uint8Array is sent as a Blob; a new version goes to …/versions', async () => {
    const { calls, f } = recorder(() => Response.json({ artifact: {}, message: null }, { status: 201 }));
    await artifactsApi('hub', { fetch: f }).addVersion('A1', new Uint8Array([1, 2, 3]), { fileName: 'x.bin' });
    expect(calls[0]!.url).toBe('/api/teams/hub/artifacts/A1/versions');
    expect(calls[0]!.init.body).toBeInstanceOf(Blob);
    expect((calls[0]!.init.body as Blob).size).toBe(3);
    expect(uploadHeaders({ fileName: 'x.bin' })).toStrictEqual({ 'content-type': 'application/octet-stream', 'konnect-file-name': 'x.bin' });
  });

  test('lists with its filters, reads one with a version and text, and changes it as JSON', async () => {
    const { calls, f } = recorder();
    const api = artifactsApi('hub', { fetch: f });
    await api.list({ in: '#general', madeBy: 'ann', limit: 20 });
    await api.get('A1', { version: 2, text: true });
    await api.get('A1');
    await api.share('A1', { public: true, version: 2 });
    await api.setEdit('A1', 'members');
    await api.remove('A1');
    expect(calls.map((c) => `${c.init.method ?? 'GET'} ${c.url}`)).toStrictEqual([
      'GET /api/teams/hub/artifacts?in=%23general&made_by=ann&limit=20',
      'GET /api/teams/hub/artifacts/A1?v=2&text=1',
      'GET /api/teams/hub/artifacts/A1',
      'POST /api/teams/hub/artifacts/A1/share',
      'POST /api/teams/hub/artifacts/A1/edit',
      'DELETE /api/teams/hub/artifacts/A1',
    ]);
    expect(calls[3]!.init.body).toBe('{"public":true,"version":2}');
    expect(calls[3]!.init.headers).toStrictEqual({ 'content-type': 'application/json' });
    expect(calls[4]!.init.body).toBe('{"edit":"members"}');
  });

  test('a refusal throws the server\'s words, its status and code; 404 and 403 are missing', async () => {
    const { f } = recorder((url) => (url.endsWith('/gone')
      ? Response.json({ error: 'not_found', message: 'no such artifact' }, { status: 404 })
      : Response.json({ error: 'too_large', message: 'a version holds at most 10 bytes' }, { status: 413 })));
    const api = artifactsApi('hub', { fetch: f });
    const gone = await api.get('gone').catch((e: unknown) => e);
    expect(gone).toBeInstanceOf(ArtifactHttpError);
    expect(gone).toMatchObject({ status: 404, code: 'not_found', message: 'no such artifact', missing: true });
    const big = await api.publish('xxxxxxxxxxxx', { to: '#general' }).catch((e: unknown) => e);
    expect(big).toMatchObject({ status: 413, code: 'too_large', message: 'a version holds at most 10 bytes', missing: false });
  });

  test('signed out (401) says so, whatever the body', async () => {
    const { f } = recorder(() => new Response('nope', { status: 401 }));
    await expect(artifactsApi('hub', { fetch: f }).list()).rejects.toMatchObject({ status: 401, message: 'you are signed out: sign in again' });
  });

  test('text and bytes come from the content address; a failure there throws', async () => {
    const { calls, f } = recorder((url) => (url.includes('v=9') ? Response.json({ error: 'not_found', message: 'no version 9' }, { status: 404 }) : new Response('hello')));
    const api = artifactsApi('hub', { fetch: f });
    expect(await api.text('A1', 1)).toBe('hello');
    expect(await (await api.blob('A1', 1)).text()).toBe('hello');
    await expect(api.text('A1', 9)).rejects.toMatchObject({ status: 404 });
    expect(calls[0]!.url).toBe('/api/teams/hub/artifacts/A1/content?v=1');
  });

  test('a public link: no cookie sent, and its own addresses', async () => {
    const { calls, f } = recorder(() => Response.json({ id: 'A', title: 'T' }));
    const api = publicArtifactApi('tok_en', { fetch: f });
    expect(await api.get()).toStrictEqual({ id: 'A', title: 'T' });
    expect(calls[0]).toStrictEqual({ url: '/api/public/artifacts/tok_en', init: { credentials: 'omit' } });
    expect(api.contentUrl()).toBe('/api/public/artifacts/tok_en/content');
    expect(api.contentUrl(true)).toBe('/api/public/artifacts/tok_en/content?download=1');
    expect(api.frameUrl()).toBe('/api/public/artifacts/tok_en/frame');
  });
});

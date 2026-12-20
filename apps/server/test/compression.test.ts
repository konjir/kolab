// An answer is written once, smaller (docs/plans/konnect-streamline.md, 1.6): a tool's text is its
// structured answer without indentation, and the server compresses what it answers for a client
// that takes it, never an event stream.
import { request } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect, people } from '@konjir/engine/testing';
import { ok } from '../src/results.js';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

interface Answer { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }

function send(port: number, method: string, headers: Record<string, string>, body?: string, stream = false): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path: '/mcp', method, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) } }, (x) => {
      const chunks: Buffer[] = [];
      x.on('data', (c: Buffer) => {
        chunks.push(c);
        // An event stream stays open: its first event is enough.
        if (String(x.headers['content-type']).startsWith('text/event-stream') && stream) { x.destroy(); resolve({ status: x.statusCode!, headers: x.headers, body: Buffer.concat(chunks) }); }
      });
      x.on('end', () => resolve({ status: x.statusCode!, headers: x.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

test('ok() writes its text without indentation, beside the same answer structured', () => {
  const answer = ok({ team: 'hub', items: [{ id: 1 }] });
  expect(answer.content[0]!.text).toBe('{"team":"hub","items":[{"id":1}],"kolab":"hub"}');
  expect(JSON.parse(answer.content[0]!.text)).toStrictEqual(answer.structuredContent);
});

test('an answer is compressed for a client that takes it; one that doesn\'t gets it as it is; an event stream never is', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['ann', 'bo']);
  const ann = await konnect.openSession('ann');
  const server = await startServer({ port: 0, adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const port = Number(new URL(server.url).port);
  const list = (headers: Record<string, string>, accept = 'application/json, text/event-stream') => send(port, 'POST', {
    authorization: `Bearer ${ann}`, 'content-type': 'application/json', accept, 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/list', ...headers,
  }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }));

  const plain = await list({});
  const gzipped = await list({ 'accept-encoding': 'gzip' });
  expect([plain.status, plain.headers['content-type'], plain.headers['content-encoding']]).toStrictEqual([200, expect.stringMatching(/^application\/json/), undefined]);
  expect([gzipped.status, gzipped.headers['content-type'], gzipped.headers['content-encoding']]).toStrictEqual([200, expect.stringMatching(/^application\/json/), 'gzip']);
  expect(gunzipSync(gzipped.body).toString()).toBe(plain.body.toString());
  expect(gzipped.body.length).toBeLessThan(plain.body.length / 3);

  // The live stream (subscriptions/listen) is an event stream: never compressed, whatever the client takes.
  const listen = await send(port, 'POST', {
    authorization: `Bearer ${ann}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'accept-encoding': 'gzip',
    'mcp-protocol-version': PROTOCOL, 'mcp-method': 'subscriptions/listen',
  }, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'subscriptions/listen', params: { notifications: { resourceSubscriptions: ['konjir://answers/test/ann'] }, _meta: META } }), true);
  expect([listen.status, listen.headers['content-type'], listen.headers['content-encoding']]).toStrictEqual([200, expect.stringMatching(/^text\/event-stream/), undefined]);
  expect(listen.body.toString()).toMatch(/^(event|data|id|:)/m);
});

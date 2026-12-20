// What a bridge tells the server it is at initialize: konjir-channel-bridge, unless told otherwise.
import { expect, test } from '@jest/globals';
import { createServer, type IncomingMessage } from 'node:http';
import { KonnectBridge } from '../src/bridge.js';

type Info = { name: string; version: string };

/** A server stand-in that records the clientInfo each client sends as it connects, and refuses everything. */
async function recorder() {
  const seen: Info[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      try {
        // initialize's params, or, for 2026-07-28, server/discover's _meta.
        const m = JSON.parse(body) as { params?: { clientInfo?: Info; _meta?: Record<string, unknown> } };
        const info = m.params?.clientInfo ?? m.params?._meta?.['io.modelcontextprotocol/clientInfo'] as Info | undefined;
        if (info) seen.push(info);
      } catch { /* not JSON */ }
      res.writeHead(500).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  return { seen, url, close: () => new Promise((r) => server.close(r)) };
}

const until = async (what: string, ok: () => boolean) => {
  for (const end = Date.now() + 10_000; !ok(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
};

test('a bridge given no clientInfo, as the channel and konnect\'s are, says it is konjir-channel-bridge', async () => {
  const r = await recorder();
  try {
    const bridge = new KonnectBridge({ url: r.url, token: 'kjs_x', forward: async () => undefined, log: () => undefined });
    bridge.start();
    await until('a client to say what it is', () => r.seen.length > 0);
    await bridge.stop();
    expect(r.seen.at(-1)!.name).toBe('konjir-channel-bridge');
  } finally {
    await r.close();
  }
});

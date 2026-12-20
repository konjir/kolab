// The client a request to /mcp names, which McpClients logs.
import { expect, test } from '@jest/globals';
import { clientInfoOf } from '../src/client-info.js';

test('the client a request names: an initialize\'s clientInfo, or the clientInfo in a 2026-07-28 request\'s _meta; none for a batch or a request without one', () => {
  const meta = (info: unknown) => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'konjir_whoami', _meta: { 'io.modelcontextprotocol/clientInfo': info } } });
  expect(clientInfoOf({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'konnect', version: '1' } } })).toStrictEqual({ name: 'konnect', version: '1' });
  expect(clientInfoOf(meta({ name: 'konnect', version: '0.9.0' }))).toStrictEqual({ name: 'konnect', version: '0.9.0' });
  for (const body of [meta('konnect'), meta(undefined), [meta({ name: 'konnect' })], { method: 'tools/call' }, { params: 'x' }, undefined, null, 'konnect']) {
    expect(clientInfoOf(body)).toBeUndefined();
  }
});

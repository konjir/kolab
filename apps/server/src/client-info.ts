/** Where a 2026-07-28 request carries its client's name and version: in its `_meta`, on every request. */
export const CLIENT_INFO_META_KEY = 'io.modelcontextprotocol/clientInfo';

/**
 * The clientInfo a JSON-RPC request to /mcp carries, as the client gave it: a 2025-era initialize's
 * `params.clientInfo`, or the `_meta` envelope a 2026-07-28 client sends on every request (its
 * server/discover, and each call after). Undefined for a batch, or a request with neither.
 */
export function clientInfoOf(body: unknown): { name?: unknown; version?: unknown } | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const params = (body as { params?: { clientInfo?: unknown; _meta?: Record<string, unknown> } }).params;
  if (!params || typeof params !== 'object') return undefined;
  const info = params.clientInfo ?? (params._meta && typeof params._meta === 'object' ? params._meta[CLIENT_INFO_META_KEY] : undefined);
  return info && typeof info === 'object' ? info as { name?: unknown; version?: unknown } : undefined;
}

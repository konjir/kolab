import type { NextFunction, Request, Response } from 'express';

/** What konnect's app in a browser may send to /mcp across origins: what an MCP client sends, and its token. */
export const APP_CORS_REQUEST_HEADERS = ['authorization', 'content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id', 'mcp-method', 'mcp-name', 'last-event-id'];
/** What its script may read of an answer beyond the body. */
export const APP_CORS_EXPOSED_HEADERS = ['mcp-protocol-version', 'mcp-session-id', 'www-authenticate'];

/**
 * /mcp for konnect's app in a browser (docs/plans/konnect-web.md): a request from one of `origins`,
 * each matched as a string, is answered with the CORS headers that let that page read the answer,
 * and its preflight is answered here. Any other origin gets none of them, so its request goes on
 * to the endpoint's own origin check as before.
 *
 * Never `access-control-allow-credentials`: the app sends its token in a header, and a cookie of
 * Kolab's own pages must never travel with a request from another origin's page.
 *
 * `local` is for a Kolab with no public host, whose endpoint takes no browser origin but its own,
 * whatever its port: there the origin, once matched here, is taken off the request, so the
 * endpoint sees what a phone sends. Behind a public host the endpoint is given the origins
 * themselves (allowedOrigins), and nothing is taken off.
 */
export function appCors(origins: readonly string[], local: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !origins.includes(origin)) return next();
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    res.setHeader('access-control-expose-headers', APP_CORS_EXPOSED_HEADERS.join(', '));
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
      res.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS');
      res.setHeader('access-control-allow-headers', APP_CORS_REQUEST_HEADERS.join(', '));
      res.setHeader('access-control-max-age', '600');
      res.status(204).end();
      return;
    }
    if (local) delete req.headers.origin;
    next();
  };
}

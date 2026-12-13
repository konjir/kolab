import type { NextFunction, Request, Response } from 'express';

/**
 * The kolab a request from konnect or Kolab's pages works in, with the person's web session (web/mcp-cookie.ts,
 * migration 0068): one sign-in covers all their kolabs. A request with a bearer token ignores it.
 */
export const KOLAB_HEADER = 'konjir-kolab';

/** What konnect's app in a browser may send to /mcp across origins: what an MCP client sends, its token, and the kolab it works in. */
export const APP_CORS_REQUEST_HEADERS = ['authorization', 'content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id', 'mcp-method', 'mcp-name', 'last-event-id', KOLAB_HEADER];
/** What its script may read of an answer beyond the body. */
export const APP_CORS_EXPOSED_HEADERS = ['mcp-protocol-version', 'mcp-session-id', 'www-authenticate'];

/**
 * /mcp for konnect's app in a browser (docs/plans/konnect-web.md): a request from one of `origins`,
 * each matched as a string, or one `also` accepts (konnect's host, KONJIR_KONNECT_HOST), is answered with the CORS headers that let that page read the answer,
 * and its preflight is answered here. Any other origin gets none of them, so its request goes on
 * to the endpoint's own origin check as before.
 *
 * `access-control-allow-credentials` only for an origin `credentialed` accepts: konnect's at its own
 * host (KONJIR_KONNECT_HOST), one site with Kolab's, whose calls carry the person's session cookie
 * (web/mcp-cookie.ts, prototype item 8). The Expo app's origins send their token in a header, and
 * no cookie of Kolab's travels with a request from their pages.
 *
 * `local` is for a Kolab with no public host, whose endpoint takes no browser origin but its own,
 * whatever its port: there the origin, once matched here, is taken off the request, so the
 * endpoint sees what a phone sends. Behind a public host the endpoint is given the origins
 * themselves (allowedOrigins), and nothing is taken off.
 */
export function appCors(origins: readonly string[], local: boolean, also: (origin: string) => boolean = () => false,
  credentialed: (origin: string) => boolean = () => false, methods = 'POST, GET, OPTIONS') {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !(origins.includes(origin) || also(origin))) return next();
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    if (credentialed(origin)) res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('access-control-expose-headers', APP_CORS_EXPOSED_HEADERS.join(', '));
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
      res.setHeader('access-control-allow-methods', methods);
      res.setHeader('access-control-allow-headers', APP_CORS_REQUEST_HEADERS.join(', '));
      res.setHeader('access-control-max-age', '600');
      res.status(204).end();
      return;
    }
    if (local) delete req.headers.origin;
    next();
  };
}

import type { NextFunction, Request, Response } from 'express';

/**
 * konnect's one host (KONJIR_PUBLIC_HOST, `konnect.<domain>`): the server, konnect's app, sign-in,
 * /mcp, /api and push all answer there. KONJIR_LEGACY_HOSTS names hosts a deployment answered on
 * before (production's kolab.konjir.com), which installed konnect CLIs still call: there /mcp, the
 * OAuth endpoints a client calls by itself (token, register, revoke), their metadata and /healthz
 * answer as they did, with that host's own origin, as do artifacts' and uploads' routes asked with
 * a bearer token (LEGACY_API); everything else, sign-in included, is sent to the public host.
 */

/** A host name as a setting may give it: lowercase labels of letters, digits and -, no port. */
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** KONJIR_LEGACY_HOSTS, checked: host names, comma-separated; none when unset or empty. */
export function legacyHostsFromEnv(env: Record<string, string | undefined> = process.env): string[] {
  const names = (env.KONJIR_LEGACY_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  for (const h of names) {
    if (!HOST_NAME.test(h)) throw new Error(`KONJIR_LEGACY_HOSTS names host names, comma-separated, such as kolab.konjir.com, with no scheme, port or path: not ${JSON.stringify(h)}`);
  }
  return [...new Set(names)];
}

/** A request's host name, without its port, lowercase. */
export const hostNameOf = (host: string | undefined): string => {
  const h = (host ?? '').toLowerCase();
  return h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0];
};

/** What a legacy host still answers itself: what an installed client calls, never a page. */
const LEGACY_OWN = /^\/(mcp|healthz|\.well-known|oauth\/(token|register|revoke))(\/|$)/i;
/**
 * The modules' routes an installed CLI calls with its token (konnect artifact, konnect upload):
 * answered on a legacy host too, but only with a bearer token, since a redirect to another host
 * drops it (fetch leaves Authorization off a cross-origin redirect). Anything else there, a
 * browser's request with a cookie say, is redirected as a page is.
 */
const LEGACY_API = /^\/api\/teams\/[^/]+\/(uploads|artifacts)(\/|$)/i;

/**
 * On a legacy host, anything but what an installed client calls (LEGACY_OWN) is redirected to the
 * same path on the public host, 308 so a POST stays a POST: a page, and /oauth/authorize, whose
 * sign-in must come back to the one callback GitHub knows, the public host's. A legacy host's /mcp
 * challenge names its own metadata, so a client that signs in again finds its own resource.
 */
export function legacyHosts(hosts: readonly string[], publicHost: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const name = hostNameOf(req.headers.host);
    if (!hosts.includes(name)) return next();
    const own = LEGACY_OWN.test(req.path) || (LEGACY_API.test(req.path) && /^Bearer\s+\S/i.test(req.headers.authorization ?? ''));
    if (!own) return res.redirect(308, `https://${publicHost}${req.originalUrl}`);
    if (/^\/mcp(\/|$)/i.test(req.path)) {
      // The endpoint's challenge names the public host's metadata (requireBearerAuth): here, this host's.
      const writeHead = res.writeHead.bind(res) as (...a: unknown[]) => Response;
      const own = (v: unknown) => (typeof v === 'string' ? v.replaceAll(`https://${publicHost}/`, `https://${name}/`) : v);
      (res as unknown as { writeHead: (...a: unknown[]) => Response }).writeHead = (...a: unknown[]) => {
        const at = a.findIndex((x, i) => i > 0 && x && typeof x === 'object');
        if (at > 0) {
          const h = a[at] as Record<string, unknown>;
          for (const k of Object.keys(h)) if (k.toLowerCase() === 'www-authenticate') h[k] = own(h[k]);
        }
        const set = res.getHeader('www-authenticate');
        if (set !== undefined) res.setHeader('www-authenticate', own(set) as string);
        return writeHead(...a);
      };
    }
    next();
  };
}

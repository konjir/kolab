import { UnauthorizedException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AccessError, type Kolab } from '@konjir/engine';
import { KOLAB_HEADER } from '../app-cors.js';
import type { WebOptions } from '../tokens.js';
import { type WebPeople, type WebRefresher, konnectOriginOk, refreshCookieName, setSessionCookie, tokenOf } from './auth.js';
import { originOf } from '../oauth/oauth.controller.js';

/**
 * /mcp with the session cookie (docs/plans/konnect-pwa-self-hosting.md, prototype item 8): konnect,
 * at `konnect.<domain>`, and Kolab's own pages, at `kolab.<domain>`, call /mcp with the person's
 * web session, which the browser keeps in Kolab's HttpOnly cookie, so no script ever holds the
 * token. konnect's credentialed fetch carries it because the two hosts are one site (SameSite holds),
 * and one sign-in signs the person in to both apps.
 *
 * A request that already says who it is (`Authorization`) is left as it is: a bearer token wins,
 * and the cookie is never read. Otherwise the cookie stands for the token only when the request
 * is one of the two apps' own, which a forged request can't be:
 *
 * - its `Origin` is Kolab's own or konnect's, exactly (an attacker's page on another site, or on a
 *   sibling host of the same site, which SameSite does not stop, sends its own origin); or, with no
 *   `Origin`, which a browser leaves off a same-origin GET (the listen stream from Kolab's own
 *   page), `Sec-Fetch-Site: same-origin`;
 * - a POST is `application/json`, which no form can send and which a page of another origin can
 *   send only after a preflight that only konnect's origin passes (appCors).
 *
 * The session must be a person's (WebPeople), as on /api: an agent acts with its own bearer token.
 * An access token that has expired, with the refresh token's cookie beside it, is refreshed here
 * as /api's guard does (WebRefresher, once however many calls arrive together), and both cookies
 * are set anew on the answer. A session that has ended, or no cookie, leaves the request without
 * a token, so the endpoint answers 401, and the page signs out.
 *
 * The session is the person's, not one kolab's (migration 0068; Lee, 2026-12-12): a request names
 * the kolab it works in (the `konjir-kolab` header, KOLAB_HEADER), and the cookie's session stands
 * for a team session there (Kolab.teamSession), its access checked as any session's is. Without
 * the header, the kolab the person signed in to. A kolab they aren't a member of is refused, 403,
 * with the endpoint's CORS headers (mcpTeamRefused), and the session stays signed in.
 */
export function mcpCookieAuth(options: WebOptions, people: WebPeople, refresher: WebRefresher, kolab: Pick<Kolab, 'teamSession'>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS' || req.headers.authorization) return next();
    const token = tokenOf(req, options);
    const refresh = tokenOf(req, options, refreshCookieName(options));
    if (!token && !refresh) return next();
    if (!fromTheApps(req, options)) return next();
    if (req.method === 'POST' && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return next();
    const team = req.headers[KOLAB_HEADER];
    session(token, refresh, people, refresher, res, options).then(async (t) => {
      if (t && typeof team === 'string' && team) {
        try {
          t = await kolab.teamSession(t, team);
        } catch (e) {
          if (!(e instanceof AccessError)) throw e;
          (req as Refused).konjirTeamRefused = e.message;
          return next();
        }
      }
      if (t) req.headers.authorization = `Bearer ${t}`;
      next();
    }).catch(next);
  };
}

type Refused = Request & { konjirTeamRefused?: string };

/** After appCors: a request whose kolab mcpCookieAuth refused is answered 403, readable by the page that asked. */
export function mcpTeamRefused() {
  return (req: Request, res: Response, next: NextFunction) => {
    const why = (req as Refused).konjirTeamRefused;
    if (why === undefined) return next();
    res.status(403).json({ error: 'forbidden', message: why });
  };
}

/** Whether a request is konnect's or Kolab's own pages', by what the browser says of where it comes from. */
export function fromTheApps(req: Request, options: WebOptions): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string') return origin === originOf(req, options) || konnectOriginOk(origin, options);
  return req.method === 'GET' && req.headers['sec-fetch-site'] === 'same-origin';
}

/** The person's open session's token: the cookie's, or a refreshed one (set on the answer); undefined when there is none. */
async function session(token: string | undefined, refresh: string | undefined, people: WebPeople, refresher: WebRefresher, res: Response, options: WebOptions) {
  try {
    await people.session(token);
    return token;
  } catch (e) {
    if (!(e instanceof UnauthorizedException) || !refresh) return undefined;
  }
  try {
    const t = await refresher.refresh(refresh);
    await people.session(t.accessToken);
    setSessionCookie(res, t.accessToken, options, t.refreshToken);
    return t.accessToken;
  } catch {
    return undefined;
  }
}

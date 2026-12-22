import { HttpException, UnauthorizedException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AccessError, OAuthGrantError, RoleError, type Konnect } from '@konjir/engine';
import type { WebOptions } from '../tokens.js';
import { type WebPeople, type WebRefresher, refreshCookieName, setSessionCookie, tokenOf } from './auth.js';
import { originOf } from '../oauth/oauth.controller.js';

/**
 * The header naming the team a request with the person's web session works in (migration 0068;
 * Lee, 2026-12-12): one sign-in covers all their teams. `konjir-kolab` is its old name, which a
 * page konnect served before is still read under. A request with a bearer token ignores both.
 */
export const TEAM_HEADER = 'konjir-team';
export const LEGACY_TEAM_HEADER = 'konjir-kolab';

/**
 * /mcp with the session cookie: konnect's app calls /mcp with the person's web session, which the
 * browser keeps in the server's HttpOnly cookie, so no script ever holds the token.
 *
 * A request that already says who it is (`Authorization`) is left as it is: a bearer token wins,
 * and the cookie is never read. Otherwise the cookie stands for the token only when the request
 * is the app's own, which a forged request can't be:
 *
 * - its `Origin` is the server's own, exactly (an attacker's page on another site, or on a
 *   sibling host of the same site, which SameSite does not stop, sends its own origin); or, with
 *   no `Origin`, which a browser leaves off a same-origin GET (the listen stream),
 *   `Sec-Fetch-Site: same-origin`;
 * - a POST is `application/json`, which no form can send and which a page of another origin can't
 *   send without a preflight, which the server never answers.
 *
 * The session must be a person's (WebPeople), as on /api: an agent acts with its own bearer token.
 * An access token that has expired, with the refresh token's cookie beside it, is refreshed here
 * as /api's guard does (WebRefresher, once however many calls arrive together), and both cookies
 * are set anew on the answer. A session that has ended, or no cookie, leaves the request without
 * a token, so the endpoint answers 401, and the page signs out.
 *
 * The session is the person's, not one team's: a request names the team it works in (TEAM_HEADER),
 * and the cookie's session stands for a team session there (teamSession), its access checked as
 * any session's is. Without the header, the team the person signed in to. A team they aren't a
 * member of is refused, 403 (mcpTeamRefused), and the session stays signed in.
 */
export function mcpCookieAuth(options: WebOptions, people: WebPeople, refresher: WebRefresher, konnect: Pick<Konnect, 'teamSession'>, o: CookieRoutes = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS' || req.headers.authorization) return next();
    const token = tokenOf(req, options);
    const refresh = tokenOf(req, options, refreshCookieName(options));
    if (!token && !refresh) return next();
    if (!fromTheApps(req, options)) return next();
    if (!o.anyBody && req.method === 'POST' && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return next();
    const team = o.teamOf ? o.teamOf(req) : req.headers[TEAM_HEADER] ?? req.headers[LEGACY_TEAM_HEADER];
    // Routes that name their team by path take the cookie on their own paths alone, so each module's routes stand apart.
    if (o.teamOf && team === undefined) return next();
    session(token, refresh, people, refresher, res, options).then(async (t) => {
      if (t && typeof team === 'string' && team) {
        try {
          t = await konnect.teamSession(t, team);
        } catch (e) {
          // The session ended since it was checked: no token, so a 401, as any ended session's.
          if (e instanceof RoleError) return next();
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

/**
 * Routes beside /mcp that take the cookie as it does (artifacts' and uploads' routes, artifacts/index.ts, uploads/index.ts):
 * `anyBody`, a POST of any type, which needs a preflight from another origin all the same, since
 * it is the same origin's alone that is let through; `teamOf`, the team the request names, by its
 * path, in place of TEAM_HEADER: a path it names none for is left alone, for another's routes.
 */
export interface CookieRoutes {
  anyBody?: boolean;
  teamOf?: (req: Request) => string | undefined;
}

type Refused = Request & { konjirTeamRefused?: string };

/** A request whose team mcpCookieAuth refused is answered 403. */
export function mcpTeamRefused() {
  return (req: Request, res: Response, next: NextFunction) => {
    const why = (req as Refused).konjirTeamRefused;
    if (why === undefined) return next();
    res.status(403).json({ error: 'forbidden', message: why });
  };
}

/** Whether a request is konnect's app's own, by what the browser says of where it comes from. */
export function fromTheApps(req: Request, options: WebOptions): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string') return origin === originOf(req, options);
  return req.method === 'GET' && req.headers['sec-fetch-site'] === 'same-origin';
}

/**
 * The person's open session's token: the cookie's, or a refreshed one (set on the answer); undefined
 * when there is none, which the endpoint answers 401 and the page signs out on. So only konnect's own
 * refusal is that: a check that failed (the database away) is thrown, a 5xx, and the sign-in stands.
 */
async function session(token: string | undefined, refresh: string | undefined, people: WebPeople, refresher: WebRefresher, res: Response, options: WebOptions) {
  try {
    await people.session(token);
    return token;
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    if (!(e instanceof UnauthorizedException) || !refresh) return undefined;
  }
  try {
    const t = await refresher.refresh(refresh);
    await people.session(t.accessToken);
    setSessionCookie(res, t.accessToken, options, t.refreshToken);
    return t.accessToken;
  } catch (e) {
    if (!(e instanceof HttpException || e instanceof OAuthGrantError)) throw e;
    return undefined;
  }
}

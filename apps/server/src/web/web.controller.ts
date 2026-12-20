import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Logger, NotFoundException, Post, Query, Req, Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { BROWSER_SECRET, Konnect, maskTokens, webMachine } from '@konjir/engine';
import type {
  WebMe, WebSignIn,
} from '@konjir/types';
import { KONNECT, WEB_OPTIONS, type WebOptions } from '../tokens.js';
import {
  WEB_CALLBACK, WEB_CLIENT, bindingCookieAttrs, cookieOf, originOf, sameSecret,
} from '../oauth/oauth.controller.js';
import {
  WebPeople, checkOrigin, clearSessionCookie, refreshCookieName, setSessionCookie, tokenOf,
} from './auth.js';
import { WebService, httpError } from './web.service.js';

/** Runs a call, turning konnect's errors into the API's (WebError), with any token masked. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { throw httpError(e); }
}

/**
 * The cookie that carries the web interface's own PKCE verifier and state while it signs in.
 * Behind the TLS proxy it is `__Host-` (Secure, Path=/, no Domain), so no other host under the
 * same domain can toss one in to sign a person in as someone else; on loopback, only to its callback.
 */
const pkceCookie = (options: WebOptions) => (options.publicHost ? '__Host-konjir_web_oauth' : 'konjir_web_oauth');
const pkcePath = WEB_CALLBACK.slice(0, WEB_CALLBACK.lastIndexOf('/'));

/**
 * The cookie that names this browser to konnect (D103): a random secret, made at its first sign-in
 * and kept across them, whose hash is the machine of its sessions (webMachine), so signing in again
 * in this browser replaces only this browser's session, never one on another machine. Read only by
 * the sign-in's callback: `__Host-` behind the TLS proxy, as the PKCE cookie is, and on loopback
 * scoped to the callback. It grants nothing: a sign-in still needs the identity provider.
 */
const browserCookie = (options: WebOptions) => (options.publicHost ? '__Host-konjir_browser' : 'konjir_browser');
/** A browser keeps its secret for 400 days, the most a browser keeps a cookie; each sign-in renews it. */
const BROWSER_COOKIE_S = 400 * 24 * 3600;

/**
 * What a person is shown of the browser a session signed in from (`session.place`): its browser
 * and system, read from its User-Agent at sign-in, such as "Firefox on macOS"; undefined if neither
 * is known. Only those words, never the header itself.
 */
export function browserPlace(ua: string | undefined): string | undefined {
  if (!ua) return undefined;
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\/|Chromium\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : undefined;
  const system = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : undefined;
  return browser && system ? `${browser} on ${system}` : browser ?? (system ? `a browser on ${system}` : undefined);
}

/**
 * Where a sign-in started with `?return=` goes back to: a page of the server's own origin, where
 * konnect's app is. Any other address is refused, so the sign-in is never an open redirect. Its
 * path and query are kept, never a fragment.
 */
export function returnTo(value: unknown, base: string, _options?: WebOptions): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 2048) throw new BadRequestException({ error: 'bad_request', message: 'return is one address' });
  let u: URL;
  try { u = new URL(value); } catch { throw new BadRequestException({ error: 'bad_request', message: 'return is an absolute address' }); }
  if (u.username || u.password || u.origin !== base) {
    throw new BadRequestException({ error: 'bad_request', message: 'a sign-in goes back only to this server\'s own pages' });
  }
  return `${u.origin}${u.pathname}${u.search}`;
}

/** Signing in and out in a browser, for konnect's app (see auth.ts). */
@Controller('api/session')
export class WebSessionController {
  private readonly logger = new Logger('WebSignIn');
  constructor(
    @Inject(WEB_OPTIONS) private readonly options: WebOptions,
    @Inject(WebService) private readonly web: WebService,
    @Inject(WebPeople) private readonly people: WebPeople,
    @Inject(KONNECT) private readonly konnect: Konnect,
  ) {}

  /**
   * Whether the request carries a session at all: its cookie or a refresh token's (D55). It checks
   * neither, so it says nothing of who; it lets the page skip asking /api/me, and its 401, when
   * nobody has signed in in this browser.
   */
  @Get('present')
  present(@Req() req: Request): { present: boolean } {
    checkOrigin(req, this.options);
    return { present: !!(tokenOf(req, this.options) || tokenOf(req, this.options, refreshCookieName(this.options))) };
  }

  /**
   * Starts signing in with the identity provider (D55): the web interface is konnect's own OAuth
   * client, `konjir-web`, with PKCE and a state of its own, kept in a cookie only its callback reads.
   */
  @Get('oauth/start')
  start(@Req() req: Request, @Res() res: Response) {
    checkOrigin(req, this.options);
    if (!this.options.identityLabel) throw new NotFoundException({ error: 'not_found', message: 'signing in with an identity provider isn\'t set up on this server' });
    const base = originOf(req, this.options)!;
    // Where the person goes once signed in (konnect's page, prototype item 8): kept beside the verifier, which only the callback reads.
    const back = returnTo(req.query.return, base, this.options);
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(24).toString('base64url');
    const kept = `${state}.${verifier}${back ? `.${Buffer.from(back).toString('base64url')}` : ''}`;
    res.setHeader('set-cookie', `${pkceCookie(this.options)}=${kept}; ${bindingCookieAttrs(this.options, pkcePath)}; HttpOnly; SameSite=Lax; Max-Age=900`);
    const u = new URL('/oauth/authorize', base);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: WEB_CLIENT, redirect_uri: `${base}${WEB_CALLBACK}`, state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    }).toString();
    res.redirect(302, u.pathname + u.search);
  }

  /** The web interface's code comes back: exchanged here, in the process, for the person's tokens, kept in the cookies. */
  @Get('oauth/callback')
  async callback(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, unknown>) {
    checkOrigin(req, this.options);
    const base = originOf(req, this.options)!;
    const [state, verifier, kept] = (cookieOf(req, pkceCookie(this.options)) ?? '').split('.');
    // The page the sign-in began from, checked again as it was when it began (returnTo); konnect's root otherwise.
    let to = '/';
    try { to = kept ? returnTo(Buffer.from(kept, 'base64url').toString(), base, this.options) ?? '/' : '/'; } catch { to = '/'; }
    const back = (error?: string) => {
      res.append('set-cookie', `${pkceCookie(this.options)}=; ${bindingCookieAttrs(this.options, pkcePath)}; HttpOnly; SameSite=Lax; Max-Age=0`);
      if (!error) return res.redirect(303, to);
      const u = new URL(to, base);
      u.searchParams.set('signin_error', error);
      res.redirect(303, to === '/' ? `/?signin_error=${encodeURIComponent(error)}` : u.toString());
    };
    if (!state || !verifier || typeof q.state !== 'string' || !sameSecret(state, q.state)) return back('That sign-in didn\'t start in this browser, or took too long. Try again.');
    if (q.iss !== undefined && q.iss !== base) return back('That sign-in came back from another server. Try again.');
    if (typeof q.code !== 'string') return back(q.error === 'access_denied' ? 'Signing in was cancelled.' : 'Signing in didn\'t finish. Try again.');
    try {
      // This browser's machine (D103): signing in here again replaces only this browser's session.
      const kept = cookieOf(req, browserCookie(this.options));
      const browser = kept && BROWSER_SECRET.test(kept) ? kept : randomBytes(32).toString('base64url');
      const place = browserPlace(req.headers['user-agent']);
      const t = await this.konnect.exchangeCode({
        code: q.code, clientId: WEB_CLIENT, redirectUri: `${base}${WEB_CALLBACK}`, codeVerifier: verifier, machine: webMachine(browser), ...(place ? { place } : {}),
        // The session this browser still holds, if any, is replaced too, when it is the same person's:
        // one from before it had a machine of its own, or a token sign-in's.
        replacing: [tokenOf(req, this.options), tokenOf(req, this.options, refreshCookieName(this.options))].filter((t): t is string => !!t),
      });
      res.append('set-cookie', `${browserCookie(this.options)}=${browser}; ${bindingCookieAttrs(this.options, pkcePath)}; HttpOnly; SameSite=Lax; Max-Age=${BROWSER_COOKIE_S}`);
      await this.people.check(t.accessToken);
      setSessionCookie(res, t.accessToken, this.options, t.refreshToken);
      // An invitation accepted on the sign-in's page (`joined`, the team the session opened in): its
      // team opens, rather than the one last open in this browser, unless the sign-in began elsewhere.
      if (q.joined === t.team && new URL(to, base).pathname === '/') to = `/${encodeURIComponent(t.team)}`;
      back();
    } catch (e) {
      this.logger.warn(`a web sign-in failed: ${maskTokens(e)}`);
      back('Signing in didn\'t finish. Try again.');
    }
  }

  /** With token sign-in on (development): checks the token is a person's open session, and keeps it in the page's cookie. */
  @Post()
  @HttpCode(200)
  async signIn(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: WebSignIn): Promise<WebMe> {
    checkOrigin(req, this.options);
    if (!this.options.tokenSignIn) {
      throw new ForbiddenException({ error: 'forbidden', message: `signing in with a token is turned off here: sign in${this.options.identityLabel ? ` with ${this.options.identityLabel}` : ''}` });
    }
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    const me = await run(() => this.people.check(token || undefined));
    setSessionCookie(res, token, this.options);
    return me;
  }

  /**
   * Signs out: a person's session ends, so its token is revoked everywhere, and so does the grant
   * its refresh token renews (D55); the cookies are cleared.
   */
  @Delete()
  @HttpCode(204)
  async signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req, this.options);
    const token = tokenOf(req, this.options);
    const refresh = tokenOf(req, this.options, refreshCookieName(this.options));
    // Only a person's session ends here; the cookies are cleared whatever they held.
    const person = token ? await this.people.check(token).then(() => true, () => false) : false;
    if (person) await run(() => this.web.signOut(token!));
    if (refresh) await this.konnect.revokeToken(refresh, { clientId: WEB_CLIENT }).catch(() => undefined);
    clearSessionCookie(res, this.options);
  }
}

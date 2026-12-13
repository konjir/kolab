import { createHash } from 'node:crypto';

/**
 * Who a person is, according to an identity provider (D55). konnect signs people up and in with an
 * identity provider: GitHub, behind this interface (Sign in with Apple is gone: Lee, 2026-12-13). A
 * provider only says who signed in. konnect keeps nothing of theirs but the provider's stable id for
 * the person and their login: no provider token is stored, and none is passed on (DEL4).
 */
export interface IdentityProvider {
  /** Its name in the identity table and in konnect's callback URL, /oauth/callback/<id>: lowercase. */
  readonly id: string;
  /** What the sign-in button says: "Sign in with <label>". */
  readonly label: string;
  /**
   * Where to send the browser to sign in. konnect is the provider's OAuth client: `redirectUri` is
   * konnect's callback, `state` binds the answer to this sign-in (CSRF), and `codeChallenge` is the
   * S256 PKCE challenge of the verifier `identify` will be given.
   * `prompt: 'select_account'` asks the provider to let the person choose which of their accounts
   * signs in, rather than going on with the one their browser is signed in to there; one that has
   * no such prompt ignores it.
   */
  authorizationUrl(p: { redirectUri: string; state: string; codeChallenge: string; prompt?: 'select_account' }): string;
  /**
   * The origin `authorizationUrl` sends the browser to, when it is not konnect's own: a form whose
   * answer is a redirect there must name it in the page's form-action (CSP3). Undefined for a
   * provider that answers on konnect's own origin, as the stub does.
   */
  readonly authorizationOrigin?: string;
  /**
   * Who signed in, from the code the provider sent to konnect's callback. `subject` is the
   * provider's own id for the person, which never changes hands (GitHub's numeric user id); `login`
   * what they are called there now. Throws if the code is no good.
   */
  identify(p: { code: string; redirectUri: string; codeVerifier: string }): Promise<{ subject: string; login: string; name?: string }>;
  /**
   * The account a username names now, for an invitation by account (migration 0053): its permanent
   * `subject`, as `identify` gives it, the login as the provider spells it, and whether it is a
   * person's account (not an organization's). Undefined when no account has that name. Throws when
   * the provider can't be asked. A provider without it takes no invitations by account.
   */
  lookup?(login: string): Promise<{ subject: string; login: string; person: boolean } | undefined>;
}

type Fetch = typeof fetch;

/**
 * GitHub, through a GitHub OAuth app (D55). It requests no scope, so the token reads public data
 * only, as long as the app only ever requests no scope; konnect reads the user's id, login and name.
 * The client id and secret come from configuration (`KONJIR_GITHUB_CLIENT_ID`,
 * `KONJIR_GITHUB_CLIENT_SECRET`), in production from SSM. The GitHub token a sign-in yields is
 * used once, to read who signed in, then dropped. It is not revoked, so GitHub remembers the
 * authorization and doesn't ask again at the next sign-in.
 *
 * This OAuth app must stay dedicated to signing in to konnect, with no scope. GitHub gives a request
 * without `scope` the scopes the person already granted the app, so if anything ever used it to
 * request a scope, konnect's sign-ins would silently mint tokens with that scope.
 */
export class GitHubIdentity implements IdentityProvider {
  readonly id = 'github';
  readonly label = 'GitHub';

  constructor(private readonly config: {
    clientId: string; clientSecret: string;
    /** For tests: GitHub's web and API origins, and the fetch to reach them with. */
    webOrigin?: string; apiOrigin?: string; fetch?: Fetch; timeoutMs?: number;
  }) {
    if (!config.clientId || !config.clientSecret) throw new Error('GitHub sign-in needs the OAuth app\'s client id and secret');
  }

  private get web() { return this.config.webOrigin ?? 'https://github.com'; }
  private get api() { return this.config.apiOrigin ?? 'https://api.github.com'; }
  private get fetch(): Fetch { return this.config.fetch ?? fetch; }
  private signal() { return AbortSignal.timeout(this.config.timeoutMs ?? 10_000); }

  get authorizationOrigin() { return new URL(this.web).origin; }

  authorizationUrl(p: { redirectUri: string; state: string; codeChallenge: string; prompt?: 'select_account' }): string {
    const u = new URL('/login/oauth/authorize', this.web);
    u.searchParams.set('client_id', this.config.clientId);
    u.searchParams.set('redirect_uri', p.redirectUri);
    u.searchParams.set('state', p.state);
    u.searchParams.set('code_challenge', p.codeChallenge);
    u.searchParams.set('code_challenge_method', 'S256');
    u.searchParams.set('allow_signup', 'true');
    // GitHub shows its account picker for it, so a person signed in there as one account can choose another.
    if (p.prompt) u.searchParams.set('prompt', p.prompt);
    return u.toString();
  }

  async identify(p: { code: string; redirectUri: string; codeVerifier: string }) {
    const res = await this.fetch(new URL('/login/oauth/access_token', this.web), {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.clientId, client_secret: this.config.clientSecret,
        code: p.code, redirect_uri: p.redirectUri, code_verifier: p.codeVerifier,
      }),
      signal: this.signal(),
    });
    const t = await res.json().catch(() => ({})) as { access_token?: unknown; error?: unknown };
    // Never the response itself in the error: it may carry a token.
    if (!res.ok || typeof t.access_token !== 'string') throw new Error(`GitHub didn't accept the sign-in (${typeof t.error === 'string' ? t.error.slice(0, 80) : res.status})`);
    const token = t.access_token;
    const u = await this.fetch(new URL('/user', this.api), {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'konjir-konnect', 'x-github-api-version': '2022-11-28' },
      signal: this.signal(),
    });
    const me = await u.json().catch(() => ({})) as { id?: unknown; login?: unknown; name?: unknown };
    if (!u.ok || typeof me.id !== 'number' || typeof me.login !== 'string') throw new Error(`GitHub didn't say who signed in (${u.status})`);
    // The token is dropped here, never stored, logged or passed on (DEL4), and never revoked: GitHub
    // keeps an OAuth app's authorization only while the person holds a token of it, so revoking the
    // only one removes the authorization, and GitHub asks them to authorize konnect again at every
    // sign-in. With no scope requested, it reads public data only, as long as the app only ever
    // requests no scope. An OAuth app's tokens don't expire on a timer: GitHub keeps at most 10 per
    // user and app, revoking the oldest past that, and drops one unused for a year.
    return { subject: String(me.id), login: me.login, name: typeof me.name === 'string' && me.name ? me.name : undefined };
  }

  /**
   * The account a GitHub username names (GET /users/<login>), public data only: its numeric id,
   * which never changes hands, the login as GitHub spells it, and whether it is a user's (not an
   * organization's). Asked as the OAuth app itself, with its client id and secret (HTTP basic), for
   * the app's rate limit rather than the anonymous one; no person's token is used. Undefined on 404.
   */
  async lookup(login: string) {
    // A username GitHub allows, and nothing else, goes in the path.
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(login)) return undefined;
    const res = await this.fetch(new URL(`/users/${encodeURIComponent(login)}`, this.api), {
      headers: {
        accept: 'application/vnd.github+json', 'user-agent': 'konjir-konnect', 'x-github-api-version': '2022-11-28',
        authorization: `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`,
      },
      signal: this.signal(),
    });
    if (res.status === 404) { await res.body?.cancel(); return undefined; }
    const u = await res.json().catch(() => ({})) as { id?: unknown; login?: unknown; type?: unknown };
    if (!res.ok || typeof u.id !== 'number' || typeof u.login !== 'string') throw new Error(`GitHub didn't say who ${login} is (${res.status}); try again in a while`);
    return { subject: String(u.id), login: u.login, person: u.type === 'User' };
  }
}

/** Who a stub provider signs in. */
type StubWho = { subject: string; login: string; name?: string };

/**
 * An identity provider for tests and local development, which signs in whoever the test says,
 * with no browser and no network: `authorizationUrl` sends the browser straight back to konnect's
 * callback with a code for the next person queued by `next` (or `as`). Only code can configure
 * it (startServer's `identity`); `konnect-server` never does. It is GitHub's stand-in, with logins
 * and `lookup`, under its own `id` and `label`.
 */
export class StubIdentity implements IdentityProvider {
  readonly id: string;
  readonly label: string;
  private readonly queue: StubWho[] = [];
  private readonly codes = new Map<string, { who: StubWho; redirectUri: string; challenge: string }>();
  private n = 0;
  /** Who signs in when nobody is queued; undefined to refuse. */
  as?: StubWho;

  constructor(opts: { id?: string; label?: string } = {}) {
    this.id = opts.id ?? 'stub';
    this.label = opts.label ?? 'Stub';
  }

  /** Accounts `lookup` finds, by login in any case: what GitHub's users would be. */
  private readonly accounts = new Map<string, { subject: string; login: string; person: boolean }>();

  /** The next sign-in is this person. */
  next(who: StubWho) { this.queue.push(who); return this; }

  /** An account `lookup` finds by its login: a person's, unless `person` is false (an organization's). */
  account(who: { subject: string; login: string; person?: boolean }) { this.accounts.set(who.login.toLowerCase(), { subject: who.subject, login: who.login, person: who.person ?? true }); return this; }

  lookups = 0;
  /** While true, `lookup` throws, as GitHub's does when it can't be asked (down, or its rate limit spent). */
  down = false;
  /** Looks a login up among the accounts the test made (account); `lookups` counts the calls. */
  async lookup(login: string) {
    this.lookups++;
    if (this.down) throw new Error(`the stub provider is down: it can't say who ${login} is`);
    return this.accounts.get(login.toLowerCase());
  }

  /** The prompt each authorizationUrl was asked with, in order: what GitHub would have been asked. */
  readonly prompts: (string | undefined)[] = [];

  authorizationUrl(p: { redirectUri: string; state: string; codeChallenge: string; prompt?: 'select_account' }): string {
    this.prompts.push(p.prompt);
    const who = this.queue.shift() ?? this.as;
    const u = new URL(p.redirectUri);
    u.searchParams.set('state', p.state);
    if (!who) { u.searchParams.set('error', 'access_denied'); return u.toString(); }
    const code = `${this.id}-${++this.n}`;
    this.codes.set(code, { who, redirectUri: p.redirectUri, challenge: p.codeChallenge });
    u.searchParams.set('code', code);
    return u.toString();
  }

  async identify(p: { code: string; redirectUri: string; codeVerifier: string }) {
    const c = this.codes.get(p.code);
    this.codes.delete(p.code);
    if (!c || c.redirectUri !== p.redirectUri || createHash('sha256').update(p.codeVerifier).digest('base64url') !== c.challenge) {
      throw new Error('the stub provider didn\'t issue that code');
    }
    return c.who;
  }
}

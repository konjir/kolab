/**
 * The server's settings from its environment that need checking before it starts (main.ts): the
 * break-glass admin token and who signs people in. Exported for their tests.
 */

/** An on/off setting: on, off, or unset (undefined). Anything else is refused. */
export function onOff(env: Record<string, string | undefined>, name: string): boolean | undefined {
  const v = env[name]?.trim().toLowerCase();
  if (v === undefined || v === '') return undefined;
  if (['on', '1', 'true', 'yes'].includes(v)) return true;
  if (['off', '0', 'false', 'no'].includes(v)) return false;
  throw new Error(`${name} is on or off`);
}

/** The shortest break-glass admin token a server behind a public host starts with (W2.22): rotate-admin-token writes 44 characters. */
export const BREAK_GLASS_MIN_LENGTH = 32;

/**
 * The break-glass admin token the server runs with (W2.22, D69), from --admin-token or
 * KONJIR_ADMIN_TOKEN: null when it says `off`, in any case and with any surrounding whitespace,
 * so a hand-written `Off` disables it rather than becoming a guessable token. Undefined when none
 * was given. Refused if it holds whitespace, and, behind a public host, if it is shorter than
 * BREAK_GLASS_MIN_LENGTH; a local server (tests) may use a short one.
 */
export function breakGlassToken(given: string | undefined, opts: { publicHost?: string } = {}): string | null | undefined {
  if (given === undefined) return undefined;
  if (given.trim().toLowerCase() === 'off') return null;
  if (!given.trim()) throw new Error('KONJIR_ADMIN_TOKEN is empty: set a break-glass token, or off to disable it');
  if (/\s/.test(given)) throw new Error('KONJIR_ADMIN_TOKEN holds whitespace: write the token alone, or off to disable it');
  if (opts.publicHost && given.length < BREAK_GLASS_MIN_LENGTH) {
    throw new Error(`KONJIR_ADMIN_TOKEN is too short for a server on a public host: at least ${BREAK_GLASS_MIN_LENGTH} characters (deploy/konjir-ops.sh rotate-admin-token writes one), or off to disable it`);
  }
  return given;
}

/** A login KONJIR_STUB_IDENTITY may name: GitHub's shape, letters, digits and '-'. */
const STUB_LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/**
 * How the server signs people in (D55): with GitHub when KONJIR_GITHUB_CLIENT_ID and
 * KONJIR_GITHUB_CLIENT_SECRET are both set (one alone is refused); hand-issued session tokens unless
 * KONJIR_HAND_ISSUED_TOKENS is off. Never prints a secret.
 *
 * KONJIR_STUB_IDENTITY=<login>, for local development and browser tests only: the identity
 * provider is the stub tests use, which signs whoever opens the sign-in page in as <login>, with no
 * check at all and no GitHub. So it is refused with a public host (`publicHost`: every deployed
 * server has one, behind its TLS proxy) and beside GitHub's settings, and its server binds
 * 127.0.0.1, which main.ts names when it starts the server.
 */
export function signInSettings(env: Record<string, string | undefined>, opts: { publicHost?: string } = {}) {
  const id = env.KONJIR_GITHUB_CLIENT_ID?.trim();
  const secret = env.KONJIR_GITHUB_CLIENT_SECRET?.trim();
  if (!!id !== !!secret) throw new Error('set both KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET for sign-in with GitHub, or neither');
  const github = !!id && !!secret;
  const stub = env.KONJIR_STUB_IDENTITY?.trim() || undefined;
  if (stub) {
    if (opts.publicHost) throw new Error('KONJIR_STUB_IDENTITY signs anyone who opens the sign-in page in, with no check: it is only for a local server, never one with a public host (--public-host or KONJIR_PUBLIC_HOST). Unset it');
    if (github) throw new Error('KONJIR_STUB_IDENTITY is for a local server without GitHub: unset it, or KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET');
    if (!STUB_LOGIN.test(stub)) throw new Error('KONJIR_STUB_IDENTITY is the login everyone signs in as: letters, digits and \'-\', as a GitHub login');
  }
  const webTokenSetting = onOff(env, 'KONJIR_WEB_TOKEN_SIGN_IN');
  const handIssuedTokens = onOff(env, 'KONJIR_HAND_ISSUED_TOKENS') ?? true;
  /** What signs people in, by the providers made, and a pasted token on by default when no provider was made. */
  const summary = (built: { github: boolean }) => {
    const webTokenSignIn = webTokenSetting ?? !built.github;
    return {
      webTokenSignIn,
      describe: [stub ? `the stub identity provider (KONJIR_STUB_IDENTITY): anyone who opens the sign-in page is signed in as ${stub}, with no check; local development only`
        : built.github ? 'GitHub' : 'no identity provider (set KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET)',
        webTokenSignIn ? 'a pasted token' : '', handIssuedTokens ? 'hand-issued session tokens' : ''].filter(Boolean).join('; '),
    };
  };
  return {
    github, stub, handIssuedTokens,
    /**
     * The provider, GitHub's (or the stub), with what signs people in (`describe`) and whether a
     * pasted token is taken (`webTokenSignIn`).
     */
    async identity(load: () => Promise<{
      GitHubIdentity: new (c: { clientId: string; clientSecret: string }) => unknown;
      StubIdentity: new () => { as?: { subject: string; login: string } };
    }>) {
      if (stub) {
        const { StubIdentity } = await load();
        const idp = new StubIdentity();
        idp.as = { subject: `stub-${stub.toLowerCase()}`, login: stub };
        return { identity: idp as never, ...summary({ github: false }) };
      }
      if (!github) return summary({ github: false });
      const { GitHubIdentity } = await load();
      return { identity: new GitHubIdentity({ clientId: id!, clientSecret: secret! }) as never, ...summary({ github }) };
    },
  };
}

/** A whole number setting of at least `min`, or undefined when unset or empty. */
export function wholeNumber(env: Record<string, string | undefined>, name: string, min: number): number | undefined {
  const v = env[name]?.trim();
  if (v === undefined || v === '') return undefined;
  if (!/^[0-9]+$/.test(v) || Number(v) < min) throw new Error(`${name} is a whole number, ${min} or more`);
  return Number(v);
}

/** A database URL to show: its password, if any, starred out. */
export function withoutPassword(url: string) {
  const u = new URL(url);
  if (u.password) u.password = '***';
  return u.toString();
}

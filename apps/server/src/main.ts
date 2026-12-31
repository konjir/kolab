#!/usr/bin/env node
/**
 * konnect-server: konnect's server, as one process (docs/plans/konnect-pwa-self-hosting.md). It
 * applies the database's migrations, then listens: the MCP endpoint, sign-in, the web session's
 * API, push and konnect's web app, all on one host.
 *
 *   konnect-server [--port 7420] [--listen-host 127.0.0.1] [--data .konjir | --database-url postgres://…]
 *                  [--admin-token T|off] [--public-host konnect.example.com] [--no-migrate] [--no-worker] [--quiet]
 *
 * Every setting is also a KONJIR_* environment variable (USAGE below). Its log lines are JSON, one
 * object per line (P11, D68), on standard error; the admin token a local server makes, when none is
 * given, is printed once on standard output, unless --quiet.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { log } from '@konjir/log';
import { databasePasswordFromEnv } from './database-password.js';
import { breakGlassToken, signInSettings, wholeNumber, withoutPassword } from './settings.js';

export const USAGE = `konnect-server: konnect's server. It applies the database's migrations, then listens.

Usage: konnect-server [--port 7420] [--listen-host 127.0.0.1] [--data .konjir | --database-url postgres://…]
                      [--admin-token T|off] [--public-host konnect.example.com] [--no-migrate] [--no-worker] [--quiet]
       konnect-server --version | --help

  KONJIR_PORT and KONJIR_LISTEN_HOST stand for --port and --listen-host (0.0.0.0 in a container),
  KONJIR_DATABASE_URL for --database-url, KONJIR_ADMIN_TOKEN for --admin-token, and KONJIR_PUBLIC_HOST for
  --public-host: the one host a TLS proxy serves it on, where konnect's app, sign-in, /mcp and /api all are.
  KONJIR_DATABASE_SECRET names an AWS Secrets Manager secret whose password (as RDS keeps the one it manages,
  and changes) is read as each connection to the database opens, in place of the URL's.
  Behind a load balancer in the same network, KONJIR_TRUST_PROXY=on counts clients by its X-Forwarded-For.
  KONJIR_INITIAL_ADMIN=<GitHub username> makes that person a Konjir admin when they sign in while there is none.
  --no-migrate applies no migration (a database that needs one is refused) and --no-worker runs no outbox
  jobs, so a restored database can be checked without changing it. --quiet doesn't print
  the admin token a local server makes when none is given. KONJIR_TEAMS_PER_PERSON caps how many teams of
  their own a person may make; KONJIR_AGENTS_PER_PERSON how many live agents a person may have.
  The admin token is a break-glass only: Konjir's admins are people who sign in as themselves with GitHub,
  and run the admin verbs (konnect admin) from that session. off disables it.
  Sign-in with GitHub: KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET, a GitHub OAuth app's, whose
  callback is <origin>/oauth/callback/github. For local development and browser tests only,
  KONJIR_STUB_IDENTITY=<login> signs anyone who opens the sign-in page in as <login>, with no GitHub and no
  check; refused with a public host or beside GitHub's settings. KONJIR_HAND_ISSUED_TOKENS=off turns
  admin-issued session tokens off; they last KONJIR_HAND_ISSUED_TOKEN_DAYS (30 by default).
  KONJIR_WEB_TOKEN_SIGN_IN=on|off says whether the sign-in page takes a pasted session token: on by default
  only when no identity provider is set.
  Push goes to browsers by Web Push, on unless KONJIR_WEB_PUSH=off, with a VAPID key pair the server makes and
  keeps in its database, or the pair KONJIR_VAPID_PUBLIC_KEY and KONJIR_VAPID_PRIVATE_KEY give together.
  KONJIR_VAPID_SUBJECT is the mailto: or https: address push services are told to reach whoever runs it at, and
  KONJIR_PUSH_PREVIEW=off sends no words of a message in a notification, only who sent it and where.
  Artifacts and files sent with messages are kept in the S3 bucket KONJIR_ARTIFACT_BUCKET names. Without one,
  a server with no public host keeps them in a folder (KONJIR_ARTIFACT_DIR, or beside --data), and one with a
  public host has them off.
  For browser tests only, KONJIR_WEB_PUSH_LOCAL_ENDPOINTS=on takes a push service on this machine, and
  KONJIR_STUB_TOKEN_TTL_S=<access seconds>:<grant seconds> shortens the stub's tokens.`;

// A bundle may define this as the server's version; otherwise it is apps/server/package.json's (one level up
// from src/ and dist/ alike), which the image carries and a release bumps.
declare const KONJIR_VERSION: string | undefined;

/** The server's version. */
export function version(): string {
  if (typeof KONJIR_VERSION === 'string') return KONJIR_VERSION;
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

/** Takes `--name value` out of `argv`, returning the value. */
function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`--${name} takes a value`);
  argv.splice(i, 2);
  return v;
}

/** Takes `--name` out of `argv`, saying whether it was there. */
function on(argv: string[], name: string): boolean {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0) argv.splice(i, 1);
  return i >= 0;
}

/** `konnect-server <argv…>`: starts the server, which runs until SIGINT or SIGTERM. */
export async function main(argv: string[], env: Record<string, string | undefined> = process.env) {
  const rest = [...argv];
  if (on(rest, 'version')) { console.log(version()); return; }
  if (on(rest, 'help') || on(rest, 'h')) { console.log(USAGE); return; }
  const port = Number(flag(rest, 'port') ?? (env.KONJIR_PORT?.trim() || 7420));
  if (!(Number.isInteger(port) && port >= 0 && port < 65536)) throw new Error('--port (or KONJIR_PORT) is a port number');
  // Where it listens: loopback unless told (a container's 0.0.0.0, where the load balancer reaches it).
  const listenHost = flag(rest, 'listen-host') ?? (env.KONJIR_LISTEN_HOST?.trim() || undefined);
  const dataDir = flag(rest, 'data') ?? '.konjir';
  // The break-glass admin token (W2.22, D69): `off` disables it, leaving Konjir's admins, people
  // who sign in, alone; unset, a local server makes one and prints it.
  const givenToken = flag(rest, 'admin-token') ?? env.KONJIR_ADMIN_TOKEN;
  const publicHost = flag(rest, 'public-host') ?? (env.KONJIR_PUBLIC_HOST?.trim() || undefined);
  const databaseUrl = flag(rest, 'database-url') ?? (env.KONJIR_DATABASE_URL?.trim() || undefined);
  // A restore's smoke check (W2.24) opens the restored database without changing it: no
  // migration (a database that needs one is refused) and no outbox worker.
  const migrate = !on(rest, 'no-migrate');
  const worker = !on(rest, 'no-worker');
  const quiet = on(rest, 'quiet');
  if (rest.length) throw new Error(`konnect-server: unknown ${rest.join(' ')}; konnect-server --help says what it takes`);
  const adminToken = breakGlassToken(givenToken, { publicHost }) ?? (givenToken === undefined ? randomBytes(18).toString('base64url') : null);
  const teamsPerPerson = wholeNumber(env, 'KONJIR_TEAMS_PER_PERSON', 0);
  const agentsPerPerson = wholeNumber(env, 'KONJIR_AGENTS_PER_PERSON', 1);
  // How long a hand-issued session token lasts (W2.22): 30 days unless this says otherwise.
  const days = env.KONJIR_HAND_ISSUED_TOKEN_DAYS?.trim();
  const handIssuedTokenDays = days === undefined || days === '' ? undefined : Number(days);
  if (handIssuedTokenDays !== undefined && !(handIssuedTokenDays > 0 && handIssuedTokenDays <= 365)) throw new Error('KONJIR_HAND_ISSUED_TOKEN_DAYS is a number of days, more than 0 and at most 365');
  const sign = signInSettings(env, { publicHost });
  const server = await import('./server.js');
  const { describe, webTokenSignIn, ...identity } = await sign.identity(async () => server);
  // The stub signs anyone in: its server binds 127.0.0.1, named here, before it listens.
  const s = await server.startServer({
    ...(listenHost ? { host: listenHost } : {}), ...(sign.stub ? { host: '127.0.0.1' } : {}), port, dataDir, databaseUrl, databasePassword: databaseUrl ? databasePasswordFromEnv(env) : undefined, adminToken, publicHost,
    teamsPerPerson: teamsPerPerson, agentsPerPerson, handIssuedTokenDays, ...identity, webTokenSignIn, handIssuedTokens: sign.handIssuedTokens, migrate, worker, clientLog: log,
  });
  // Browser tests of a session that expires: with the stub alone, short lifetimes, KONJIR_STUB_TOKEN_TTL_S=<access seconds>:<grant seconds>.
  const ttl = env.KONJIR_STUB_TOKEN_TTL_S?.trim();
  if (ttl) {
    const m = /^(\d+):(\d+)$/.exec(ttl);
    if (!sign.stub || !m) { await s.close(); throw new Error('KONJIR_STUB_TOKEN_TTL_S is <access seconds>:<grant seconds>, beside KONJIR_STUB_IDENTITY only'); }
    s.konnect.oauth.accessTtlS = Number(m[1]);
    s.konnect.oauth.refreshTtlS = Number(m[2]);
    log.warn(`sign-in: access tokens last ${m[1]} s and grants ${m[2]} s (KONJIR_STUB_TOKEN_TTL_S)`, { event: 'stub_identity' });
  }
  if (!migrate) log.warn('migrations: checked, none applied (--no-migrate); a release with a new migration refuses to start');
  if (!worker) log.warn('outbox: no worker (--no-worker); no push job is claimed or run');
  if (sign.stub) log.warn(`sign-in: ${describe}`, { event: 'stub_identity' });
  else log.info(`sign-in: ${describe}`);
  log.info(`konnect listening on ${s.url}`, { event: 'listening', url: s.url });
  log.info(`data: ${databaseUrl ? withoutPassword(databaseUrl) : dataDir}`);
  if (s.konnect.initialAdmin.login) log.info(`first admin: ${s.konnect.initialAdmin.login} is made a Konjir admin on signing in with GitHub while there is none (KONJIR_INITIAL_ADMIN)`);
  // Not a log line: the generated admin token, shown once to whoever started a local server by
  // hand. A deployed server is given its token (KONJIR_ADMIN_TOKEN) and runs with --quiet.
  if (givenToken === undefined && !quiet) console.log(`admin token: ${adminToken}`);
  if (!adminToken) log.warn('the break-glass admin token is disabled: only Konjir admins, signed in as themselves, run the admin verbs', { event: 'break_glass_disabled' });
  const stop = async () => { await s.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

const entry = process.argv[1] ?? '';
if (/(^|[\\/])(main\.(js|ts)|konnect-server)$/.test(entry)) {
  main(process.argv.slice(2)).catch((e: unknown) => {
    // One of the server's JSON log lines (P11, D68), never a stack for an operator to read.
    log.error(String((e as Error)?.message ?? e), { event: 'start_failed' });
    process.exit(1);
  });
}

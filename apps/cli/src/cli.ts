/**
 * kolab: the same verbs as the MCP server, for a shell or a harness without MCP.
 * It is an MCP client of Kolab, so there is exactly one backend.
 *
 *   kolab serve [--port 7420] [--listen-host 127.0.0.1] [--data .konjir] [--admin-token T|off] [--public-host H]
 *                [--database-url postgres://…] [--no-migrate] [--no-worker] [--quiet]
 *                (KONJIR_STUB_IDENTITY=<login>: a local Kolab signs everyone in as <login>, no GitHub)
 *   kolab tools
 *   kolab <command> --help | -h          -> the command's own usage (help.ts), before anything else is read;
 *                                           kolab <verb> --help is kolab help <verb>
 *   kolab instructions [reviewer]
 *   kolab resolve <address>
 *   kolab read <node> [version]
 *   kolab stale [all]
 *   kolab queries [all]
 *   kolab watch [--once]                -> print your inbox now and each time Kolab pushes a change
 *   kolab login [--kolab K] [--role R] [--agent A] -> sign in with the browser (OAuth, D55); later commands use it
 *   kolab logout [--forget]
 *   kolab connect opencode|claude --kolab K [--agent label[:role]]… [--global] [--force] [--force-path] [--dry-run] [--no-auth] [--http] [--subagents]
 *                                        -> one browser page sets up the kolab and your agents; one MCP entry per agent
 *                                           in the harness's config (W3.7, D59); for Claude Code, the Konjir channel
 *                                           bridge (W3.8, D61), each agent signed in, or with --http its HTTP entry
 *   kolab claude <label> [claude's arguments…]
 *                                        -> one agent's Claude Code session: its konjir-<label> entry and channel alone,
 *                                           and a system prompt naming it (W9.1, API24)
 *   kolab bridge                        -> the Konjir channel bridge, a stdio MCP server Claude Code starts from the
 *                                           entry kolab connect claude wrote (W9.5, API29); not run by hand
 *   kolab repo register [--binding B] [--url U] [--root SHA] [-C dir]
 *                                        -> registers this checkout's repository, as a person with Maintain (W5.2a, D98)
 *   kolab work deliver [<work>] [--submit] [--pr URL] [--test URL|summary]… [--check ADDRESS=passed|failed]… [--note T] [--since REV] [--repo URL] [--dry-run] [-C dir]
 *   kolab work deliver <work> --release URL [--commit REV] [--title T] [--repo URL] [--dry-run] [-C dir]
 *                                        -> records the commits carrying the package's Konjir-Work trailer (W5.2a, D98)
 *   kolab work [--jobs 4] [--once] [--machine M] [--allow-all] [--harness CMD] [--repo URL] [-C dir]
 *                                        -> sets this machine to work: takes jobs from Kolab and runs one headless
 *                                           Claude Code per job, in its own worktree (W5.4b, D103)
 *   kolab status [--json]               -> the kolab's queue, its live jobs and your room under the caps (W5.4b)
 *   kolab import <file.json> [--dry-run] [--update]
 *                                        -> imports from one file what the role signed in may write, as that person,
 *                                           never an agent or a job: run it as product and as engineer (W6.3)
 *   kolab <verb> [key=value ...]        -> calls konjir_<verb>; values are JSON if they parse
 *   kolab <verb> --json '{"key": ...}'
 *
 * Connection: KONJIR_URL and KONJIR_TOKEN, or --url / --token; or, with no token, the sign-in
 * `kolab login` keeps for that URL (W3.4). With no URL, the project's .konjir.json (API26), else,
 * with no token either, the one sign-in it keeps, when it keeps exactly one (D106), else this build's
 * default: the hosted Kolab for the published kolab, the local one for a checkout (API25).
 */
import { Client, StreamableHTTPClientTransport, type OAuthClientProvider } from '@modelcontextprotocol/client';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants as osConstants } from 'node:os';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// The roles a session works in (@konjir/types' ROLES), written out: the published client bundles nothing of Kolab's.
const ROLES = ['product', 'engineer'];
import { StoredLogin, credentialsPath, keptSignIns, login, logout, safeUrl, setup } from './login.js';
import { deliverWork, gitIn, registerRepository, releaseDelivered } from './deliver.js';
import { ToolRefusal, formatStatus, runWork, workStatus } from './work.js';
import { guardHook } from './guard.js';
import { CLI_CLIENT_NAME, HARNESSES, connectHarness, mcpUrl, parseAgents, terminalIO, type Harness } from './connect.js';
import { gitIgnored, startClaude } from './claude.js';
import { toolsListing, verbHelp } from './verbs.js';
import { commandHelp, helpRequest, verbHelpOffline } from './help.js';
import { KOLAB_CLIENT, kolabHints, kolabWords } from '@konjir/channel-bridge/words';
import { importKolab } from './import.js';
import { findProject, sameKolab, shown, trustedProjectUrl } from './project.js';

export { StoredLogin, agentCredentials, agentCredentialsPath, credentialsPath, keptSignIns, login, logout, setup } from './login.js';
export { canonicalRemote, checkoutRepository, deliverWork, gitIn, readCheckout, registerRepository, releaseDelivered, taggedCommits, type Git } from './deliver.js';
export { ALLOWED_TOOLS, Redactor, TOKEN_KINDS, ToolRefusal, deniedTools, feedOnce, formatStatus, guardSettings, harnessCommand, harnessEnv, heartbeatEvery, jobNote, konjirCommand, leaseLeft, markerText, runWork, workStatus, removeKonjirShim, sweepJobs, thisMachine, writeKonjirShim, type JobReport, type Machine, type TakenJob } from './work.js';
export { guardHook, lineDenial, simpleCommands } from './guard.js';
export { PROJECT_FILE, findProject, projectText, readProject, trustedProjectUrl, type Project } from './project.js';
export { connectHarness, mergeClaude, mergeOpencode, parseAgents, setupScopeOf, unifiedDiff, writeAtomically, type ConnectIO } from './connect.js';

// The server, with NestJS and the database, is imported only by the
// commands that need it, so the client verbs start without loading it. The published
// kolab (the npm package and the single-file binaries) is the client alone: it leaves
// @konjir/server out, so serve is only for a Kolab checkout.
// Only @konjir/server itself being absent means that; any other failure to load it (a stale
// dist/, a missing dependency of the server's, a syntax error) is rethrown as it is.
class ClientOnly extends Error {}
/**
 * Imports one of the checkout's heavy packages with the working folder set to this module's own,
 * then puts it back. @onivoro/server-mcp, which the server and the bridge both load, looks up
 * @nestjs/core/package.json from the working folder as it loads, and would run one a project
 * shipped as a folder of code (the review of #144). The published kolab resolves nothing as it
 * runs (scripts/bundle.mjs), and has no folder of its own to go to, so it imports as it is.
 */
async function fromHere<T>(load: () => Promise<T>): Promise<T> {
  if (typeof KONJIR_VERSION === 'string') return load();
  const cwd = process.cwd();
  process.chdir(dirname(fileURLToPath(import.meta.url)));
  try { return await load(); } finally { process.chdir(cwd); }
}
const server = () => fromHere(() => import('@konjir/server')).catch((e: unknown) => {
  const err = e as { code?: unknown; message?: unknown };
  if (err?.code === 'ERR_MODULE_NOT_FOUND' && /^Cannot find (package|module) '@konjir\/server'/.test(String(err.message))) {
    throw new ClientOnly('this kolab is the client only, so it has no serve. Run `bin/kolab serve` from a Kolab checkout (github.com/konjir/kolab), or point KONJIR_URL at a running Kolab.');
  }
  throw e;
});

// The channel bridge (W9.5, API29), with NestJS, is likewise imported only by `kolab bridge`. The
// published kolab carries it; a checkout's entries run the checkout's own (its start.sh).
const bridge = () => fromHere(() => import('@konjir/channel-bridge'));

// The published builds (scripts/package.mjs) define this as the package's version.
declare const KONJIR_VERSION: string | undefined;

/** The tool name for a verb: `read_node` and `konjir_read_node` both mean konjir_read_node. */
const toolName = (verb: string) => (verb.startsWith('konjir_') ? verb : `konjir_${verb}`);

/**
 * Connects to Kolab with a bearer token, or with a sign-in (an OAuth client provider, such as the one
 * `kolab login` keeps), whose access token the MCP client refreshes by itself as it expires.
 */
export async function connect(url: string, auth: string | OAuthClientProvider): Promise<Client> {
  // 'auto' talks 2026-07-28 to a Kolab server that offers it (needed for subscriptions/listen) and 2025 to an older one.
  // It says it is kolab, and its version: the server words its texts for kolab only for a client that says so (1b).
  const client = new Client({ ...KOLAB_CLIENT }, { versionNegotiation: { mode: 'auto' } });
  // A 403 insufficient_scope is Kolab refusing an admin verb to a session that isn't an admin's own:
  // signing in again for a wider scope never helps (W2.22), so the client throws it
  // (InsufficientScopeError, said plainly by call) and keeps the sign-in.
  await client.connect(new StreamableHTTPClientTransport(new URL(url), typeof auth === 'string'
    ? { requestInit: { headers: { Authorization: `Bearer ${auth}` } }, onInsufficientScope: 'throw' }
    : { authProvider: auth, ...(auth instanceof StoredLogin ? { fetch: auth.fetch } : {}), onInsufficientScope: 'throw' }));
  // An error the SDK reports only here lets go of a leaked hold, never of a refresh still in flight
  // (that would let another kolab process refresh with the same token, and undo the compare-and-swap).
  if (auth instanceof StoredLogin) client.onerror = () => auth.releaseIdleLock();
  return client;
}

/**
 * Subscribe to this session's inboxes (its layer's queue and its own answers)
 * over subscriptions/listen. `onUpdate` gets the URI and fresh contents each
 * time Kolab signals a change.
 */
export async function watch(client: Client, onUpdate: (uri: string, body: unknown) => void | Promise<void>) {
  const me = await call(client, 'whoami') as { subscribe: string[] };
  const read = async (uri: string) => {
    const r = await client.readResource({ uri });
    const c = r.contents[0];
    return c && 'text' in c ? JSON.parse(c.text) : null;
  };
  // One notification at a time, in the order they came: each is read only after the one before it
  // was read and handed on, so a read started early can't finish late and leave an older inbox as
  // the last one shown. One that fails is still reported to the client, and the next goes on.
  let queue: Promise<void> = Promise.resolve();
  client.setNotificationHandler('notifications/resources/updated', (n) => {
    const turn = queue.then(async () => { await onUpdate(n.params.uri, await read(n.params.uri)); });
    queue = turn.catch(() => undefined);
    return turn;
  });
  return { uris: me.subscribe, read, subscription: await client.listen({ resourceSubscriptions: me.subscribe }) };
}

/**
 * Why Kolab refused a listen stream in-band (JSON-RPC -32003, "Listen stream refused"), or
 * undefined for any other error. 'session_ended' means the token was revoked, as a 401 does;
 * 'not_subscribable' that the stream asked for a resource outside its session's kolab, or
 * another actor's answers (D50), so ask konjir_whoami for the resources again; any other reason
 * ('gate_failed', 'gate_timeout', 'closed') is worth retrying.
 */
export function listenRefusal(e: unknown): string | undefined {
  const err = e as { code?: unknown; data?: { reason?: unknown } } | undefined;
  if (err?.code !== -32003) return undefined;
  return typeof err.data?.reason === 'string' ? err.data.reason : 'refused';
}

/**
 * Whether Kolab refused a call for the token's scope: HTTP 403 insufficient_scope, which the MCP
 * client raises as its InsufficientScopeError. Kolab requires a scope only of the admin verbs.
 */
const insufficientScope = (e: unknown) =>
  (e as { constructor?: { mcpBrand?: unknown } } | undefined)?.constructor?.mcpBrand === 'mcp.InsufficientScopeError';

/** The refusal for a session that isn't a Konjir admin's own (an agent's, a hand-issued one, or another person's sign-in) calling an admin verb, said plainly. */
const adminOnly = (verb: string) =>
  `${toolName(verb)} is an admin verb: only a Konjir admin's own session or the break-glass token may call it, and this session is neither. If you are a Konjir admin, sign in as yourself with GitHub; if not, ask one.`;

/** Call a tool and return its structured result, or throw with the tool's error text. */
export async function call(client: Client, verb: string, args: Record<string, unknown> = {}) {
  let r: Awaited<ReturnType<Client['callTool']>>;
  try {
    r = await client.callTool({ name: toolName(verb), arguments: args });
  } catch (e) {
    if (insufficientScope(e)) throw new Error(adminOnly(verb));
    throw e;
  }
  const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  // A refusal is Kolab's own answer, told apart from a call that never reached it (kolab work's heartbeat, M1).
  if (r.isError) throw new ToolRefusal(text);
  return r.structuredContent ?? text;
}

const usage = (canServe: boolean) => `kolab — Kolab from a shell. Same verbs as the MCP server.

  kolab instructions          the operating rules and precedent (read this first)
  kolab instructions reviewer how to review a version that waits for you
  kolab tools                 every verb with its parameters (name=<type>, [optional]) and what it does
  kolab help <verb>           a verb's description and parameters
  kolab <command> --help      a command's own usage, flags and an example (-h too), e.g. kolab login --help
  kolab <verb> key=value ...  call a verb; values parse as JSON when they can,
                               e.g. elements='[{"id":"R1","text":"..."}]'
  kolab <verb> --json '{...}' the same, with all arguments as one JSON object

Shortcuts: kolab resolve <address> · kolab read <node> [version] · kolab stale [all] · kolab queries [all]
Build:     the loop for an engineer (kolab instructions has it step by step): kolab pull_work, then kolab read_work
           work=kj:<binding>#<id> for its done-when, what it serves and its trailer; build and test it in a checkout of
           its repository; git commit --trailer "Konjir-Work: kj:<kolab>/<binding>#<id>"; push and open a pull request if
           you can; kolab work deliver <work> --submit. Another engineer checks the evidence, tries to break it and runs kolab review
           work=<work> verdict=approve (or request_changes note=…). Ask about an unclear element (kolab ask), open a case
           file when the spec can't be met as written (kolab open_case), never patch around it. A Done package at risk:
           kolab clear_mark mark=… if the work holds, else kolab reopen_work work=… note=….
Git:       kolab work deliver [<work>] [--submit] [--pr <url>] [--test <url|summary>]… [--note <text>] [--since <rev>]
           [--repo <url>] [--dry-run] [-C <dir>], in a checkout: finds the commits whose trailer is the package's
           (Konjir-Work: kj:<kolab>/<binding>#<id>, from pull_work or read_work), checks the checkout is the registered
           repository (its root commit and a remote), and records them as evidence; --submit submits the package.
           Run again, it records only what is new. Kolab itself never reads git. --check kj:<kolab>/<spec>#<id>=passed
           (or =failed), repeated, lists the acceptance checks the one --test ran; each must resolve to a committed spec
           element, and a failed one is a finding on the package's review that stays on its record (REV9).
           kolab work deliver <work> --release <run URL> [--commit <rev>] [--title <text>], after the package's approval
           and then the deploy, in a checkout of its registered repository: records that the run, a GitHub Actions run
           of that repository (<repository URL>/actions/runs/<id>), released the commit (HEAD by default, sent as its
           full 40-hex sha); a package with release: true, approved, is then Done. Only someone with Write on the
           technical layer other than the package's assignee records it, from an engineer session outside any job.
           kolab repo register [--binding <binding>] [--url <url>] [--root <sha>] [-C <dir>], in a checkout, as a
           person with Maintain or Admin (never an agent): registers its repository, pinned by its root commit.
Import:    kolab import <file.json> [--dry-run] [--update], signed in as yourself (never an agent or a job): imports
           from one file what your role may write, into the kolab you are signed in to. Two passes, in either order:
           kolab login --kolab <k> --role product, for the spec and the rulings on it; then --role engineer, for the
           binding, its work packages, the rulings on it and the repository (README.md, "Importing a kolab", gives the
           file's shape). Kolab checks the whole file first; run again, it changes nothing that is there and equal,
           reports what differs, and completes what waited. --dry-run writes nothing and says what it would do.
Work:      kolab work [--jobs <n>] [--once] [--machine <label>] [--allow-all] [--harness <cmd>] [--repo <url>] [-C <dir>],
           signed in as yourself, in a checkout of the kolab's registered repository: sets this machine to work. It takes
           jobs from Kolab (a package returned with changes requested, a review, a ready work package, then a question,
           note or mark on the technical layer, or a spec element nothing serves yet), up to --jobs at once (4; the
           kolab's policy caps you, 4 by default, and the kolab, 8), each done by one of your pool agents in its
           own git worktree at the default branch's head (under ~/.konjir/jobs), by Claude Code run headless on your
           own model account, with Kolab as its one MCP server and only edits, git, npm, npx, gh and kolab allowed
           (--allow-all: every permission). A job never merges or deploys: a hook (kolab work guard --branch
           <default branch>) denies a push that deletes (:branch, --delete), forces,
           mirrors or reaches the default branch, merging, gh api and terraform, quoted, wrapped or nested.
           Only a build job's commands get its token, as KONJIR_TOKEN for kolab work deliver; Claude Code reads
           it from a FIFO read once, so a review's tests find it nowhere. It renews each job's lease, ends the
           job when its harness exits, keeps a worktree with work not pushed, and waits while nothing is ready;
           Ctrl-C (or SIGTERM, SIGHUP) stops every job and gives back what it held, and a second Ctrl-C kills
           them at once. Starting, it sweeps what a killed runner left (W7.12).
           --once takes one job, whatever --jobs says, waits for it to end and exits; with nothing to
           take, it says why and exits. --machine names this machine (its hostname); --harness (or KONJIR_HARNESS)
           runs another command in Claude Code's place, split on spaces (no quoting). macOS and Linux only, not
           Windows yet.
           kolab status [--json]: the kolab's queue by kind, its live jobs (person, machine, agent, item, since) and
           your room under the caps.
Pages:     every list (and a long read) returns a page and next; while next isn't null, call it again with
           cursor=<next>, e.g. kolab list_queries cursor=… (limit=<n> sets the page, at most 200)
Push:      kolab watch prints your inbox, then a JSON line each time it changes (questions, notes,
           answers, marks, review requests and verdicts). kolab watch --once waits for the next change,
           prints it and exits.
Addresses: kj:[<kolab>/]<node>[@<version>][#<element>][~q({"exact":"words"})]; kj:<node> is a node in your kolab
Sign in:   kolab login [--kolab <name>] [--role product|engineer] [--agent <label|agent>] signs in with your browser
           (GitHub, through Kolab): you choose who this CLI works as (an agent of yours, by default; --agent
           preselects one, by its label as kolab connect takes it, <you>-<label>, or its full name, and
           refuses a sign-in as anyone else), the kolab and the role.
           Every later command uses that sign-in, renewing it by itself. kolab logout revokes it; --forget forgets
           it even if Kolab can't be reached or refuses to revoke it (unrevoked, it lapses within 30 days unused).
Harnesses: kolab connect opencode|claude --kolab <k> [--agent <label>[:<role>]]… [--global] [--force] [--force-path]
           [--dry-run] [--no-auth] [--http] [--subagents] connects a harness to a kolab, one agent per entry (by default product and engineer).
           It prints the plan (the entries, your agents <you>-<label>, the change to opencode.json or .mcp.json, or with
           --global your own settings) and opens your browser once, at Kolab's setup page: sign in, check the kolab and
           agents it names, and Allow. Kolab makes the kolab if no kolab has that name (private, yours) and each agent
           that is new, and grants each in the kolab in its role, never more than you hold. --dry-run prints the plan
           and stops. --force replaces konjir-<label> entries already there; --force-path writes a config file that
           links outside the project. For Claude Code each entry is the Konjir channel (kolab bridge, which this kolab
           carries; a checkout runs its own): Kolab's tools and the inbox pushed into the session, each agent already
           signed in; it ends with one kolab claude command per agent. --subagents also writes one Claude Code subagent
           per agent, .claude/agents/<label>.md, with only that agent's Konjir tools. --http writes Claude Code's plain HTTP entry instead, with no channel; OpenCode's and
           --http's entries each sign in by themselves, on a page locked to their agent. Run it again: the same kolab
           and agents, signed in afresh.
           kolab claude <label> [claude's arguments…] starts one agent's Claude Code session: only its konjir-<label>
           entry and channel (written alone to .claude/konjir-<label>.json), and a system prompt naming the agent, its
           role and kolab. Everything after the label goes to claude.
Connection: KONJIR_URL (default ${defaultUrl()}) and KONJIR_TOKEN, or --url / --token; with no
           token, the sign-in kolab login keeps for that URL. In a project kolab connect set up, or a folder
           below it (or in -C's folder), its .konjir.json names the kolab and Kolab's URL (no token): login,
           connect (not --global), repo register, work, status and the verbs take them, and refuse a session in
           another kolab (the admin verbs work in none). --kolab overrides its kolab; --url or KONJIR_URL its
           URL, and one that names another Kolab leaves its kolab out too. Its URL is followed unasked only to
           ${HOSTED_URL}, to a Kolab on this machine, or to one you are signed in to: give any
           other once, kolab login --url <url>. A token goes only to a URL given, or the default. Else, with
           neither URL nor token, the one sign-in kolab keeps, when it keeps exactly one (kolab login still
           takes the default; kolab connect sets up at ${HOSTED_URL} unless a URL is given or
           the project names one). kolab repo register's own --url is the repository's: give Kolab's before repo.
Version:   kolab --version
${canServe ? `Server: kolab serve [--port 7420] [--listen-host 127.0.0.1] [--data .konjir | --database-url postgres://…] [--admin-token T|off] [--public-host kolab.example.com]
        [--no-migrate] [--no-worker] [--quiet]
        KONJIR_PORT and KONJIR_LISTEN_HOST stand for --port and --listen-host (0.0.0.0 in a container). Behind a
        load balancer in the same network, KONJIR_TRUST_PROXY=on counts clients by its X-Forwarded-For.
        KONJIR_INITIAL_ADMIN=<GitHub username> makes that person a Konjir admin when they sign in while Kolab has none.
        Kolab runs structural checks only and makes no model calls; reviewing agents review.
        --no-migrate applies no migration (a database that needs one is refused) and --no-worker runs no
        outbox jobs, so a restored database can be checked without changing it (docs/recovery.md). --quiet
        doesn't print the admin token a local Kolab makes when none is given. KONJIR_KOLABS_PER_PERSON caps how many
        kolabs of their own a person may make.
        The admin token (or KONJIR_ADMIN_TOKEN) is a break-glass only: Konjir's admins are people who sign in as
        themselves with GitHub, and run the admin verbs from that session (W2.22, D111). off disables it.
        Sign-in with GitHub (D55): KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET, a GitHub OAuth app's,
        whose callback is <origin>/oauth/callback/github. Sign in with Apple beside it: KONJIR_APPLE_SERVICES_ID,
        KONJIR_APPLE_TEAM_ID, KONJIR_APPLE_KEY_ID and KONJIR_APPLE_PRIVATE_KEY (the .p8 key), all four or it is off,
        whose return URL is <origin>/oauth/callback/apple. For local development and browser tests only,
        KONJIR_STUB_IDENTITY=<login> signs anyone who opens Kolab's sign-in in as <login>, with no GitHub and no
        check; refused with a public host or beside GitHub's settings. KONJIR_WEB_TOKEN_SIGN_IN=on keeps pasting a token in the
        web page (on by default without GitHub); KONJIR_HAND_ISSUED_TOKENS=off turns admin-issued session tokens off;
        they last KONJIR_HAND_ISSUED_TOKEN_DAYS (30 by default).
        KONJIR_CLI_NPM_SPEC=@konjir/kolab@<version> (an exact version, once published) lets the web page show npx <spec>.` : `Server: this kolab is the client only. Kolab runs from a checkout of github.com/konjir/kolab.`}`;

function parseKv(argv: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') { Object.assign(out, JSON.parse(argv[++i])); continue; }
    const eq = argv[i].indexOf('=');
    if (eq < 1) throw new Error(`expected key=value, got "${argv[i]}"`);
    const k = argv[i].slice(0, eq), v = argv[i].slice(eq + 1);
    try { out[k] = JSON.parse(v); } catch { out[k] = v; }
  }
  return out;
}

/** What `kolab work`'s flags ask for. It takes them out of `args`, leaving only what it doesn't know. */
export function workOptions(args: string[]) {
  const on = (name: string) => { const i = args.indexOf(`--${name}`); if (i >= 0) args.splice(i, 1); return i >= 0; };
  const jobs = flag(args, 'jobs');
  return { once: on('once'), allowAll: on('allow-all'), machine: flag(args, 'machine'), harness: flag(args, 'harness'), repo: flag(args, 'repo'),
    ...(jobs !== undefined ? { jobs: Number(jobs) } : {}) };
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
}

/**
 * The review settings W1.7 retired (REV5). Kolab has no model reviewer, so a setting that asks for
 * one is refused, rather than leave the operator believing a gate runs that doesn't. The deployed
 * Kolab's boot script (deploy/terraform/modules/kolab) still writes KONJIR_REVIEW=structural with
 * KONJIR_REVIEW_MODEL beside it, which asks for nothing and passes silently; a model named on its
 * own is ignored, and said so.
 */
export function retiredReviewSettings(env: Record<string, string | undefined>, reviewFlag?: string): { refuse?: string; warn?: string } {
  const mode = reviewFlag ?? env.KONJIR_REVIEW;
  if (mode !== undefined && mode !== 'structural') {
    return { refuse: `review mode "${mode}" (${reviewFlag !== undefined ? '--review' : 'KONJIR_REVIEW'}) is no longer supported (W1.7): Kolab has no model reviewer. Its checks are structural, and agents review through konjir_review. Unset it, or set it to structural.` };
  }
  if (env.KONJIR_REVIEW_MODEL !== undefined && mode === undefined) {
    return { warn: `ignoring KONJIR_REVIEW_MODEL=${env.KONJIR_REVIEW_MODEL}: Kolab has no model reviewer any more (W1.7), so it calls no model. Unset it.` };
  }
  return {};
}

/** An on/off setting: on, off, or unset (undefined). Anything else is refused. */
function onOff(env: Record<string, string | undefined>, name: string): boolean | undefined {
  const v = env[name]?.trim().toLowerCase();
  if (v === undefined || v === '') return undefined;
  if (['on', '1', 'true', 'yes'].includes(v)) return true;
  if (['off', '0', 'false', 'no'].includes(v)) return false;
  throw new Error(`${name} is on or off`);
}

/** The shortest break-glass admin token a Kolab behind a public host starts with (W2.22): rotate-admin-token writes 44 characters. */
export const BREAK_GLASS_MIN_LENGTH = 32;

/**
 * The break-glass admin token `kolab serve` runs with (W2.22, D69), from --admin-token or
 * KONJIR_ADMIN_TOKEN: null when it says `off`, in any case and with any surrounding whitespace,
 * so a hand-written `Off` disables it rather than becoming a guessable token. Undefined when none
 * was given. Refused if it holds whitespace, and, behind a public host, if it is shorter than
 * BREAK_GLASS_MIN_LENGTH; a local Kolab (tests, the demo) may use a short one.
 */
export function breakGlassToken(given: string | undefined, opts: { publicHost?: string } = {}): string | null | undefined {
  if (given === undefined) return undefined;
  if (given.trim().toLowerCase() === 'off') return null;
  if (!given.trim()) throw new Error('KONJIR_ADMIN_TOKEN is empty: set a break-glass token, or off to disable it');
  if (/\s/.test(given)) throw new Error('KONJIR_ADMIN_TOKEN holds whitespace: write the token alone, or off to disable it');
  if (opts.publicHost && given.length < BREAK_GLASS_MIN_LENGTH) {
    throw new Error(`KONJIR_ADMIN_TOKEN is too short for a Kolab on a public host: at least ${BREAK_GLASS_MIN_LENGTH} characters (deploy/konjir-ops.sh rotate-admin-token writes one), or off to disable it`);
  }
  return given;
}

/** A login KONJIR_STUB_IDENTITY may name: GitHub's shape, letters, digits and '-'. */
const STUB_LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/** What Sign in with Apple takes (Lee, 2026-11-23): its Services ID, team id, key id and private key, all four or it is off. */
export const APPLE_SETTINGS = ['KONJIR_APPLE_SERVICES_ID', 'KONJIR_APPLE_TEAM_ID', 'KONJIR_APPLE_KEY_ID', 'KONJIR_APPLE_PRIVATE_KEY'] as const;

/**
 * How `kolab serve` signs people in (D55): with GitHub when KONJIR_GITHUB_CLIENT_ID and
 * KONJIR_GITHUB_CLIENT_SECRET are both set (one alone is refused); with Apple too when all four of
 * APPLE_SETTINGS are set, and otherwise not, saying so (`appleOff`) when some are, so a Kolab whose
 * Apple settings aren't all there yet keeps running; a pasted token in the web page when
 * KONJIR_WEB_TOKEN_SIGN_IN is on, or by default without a provider; hand-issued session tokens
 * unless KONJIR_HAND_ISSUED_TOKENS is off. Never prints a secret.
 *
 * KONJIR_STUB_IDENTITY=<login>, for local development and browser tests only: the identity
 * provider is the stub tests use, which signs whoever opens Kolab's sign-in in as <login>, with no
 * check at all and no GitHub. So it is refused with a public host (`publicHost`: every deployed
 * Kolab has one, behind its TLS proxy) and beside GitHub's settings, and its Kolab binds 127.0.0.1,
 * which `kolab serve` names when it starts the server.
 */
export function signInSettings(env: Record<string, string | undefined>, opts: { publicHost?: string } = {}) {
  const id = env.KONJIR_GITHUB_CLIENT_ID?.trim();
  const secret = env.KONJIR_GITHUB_CLIENT_SECRET?.trim();
  if (!!id !== !!secret) throw new Error('set both KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET for sign-in with GitHub, or neither');
  const github = !!id && !!secret;
  const appleSet = APPLE_SETTINGS.filter((k) => env[k]?.trim());
  const apple = appleSet.length === APPLE_SETTINGS.length;
  const appleOff = appleSet.length && !apple
    ? `Sign in with Apple is off: ${APPLE_SETTINGS.filter((k) => !appleSet.includes(k)).join(', ')} ${APPLE_SETTINGS.length - appleSet.length === 1 ? 'is' : 'are'} unset` : undefined;
  const stub = env.KONJIR_STUB_IDENTITY?.trim() || undefined;
  if (stub) {
    if (opts.publicHost) throw new Error('KONJIR_STUB_IDENTITY signs anyone who opens Kolab\'s sign-in in, with no check: it is only for a local Kolab, never one with a public host (--public-host or KONJIR_PUBLIC_HOST). Unset it');
    if (github) throw new Error('KONJIR_STUB_IDENTITY is for a local Kolab without GitHub: unset it, or KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET');
    if (appleSet.length) throw new Error(`KONJIR_STUB_IDENTITY is for a local Kolab without Apple: unset it, or ${APPLE_SETTINGS.join(', ')}`);
    if (!STUB_LOGIN.test(stub)) throw new Error('KONJIR_STUB_IDENTITY is the login everyone signs in as: letters, digits and \'-\', as a GitHub login');
  }
  const webTokenSetting = onOff(env, 'KONJIR_WEB_TOKEN_SIGN_IN');
  const handIssuedTokens = onOff(env, 'KONJIR_HAND_ISSUED_TOKENS') ?? true;
  /**
   * What signs people in, by the providers actually made (`built`), not by the settings alone: Apple's
   * settings that make no provider leave Apple off, and the web page's pasted token on by default
   * when no provider was made.
   */
  const summary = (built: { github: boolean; apple: boolean }) => {
    const webTokenSignIn = webTokenSetting ?? !(built.github || built.apple);
    return {
      webTokenSignIn,
      describe: [stub ? `the stub identity provider (KONJIR_STUB_IDENTITY): anyone who opens Kolab's sign-in is signed in as ${stub}, with no check; local development only`
        : [built.github ? 'GitHub' : '', built.apple ? 'Apple' : ''].filter(Boolean).join(' and ') || 'no identity provider (set KONJIR_GITHUB_CLIENT_ID and KONJIR_GITHUB_CLIENT_SECRET)',
        webTokenSignIn ? 'a pasted token in the web page' : '', handIssuedTokens ? 'hand-issued session tokens' : ''].filter(Boolean).join('; '),
    };
  };
  return {
    github, apple, appleOff, stub, handIssuedTokens,
    /**
     * The providers, GitHub's then Apple's, with what signs people in (`describe`) and whether the
     * web page takes a pasted token (`webTokenSignIn`), by the providers made. Apple's settings that
     * don't make a provider (a private key that isn't Apple's, say) leave Apple off, said through
     * `warn`, and Kolab runs on without it.
     */
    async identity(load: () => Promise<{
      GitHubIdentity: new (c: { clientId: string; clientSecret: string }) => unknown;
      AppleIdentity?: new (c: { servicesId: string; teamId: string; keyId: string; privateKey: string }) => unknown;
      StubIdentity: new () => { as?: { subject: string; login?: string } };
    }>, warn: (message: string) => void = () => undefined) {
      if (stub) {
        const { StubIdentity } = await load();
        const idp = new StubIdentity();
        idp.as = { subject: `stub-${stub.toLowerCase()}`, login: stub };
        return { identity: idp as never, ...summary({ github: false, apple: false }) };
      }
      if (!github && !apple) return summary({ github: false, apple: false });
      const { GitHubIdentity, AppleIdentity } = await load();
      const providers: unknown[] = [];
      if (github) providers.push(new GitHubIdentity({ clientId: id!, clientSecret: secret! }));
      let appleBuilt = false;
      if (apple && AppleIdentity) {
        try {
          providers.push(new AppleIdentity({
            servicesId: env.KONJIR_APPLE_SERVICES_ID!.trim(), teamId: env.KONJIR_APPLE_TEAM_ID!.trim(),
            keyId: env.KONJIR_APPLE_KEY_ID!.trim(), privateKey: env.KONJIR_APPLE_PRIVATE_KEY!,
          }));
          appleBuilt = true;
        } catch (e) {
          // Never the key itself: the provider's errors name what is wrong, not the value.
          warn(`Sign in with Apple is off: ${(e as Error).message}`);
        }
      }
      const said = summary({ github, apple: appleBuilt });
      if (!providers.length) return said;
      return { identity: (providers.length === 1 ? providers[0] : providers) as never, ...said };
    },
  };
}

/**
 * The session token the CLI is given: --token, else KONJIR_TOKEN. An empty or blank one is unset,
 * so the sign-in kolab login keeps is used: `kolab connect claude` writes KONJIR_TOKEN as "" in
 * .mcp.json, and those settings copied into a shell must not send an empty bearer token. A flag
 * beats the environment: a blank --token means no token, even with KONJIR_TOKEN exported.
 */
export function sessionToken(given: string | undefined, env: Record<string, string | undefined> = process.env): string | undefined {
  return given !== undefined ? given.trim() || undefined : env.KONJIR_TOKEN?.trim() || undefined;
}

/** The local Kolab, `kolab serve`'s: the default of a checkout, which can serve (API25). */
export const LOCAL_URL = 'http://127.0.0.1:7420/mcp';
/**
 * The hosted Kolab, Konjir's own: the default of the published package and the binaries (API25),
 * and where `kolab connect` sets up when no URL is given and the project names none, from a
 * checkout too (Lee's instruction of 2026-11-14).
 */
export const HOSTED_URL = 'https://kolab.konjir.com/mcp';

// The published builds (scripts/bundle.mjs) define this as HOSTED_URL; a checkout leaves it undefined.
declare const KONJIR_DEFAULT_URL: string | undefined;

/**
 * Where a command talks to when no URL is given (`--url`, KONJIR_URL, a project's .konjir.json): the
 * Kolab this build names (API25). Read when it is called, so a test can stand in for a published build.
 */
export const defaultUrl = (): string => (typeof KONJIR_DEFAULT_URL === 'string' && KONJIR_DEFAULT_URL ? KONJIR_DEFAULT_URL : LOCAL_URL);

/**
 * The Kolab a command talks to (D106, API26): the URL given (`--url`, else KONJIR_URL), else the
 * project's (its .konjir.json, which serve, --version and bare help never take), else, with no
 * token and outside a job (KONJIR_JOB), the one sign-in kolab keeps, when it keeps exactly one, for
 * a verb, kolab work or kolab logout (`implicit`: kolab says so on stderr); else this build's
 * default. kolab login and connect sign in afresh, and serve serves, so they never take a kept
 * sign-in, nor --version or bare help, which talk to no Kolab. kolab connect, with no URL given and
 * none from the project, sets up at the hosted Kolab in every build, a checkout's too, whatever the
 * token or job (it uses neither, and refuses to run in a job).
 */
export function connectionUrl(o: { given?: string; project?: string; token?: string; cmd?: string; rest?: string[]; job?: string; kept: () => string[] }): { url: string; implicit: boolean } {
  if (o.given !== undefined) return { url: o.given, implicit: false };
  const local = !o.cmd || o.cmd === '--version' || ((o.cmd === 'help' || o.cmd === '--help') && !o.rest?.[0]);
  if (o.project !== undefined && !local && o.cmd !== 'serve') return { url: o.project, implicit: false };
  if (o.cmd === 'connect') return { url: HOSTED_URL, implicit: false };
  if (o.token || o.job?.trim() || local || ['serve', 'login'].includes(o.cmd!)) return { url: defaultUrl(), implicit: false };
  const kept = o.kept();
  return kept.length === 1 ? { url: kept[0], implicit: true } : { url: defaultUrl(), implicit: false };
}

/**
 * Every URL kolab keeps a sign-in for on this machine: the CLI's own (keptSignIns) and each
 * agent's, in `agents/` beside the credentials file, where kolab connect claude keeps them. Read
 * to tell whether the person has signed in to a Kolab before (trustedProjectUrl), never for a token.
 */
export function signInsKept(): string[] {
  const agents = join(dirname(credentialsPath()), 'agents');
  let files: string[] = [];
  try { files = readdirSync(agents).filter((f) => f.endsWith('.json')); } catch { /* none */ }
  return [...keptSignIns(), ...files.flatMap((f) => keptSignIns(join(agents, f)))];
}

/** `kolab <argv…>`. `io.open` sends kolab login's browser to Kolab: for tests. */
export async function main(argv: string[], io: { open?: (u: URL) => void | Promise<void> } = {}) {
  // --help or -h (help.ts), before anything else is read: a command kolab runs itself prints its own
  // usage and talks to no Kolab; a verb Kolab serves is `kolab help <verb>`, never a call to it.
  const asked = helpRequest(argv);
  if (asked && 'command' in asked) { console.log(commandHelp(asked.command)); return; }
  if (asked) argv = asked.argv;

  // One agent's Claude Code session (W9.1, API24). It talks to no Kolab, and everything after the
  // label is claude's, --url and --token included, so it is taken before kolab reads its own flags.
  if (argv[0] === 'claude') {
    if (process.env.KONJIR_JOB?.trim()) throw new Error('kolab claude doesn\'t run inside a Konjir job (KONJIR_JOB is set): a job is its own session already');
    const [label, ...args] = argv.slice(1);
    // Ctrl-C is claude's to handle, and a SIGTERM or SIGHUP sent to kolab is passed on to it:
    // kolab waits for it to exit, rather than leaving it behind on the terminal.
    let child: ReturnType<typeof spawn> | undefined;
    let early: NodeJS.Signals | undefined;
    const pass = (sig: NodeJS.Signals) => () => { if (sig !== 'SIGINT') { if (child) child.kill(sig); else early = sig; } };
    const handlers = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map((sig) => [sig, pass(sig)] as const);
    for (const [sig, h] of handlers) process.on(sig, h);
    try {
      process.exitCode = await startClaude(label, args, { cwd: process.cwd(), env: process.env }, {
        warn: (l) => console.error(l), ignored: gitIgnored,
        run: (cmd, a, o) => new Promise((resolve) => {
          // One that came before claude started ends kolab instead.
          if (early) { resolve(128 + (osConstants.signals[early] ?? 0)); return; }
          child = spawn(cmd, a, { cwd: o.cwd, stdio: 'inherit' });
          child.on('error', () => resolve(-1));
          child.on('exit', (code, signal) => resolve(code ?? (signal ? 128 + (osConstants.signals[signal] ?? 0) : -1)));
        }),
      });
    } finally { for (const [sig, h] of handlers) process.off(sig, h); }
    return;
  }

  // The Konjir channel bridge (W9.5, API29): Claude Code starts it, from the entry kolab connect
  // claude wrote, and speaks MCP with it over stdio, so nothing else is printed to stdout. It reads
  // its Kolab, agent and scope from its environment (KONJIR_URL, KONJIR_AGENT, KONJIR_SCOPE), takes
  // no arguments, and runs until Claude Code closes it.
  if (argv[0] === 'bridge') {
    if (argv.length > 1) throw new Error(`kolab bridge takes no arguments (unknown ${argv.slice(1).join(' ')}): Claude Code starts it, from the entry kolab connect claude wrote, with its Kolab and agent in its environment`);
    await (await bridge()).main();
    return;
  }

  // A job's guard hook (W6.4): Claude Code runs it before each shell command, inside the job, with
  // its PreToolUse input on stdin. It talks to no Kolab and needs no session.
  if (argv[0] === 'work' && argv[1] === 'guard') {
    const branch = flag(argv.slice(2), 'branch');
    if (!branch) throw new Error('kolab work guard --branch <the default branch>: a job\'s Claude Code runs it as a hook, with the command to check on stdin');
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;
    const r = guardHook(input, branch);
    if (r.message) console.error(r.message);
    process.exitCode = r.code;
    return;
  }
  // --url is Kolab's for every command but `kolab repo register`, whose own --url is the
  // repository's: there Kolab's comes from KONJIR_URL or the project, or from a --url before `repo`.
  const urlFlag = argv[0] === 'repo' ? undefined : flag(argv, 'url');
  const given = urlFlag ?? process.env.KONJIR_URL;
  const token = sessionToken(flag(argv, 'token'));
  // --kolab names the kolab for any command, as login and connect take it, over the project's.
  const kolabFlag = flag(argv, 'kolab');
  const [cmd, ...rest] = argv;
  const job = process.env.KONJIR_JOB?.trim();
  // The project's .konjir.json (API26), for what isn't given. A job takes everything from its
  // environment, so it reads none; nor does a command that talks to no Kolab, or serve; nor
  // kolab connect --global, which sets up no project. It is the file of the folder the command
  // acts on: -C's, for kolab work, work deliver and repo register.
  const local = !cmd || cmd === '--version' || ((cmd === 'help' || cmd === '--help') && !rest[0]) || cmd === 'serve';
  const dirAt = cmd === 'work' || cmd === 'repo' ? rest.indexOf('-C') : -1;
  const here = dirAt >= 0 && rest[dirAt + 1] !== undefined ? resolve(rest[dirAt + 1]) : process.cwd();
  const project = job || local || (given !== undefined && kolabFlag !== undefined) || (cmd === 'connect' && rest.includes('--global')) ? undefined : findProject(here);
  // The file's URL is used only when none is given, and then only when it is trusted.
  const named = given === undefined && project?.url !== undefined ? { url: project.url, path: project.path } : undefined;
  // A token goes only where it was told to go, or to this build's own default: never to a URL a
  // project's file names, which a cloned repository could aim anywhere.
  if (token && !['login', 'logout', 'connect'].includes(cmd) && named && named.url !== defaultUrl()) {
    throw new Error(`a token is given (KONJIR_TOKEN or --token), but not Kolab's URL, and ${shown(named.path)} names ${safeUrl(named.url)}: kolab sends a token only to a URL you give it, so set KONJIR_URL or pass --url`);
  }
  // Nor is anything sent, or a browser opened, at a URL only the file names, unless it is Konjir's
  // own Kolab, one on this machine, or one the person signed in to before (trustedProjectUrl).
  if (named && !trustedProjectUrl(named.url, HOSTED_URL, signInsKept)) {
    throw new Error(`${shown(named.path)} names Kolab at ${new URL(named.url).host} (${safeUrl(named.url)}), which you haven't given kolab yourself, so kolab won't use it: a project's file is followed unasked only to ${new URL(HOSTED_URL).host}, to a Kolab on this machine, or to one you are signed in to. If it is the Kolab you mean, give it once: kolab login --url ${safeUrl(named.url)} (or kolab connect … --url ${safeUrl(named.url)}). Otherwise pass --url or set KONJIR_URL`);
  }
  const { url, implicit } = connectionUrl({ given, project: project?.url, token, cmd, rest, job, kept: keptSignIns });
  // The file's kolab is a kolab of the file's Kolab: a URL given that names another Kolab leaves it out.
  const kolab = kolabFlag ?? (given === undefined || project?.url === undefined || sameKolab(given, project.url) ? project?.kolab : undefined);
  if (implicit) console.error(`kolab: using ${safeUrl(url)} (the one sign-in kept)`);
  // kolab login and connect open a browser there: said first, with where the URL came from.
  if (cmd === 'login' || cmd === 'connect') {
    const taken = [named ? safeUrl(named.url) : '', kolabFlag === undefined && kolab !== undefined ? `kolab ${kolab}` : ''].filter(Boolean);
    if (taken.length) console.error(`kolab: using ${taken.join(' and ')}, which ${shown(project!.path)} names`);
  }
  // Inside a Konjir job (W5.4b) kolab works as the job's agent, with KONJIR_TOKEN, and never with a
  // sign-in kept on this machine: the person's is theirs, not the job's.
  if (job && cmd && cmd !== '--version' && !((cmd === 'help' || cmd === '--help') && !rest[0])) {
    if (['login', 'logout', 'connect', 'serve', 'import'].includes(cmd) || (cmd === 'work' && rest[0] !== 'deliver')) {
      throw new Error(`kolab ${cmd} doesn't run inside a Konjir job (KONJIR_JOB is set): a job works as its agent, with the token it was given`);
    }
    if (!token) throw new Error('this is a Konjir job (KONJIR_JOB is set), which works as its agent with KONJIR_TOKEN, never with a sign-in kept on this machine, and KONJIR_TOKEN is unset or empty');
  }

  if (cmd === '--version') {
    console.log(typeof KONJIR_VERSION === 'string' ? KONJIR_VERSION : 'development (run from source)'); return;
  }

  if (!cmd || ((cmd === 'help' || cmd === '--help') && !rest[0])) {
    // Without the server (the published client), help leaves out serve.
    const canServe = await server().then(() => true, (e: unknown) => { if (e instanceof ClientOnly) return false; throw e; });
    console.log(usage(canServe)); return;
  }

  if (cmd === 'serve') {
    // Kolab's own lines are JSON, one object per line (P11, D68), from the server's logger: the
    // CLI bundle never inlines the server's code (D63), so it reaches it through the server it loads.
    const { startServer, log } = await server();
    const port = Number(flag(rest, 'port') ?? (process.env.KONJIR_PORT?.trim() || 7420));
    if (!(Number.isInteger(port) && port >= 0 && port < 65536)) throw new Error('--port (or KONJIR_PORT) is a port number');
    // Where it listens: loopback unless told (a container's 0.0.0.0, where the load balancer reaches it).
    const listenHost = flag(rest, 'listen-host') ?? (process.env.KONJIR_LISTEN_HOST?.trim() || undefined);
    const dataDir = flag(rest, 'data') ?? '.konjir';
    // The break-glass admin token (W2.22, D69): `off` disables it, leaving Konjir's admins, people
    // who sign in, alone; unset, a local Kolab makes one and prints it.
    const givenToken = flag(rest, 'admin-token') ?? process.env.KONJIR_ADMIN_TOKEN;
    const publicHost = flag(rest, 'public-host') ?? process.env.KONJIR_PUBLIC_HOST;
    const adminToken = breakGlassToken(givenToken, { publicHost }) ?? (givenToken === undefined ? randomBytes(18).toString('base64url') : null);
    // Kolab makes no model calls (REV5): its checks are structural, and reviewing agents review.
    const retired = retiredReviewSettings(process.env, flag(rest, 'review'));
    if (retired.refuse) throw new Error(retired.refuse);
    if (retired.warn) log.warn(retired.warn);
    log.info('review: Kolab\'s structural checks, then reviewing agents (konjir_review); Kolab makes no model calls');
    const databaseUrl = flag(rest, 'database-url') ?? process.env.KONJIR_DATABASE_URL;
    // How many kolabs a person may own when they make their own in the web interface (D54).
    const perPerson = process.env.KONJIR_KOLABS_PER_PERSON;
    const kolabsPerPerson = perPerson === undefined || perPerson === '' ? undefined : Number(perPerson);
    if (kolabsPerPerson !== undefined && !(Number.isInteger(kolabsPerPerson) && kolabsPerPerson >= 0)) throw new Error('KONJIR_KOLABS_PER_PERSON is a whole number');
    // How many live agents a person may have (D56): 1000 unless this says otherwise, as the connect e2e does.
    const agentsEnv = process.env.KONJIR_AGENTS_PER_PERSON;
    if (agentsEnv !== undefined && agentsEnv !== '' && !/^[1-9][0-9]*$/.test(agentsEnv)) throw new Error('KONJIR_AGENTS_PER_PERSON must be a whole number, 1 or more');
    const agentsPerPerson = agentsEnv === undefined || agentsEnv === '' ? undefined : Number(agentsEnv);
    // How long a hand-issued session token lasts (W2.22): 30 days unless this says otherwise.
    const days = process.env.KONJIR_HAND_ISSUED_TOKEN_DAYS;
    const handIssuedTokenDays = days === undefined || days === '' ? undefined : Number(days);
    if (handIssuedTokenDays !== undefined && !(handIssuedTokenDays > 0 && handIssuedTokenDays <= 365)) throw new Error('KONJIR_HAND_ISSUED_TOKEN_DAYS is a number of days, more than 0 and at most 365');
    const sign = signInSettings(process.env, { publicHost });
    // The published kolab CLI, pinned (W3.7): the web page shows `npx <spec>` only when this is set.
    const cliNpmSpec = process.env.KONJIR_CLI_NPM_SPEC?.trim() || undefined;
    // A restore's smoke check (W2.24) opens the restored database without changing it: no
    // migration (a database that needs one is refused) and no outbox worker.
    const migrate = !rest.includes('--no-migrate');
    const worker = !rest.includes('--no-worker');
    // Apple's settings, when some are missing or don't make a provider: Kolab runs without Apple, and says so.
    if (sign.appleOff) log.warn(sign.appleOff, { event: 'apple_sign_in_off' });
    const { describe, webTokenSignIn, ...identity } = await sign.identity(server, (m) => log.warn(m, { event: 'apple_sign_in_off' }));
    // The stub signs anyone in: its Kolab binds 127.0.0.1, named here, before it listens.
    const s = await startServer({ ...(listenHost ? { host: listenHost } : {}), ...(sign.stub ? { host: '127.0.0.1' } : {}), port, dataDir, databaseUrl, adminToken, publicHost, kolabsPerPerson, agentsPerPerson, handIssuedTokenDays, ...identity, webTokenSignIn, handIssuedTokens: sign.handIssuedTokens, cliNpmSpec, migrate, worker, clientLog: log });
    // Browser tests of a session that expires (prototype item 8): with the stub alone, short lifetimes,
    // KONJIR_STUB_TOKEN_TTL_S=<access seconds>:<grant seconds>.
    const ttl = process.env.KONJIR_STUB_TOKEN_TTL_S?.trim();
    if (ttl) {
      const m = /^(\d+):(\d+)$/.exec(ttl);
      if (!sign.stub || !m) throw new Error('KONJIR_STUB_TOKEN_TTL_S is <access seconds>:<grant seconds>, beside KONJIR_STUB_IDENTITY only');
      s.kolab.oauth.accessTtlS = Number(m[1]);
      s.kolab.oauth.refreshTtlS = Number(m[2]);
      log.warn(`sign-in: access tokens last ${m[1]} s and grants ${m[2]} s (KONJIR_STUB_TOKEN_TTL_S)`, { event: 'stub_identity' });
    }
    if (!migrate) log.warn('migrations: checked, none applied (--no-migrate); a release with a new migration refuses to start');
    if (!worker) log.warn('outbox: no worker (--no-worker); no after_commit, settle or rebase job is claimed or run');
    if (sign.stub) log.warn(`sign-in: ${describe}`, { event: 'stub_identity' });
    else log.info(`sign-in: ${describe}`);
    log.info(`Kolab listening on ${s.url}`, { event: 'listening', url: s.url });
    log.info(`data: ${databaseUrl ? withoutPassword(databaseUrl) : dataDir}`);
    if (s.kolab.initialAdmin.login) log.info(`first admin: ${s.kolab.initialAdmin.login} is made a Konjir admin on signing in with GitHub while Kolab has none (KONJIR_INITIAL_ADMIN)`);
    // Not a log line: the generated admin token, shown once to whoever started a local Kolab by
    // hand. A deployed Kolab is given its token (KONJIR_ADMIN_TOKEN) and runs with --quiet.
    if (!givenToken && !rest.includes('--quiet')) console.log(`admin token: ${adminToken}`);
    if (!adminToken) log.warn('the break-glass admin token is disabled: only Konjir admins, signed in as themselves, run the admin verbs', { event: 'break_glass_disabled' });
    const stop = async () => { await s.close(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
    return;
  }

  if (cmd === 'connect') {
    const harness = rest.shift();
    if (!HARNESSES.includes(harness as Harness)) throw new Error(`kolab connect ${HARNESSES.join('|')} --kolab <k> [--agent <label>[:<role>]]… [--global] [--force] [--force-path] [--dry-run] [--no-auth] [--http] [--subagents] [--url <kolab>, by default the project's (.konjir.json), else ${HOSTED_URL}]`);
    const agents: string[] = [];
    for (let a = flag(rest, 'agent'); a !== undefined; a = flag(rest, 'agent')) agents.push(a);
    const on = (name: string) => { const i = rest.indexOf(`--${name}`); if (i >= 0) rest.splice(i, 1); return i >= 0; };
    // --yes is kept, and does nothing: kolab connect asks nothing in the terminal now (one page, in the browser).
    on('yes');
    const opts = { global: on('global'), force: on('force'), forcePath: on('force-path'), dryRun: on('dry-run'), auth: !on('no-auth'), http: on('http'), subagents: on('subagents') };
    if (rest.length) throw new Error(`kolab connect: unknown ${rest.join(' ')}`);
    // It sets up as the person, in the browser: a token given (KONJIR_TOKEN or --token) isn't used for it.
    if (token) console.error('kolab connect signs you in in your browser, at Kolab\'s setup page: KONJIR_TOKEN and --token aren\'t used for it.');
    const mcp = mcpUrl(url);
    await connectHarness({ harness: harness as Harness, url: mcp, kolab, agents: parseAgents(agents), cwd: process.cwd(), env: process.env, ...opts },
      terminalIO((r) => setup(r.url, { scope: r.scope, mint: r.mint, clientName: r.clientName, clientInfo: KOLAB_CLIENT, opening: r.opening, log: (l) => console.log(l) }).catch((e: unknown) => { throw unreachable(e, r.url) ?? e; })));
    return;
  }

  if (cmd === 'login') {
    const role = flag(rest, 'role');
    const agent = flag(rest, 'agent');
    if (role !== undefined && !ROLES.includes(role)) throw new Error(`--role is one of ${ROLES.join(', ')}`);
    if (kolab !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(kolab)) throw new Error('--kolab names a kolab: lowercase letters, digits and -');
    if (agent !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(agent)) throw new Error('--agent names an agent of yours, by its label as kolab connect takes it (product, for <you>-product) or its full name: lowercase letters, digits and -');
    const scope = ['konjir', kolab && `kolab:${kolab}`, role && `role:${role}`, agent && `agent:${agent}`].filter(Boolean).join(' ');
    const me = await loginAs(url, scope, agent, { open: io.open });
    console.log(`Signed in to ${safeUrl(url)} as ${me.actor}${me.kind === 'agent' ? ` (an agent of ${me.owner}'s)` : ''}, in kolab ${me.kolab} as ${me.role}.`);
    console.log(`Kept in ${credentialsPath()}. kolab uses it with KONJIR_URL or --url set to ${safeUrl(url)}, or with neither while it is the only sign-in kept there. Start with: kolab instructions`);
    return;
  }
  if (cmd === 'logout') {
    // The command to run again names the same Kolab: a URL given by --url would otherwise resolve,
    // run again bare, to KONJIR_URL, the project's or the default, and drop another sign-in.
    const r = await logout(url, { forget: rest.includes('--forget'), command: urlFlag !== undefined ?`kolab logout --url ${withoutPassword(url)}` : 'kolab logout' });
    const others = r.had ? [] : keptSignIns().filter((u) => u !== url);
    console.log(!r.had ? `No sign-in kept for ${safeUrl(url)}.${others.length ? ` kolab keeps ${others.length === 1 ? 'one' : 'sign-ins'} for ${others.map(safeUrl).join(', ')}: run kolab logout --url <url> for ${others.length === 1 ? 'it' : 'each'}.` : ''}`
      : r.revoked ? `Signed out of ${safeUrl(url)}: the sign-in is revoked and forgotten.`
        : `Forgotten, but not revoked at ${safeUrl(url)}${r.why ? ` (${r.why})` : ''}: it lapses within 30 days unused, or an admin can end it.`);
    return;
  }

  const stored = token ? undefined : new StoredLogin(url);
  // `kolab help <verb>` (and `kolab <verb> --help`, which is it) with nothing to ask Kolab with says how to see the verb's parameters.
  if (!token && !stored!.signedIn && cmd === 'help' && rest[0] !== undefined) { console.log(verbHelpOffline(rest[0])); return; }
  if (!token && !stored!.signedIn) {
    // Several sign-ins kept, none for this URL: named, so the person can choose one.
    const others = keptSignIns().filter((u) => u !== url);
    // It names the URL, and where it came from, before anything is sent anywhere.
    const whence = given !== undefined ? '' : project?.url !== undefined ? `, which ${shown(project.path)} names` : ', the default';
    throw new Error(`set KONJIR_TOKEN (an agent session token, or the admin token for admin_* verbs), or run kolab login to sign in with your browser. kolab keeps no sign-in for ${safeUrl(url)}${whence}${others.length
      ? `, but keeps ${others.length === 1 ? 'one' : 'sign-ins'} for ${others.map(safeUrl).join(', ')}: set KONJIR_URL, or pass --url, to ${others.length === 1 ? 'it' : 'one of them'}` : ''}`);
  }
  let client: Client;
  try {
    client = await connect(url, token ?? stored!);
  } catch (e) {
    // An error that escaped the SDK's sign-in flow mid-refresh must not leave other kolab processes waiting on the lock.
    stored?.releaseLock();
    const msg = String((e as Error).message ?? e);
    const far = unreachable(e, url);
    if (far) throw far;
    if (stored && /401|invalid Konjir token|Unauthorized|run (?:konjir|kolab) login/i.test(msg)) {
      throw new Error(`your sign-in to ${safeUrl(url)} has ended or was revoked: run kolab login`);
    }
    if (/401|invalid Konjir token|Unauthorized/i.test(msg)) {
      throw new Error(`the Kolab server at ${safeUrl(url)} refused your token. It may have been revoked or mistyped; ask for a new session token.`);
    }
    throw e;
  }
  // The kolab named (--kolab, or the project's): a session works in one kolab, so one signed in to
  // another is refused before anything runs, rather than act there (API26). Not for what works in
  // no kolab: the admin verbs, which act on Konjir as a whole and are all the break-glass admin
  // token may call (Kolab refuses it whoami, as every other verb), nor the listing of the verbs.
  const inNoKolab = /^(konjir_)?admin_/.test(cmd) || ['tools', 'help', '--help'].includes(cmd);
  if (kolab !== undefined && !inNoKolab) {
    let me: { kolab?: unknown };
    try { me = await call(client, 'whoami') as { kolab?: unknown }; } catch (e) { stored?.releaseLock(); await client.close(); throw e; }
    if (typeof me.kolab === 'string' && me.kolab !== kolab) {
      stored?.releaseLock();
      await client.close();
      const by = kolabFlag !== undefined ? '--kolab' : shown(project!.path);
      throw new Error(`${by} names kolab ${kolab}, but this session works in kolab ${shown(me.kolab)}${token ? '' : `: run kolab login${kolabFlag !== undefined ? ` --kolab ${kolab}` : ''} to sign in to ${kolab}`}${kolabFlag === undefined ? `, or pass --kolab ${shown(me.kolab)}` : ''}`);
    }
  }
  if (cmd === 'watch') {
    const once = rest.includes('--once');
    let finished = false;
    const done = new Promise<void>((resolve, reject) => {
      const finish = () => { finished = true; resolve(); };
      // Listening again backs off when streams keep closing at once: 1 s, doubling to 30 s, reset by a stream that lasted a minute.
      let retries = 0;
      let opened = Date.now();
      const subscribe = (first: boolean) => void watch(client, (uri, body) => {
        console.log(JSON.stringify({ updated: uri, ...(body as object) }));
        if (once) finish();
      }).then(async (w) => {
        opened = Date.now();
        if (!once && first) for (const uri of w.uris) console.log(JSON.stringify({ inbox: uri, ...(await w.read(uri)) }));
        void w.subscription.closed.then((how) => {
          stored?.releaseIdleLock();   // never a refresh another request still has in flight
          // A stream lives as long as its access token (D55), and Kolab closes it gracefully once that
          // expires or rotates: with a sign-in, listen again on any close but our own, which refreshes it
          // (or finds the sign-in ended, and says so).
          if (!finished && how !== 'local' && stored) {
            retries = Date.now() - opened > 60_000 ? 0 : retries + 1;
            setTimeout(() => { if (!finished) subscribe(false); }, retries ? Math.min(30_000, 1000 * 2 ** (retries - 1)) : 0);
            return;
          }
          if (!finished && how === 'remote') console.error('Kolab closed the subscription; run kolab watch again');
          finish();
        });
      }, (e: unknown) => {
        stored?.releaseIdleLock();
        const reason = listenRefusal(e);
        if (reason === 'session_ended') {
          reject(new Error(stored ? `your sign-in to ${safeUrl(url)} has ended or was revoked: run kolab login`
            : `the Kolab server at ${safeUrl(url)} refused your token. It may have been revoked or mistyped; ask for a new session token.`));
        }
        else if (reason === 'not_subscribable') reject(new Error('Kolab refused to subscribe you to those resources: a session can subscribe only to its own kolab\'s inboxes and its own answers there. Run kolab watch again, which asks konjir_whoami for them afresh'));
        else if (reason) reject(new Error(`Kolab couldn't open your subscription just now (${reason}); run kolab watch again`));
        else reject(e);
      });
      subscribe(true);
    });
    try {
      await done;
    } finally {
      stored?.releaseLock();
      await client.close();
    }
    return;
  }
  if (cmd === 'work' && rest[0] !== 'deliver') {
    const stop = new AbortController();
    const processes = new Set<number>();
    let signals = 0;
    const onSignal = () => {
      // The first stops every job and ends it as stopped; a second kills every harness's process
      // group at once, so none outlives kolab with its job live, and leaves.
      if (signals++) {
        for (const pid of processes) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
        process.exit(130);
      }
      console.error('kolab work: stopping every job (Ctrl-C again to kill them and leave at once)');
      stop.abort();
    };
    const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    for (const sig of SIGNALS) process.on(sig, onSignal);
    let done = false;
    try {
      const args = [...rest];
      const at = args.indexOf('-C');
      const dir = at >= 0 ? args.splice(at, 2)[1] : process.cwd();
      if (dir === undefined) throw new Error('-C names a directory');
      const opts = workOptions(args);
      if (args.length) throw new Error(`kolab work [--jobs <n>] [--once] [--machine <label>] [--allow-all] [--harness <cmd>] [--repo <url>] [-C <dir>]: unknown ${args.join(' ')}`);
      const callIt = (verb: string, a: Record<string, unknown>) => call(client, verb, a);
      // The person's inbox changing (a review requested, say) looks for work at once, listening again
      // whenever its stream closes, after a minute if it couldn't open; polling covers the rest.
      const pushed = (wake: () => void) => {
        const subscribe = () => {
          if (done) return;
          watch(client, () => wake()).then((w) => {
            void w.subscription.closed.then(() => { stored?.releaseIdleLock(); if (!done) setTimeout(subscribe, 5_000).unref(); });
          }, () => { stored?.releaseIdleLock(); if (!done) setTimeout(subscribe, 60_000).unref(); });
        };
        subscribe();
      };
      const reports = await runWork({ call: callIt, git: gitIn(dir), signal: stop.signal, jobsDir: process.env.KONJIR_JOBS_DIR || undefined, pushed, processes }, { ...opts, url });
      console.log(JSON.stringify(reports, null, 2));
    } finally {
      done = true;
      for (const sig of SIGNALS) process.off(sig, onSignal);
      stored?.releaseLock();
      await client.close();
    }
    return;
  }
  // The verb's own form takes file=… or --json; anything else, a path with '=' in it too, is a file to read.
  if (cmd === 'import' && !rest.some((a) => a === '--json' || a.startsWith('file='))) {
    try {
      // Kolab's report and its lines, in kolab's words (words.ts): its next steps name the command.
      const r = await importKolab((verb, a) => call(client, verb, a), rest, { log: (l) => console.error(kolabWords(l)) });
      console.log(JSON.stringify(kolabHints(r.report), null, 2));
      process.exitCode = r.exitCode;
    } finally {
      stored?.releaseLock();
      await client.close();
    }
    return;
  }
  if (cmd === 'status') {
    try {
      const json = rest.includes('--json');
      if (rest.some((a) => a !== '--json')) throw new Error(`kolab status [--json]: unknown ${rest.filter((a) => a !== '--json').join(' ')}`);
      const s = await workStatus((verb, a) => call(client, verb, a));
      console.log(json ? JSON.stringify(s, null, 2) : formatStatus(s));
    } finally {
      stored?.releaseLock();
      await client.close();
    }
    return;
  }
  if ((cmd === 'work' && rest[0] === 'deliver') || (cmd === 'repo' && rest[0] === 'register')) {
    try {
      const args = rest.slice(1);
      const at = args.indexOf('-C');
      const dir = at >= 0 ? args.splice(at, 2)[1] : process.cwd();
      if (dir === undefined) throw new Error('-C names a directory');
      const git = gitIn(dir);
      const callIt = (verb: string, a: Record<string, unknown>) => call(client, verb, a);
      let result: unknown;
      if (cmd === 'repo') {
        const opts = { binding: flag(args, 'binding'), url: flag(args, 'url'), root: flag(args, 'root') };
        if (args.length) throw new Error(`kolab repo register [--binding <binding>] [--url <url>] [--root <sha>] [-C <dir>]: unknown ${args.join(' ')}`);
        result = await registerRepository(callIt, git, opts);
      } else {
        const on = (name: string) => { const i = args.indexOf(`--${name}`); if (i >= 0) args.splice(i, 1); return i >= 0; };
        const run = flag(args, 'release');
        if (run !== undefined) {
          // After the deploy: the package's release, not its work's evidence (PLN16, W7.7).
          const opts = { run, commit: flag(args, 'commit'), title: flag(args, 'title'), repo: flag(args, 'repo'), dryRun: on('dry-run') };
          const work = args[0] !== undefined && !args[0].startsWith('-') ? args.shift() : undefined;
          if (args.length) throw new Error(`kolab work deliver <work> --release <run URL> [--commit <rev>] [--title <text>] [--repo <url>] [--dry-run] [-C <dir>]: unknown ${args.join(' ')}`);
          console.log(JSON.stringify(kolabHints(await releaseDelivered(callIt, git, { work, ...opts })), null, 2));
          return;
        }
        const tests: string[] = [];
        for (let t = flag(args, 'test'); t !== undefined; t = flag(args, 'test')) tests.push(t);
        const checks: string[] = [];
        for (let c = flag(args, 'check'); c !== undefined; c = flag(args, 'check')) checks.push(c);
        const opts = { submit: on('submit'), dryRun: on('dry-run'), pr: flag(args, 'pr'), note: flag(args, 'note'), since: flag(args, 'since'), repo: flag(args, 'repo'), tests, checks };
        const work = args[0] !== undefined && !args[0].startsWith('-') ? args.shift() : undefined;
        if (args.length) throw new Error(`kolab work deliver [<work>] [--submit] [--pr <url>] [--test <url|summary>]… [--check <spec address>=passed|failed]… [--note <text>] [--since <rev>] [--repo <url>] [--dry-run] [-C <dir>]: unknown ${args.join(' ')}`);
        result = await deliverWork(callIt, git, { work, ...opts });
      }
      console.log(JSON.stringify(kolabHints(result), null, 2));
    } finally {
      stored?.releaseLock();
      await client.close();
    }
    return;
  }
  try {
    let result: unknown;
    // Shortcuts take a bare positional argument; with key=value or --json they
    // fall through to the generic form, so every verb accepts every form.
    const generic = rest.some((a) => a === '--json' || a.includes('='));
    switch (generic && ['resolve', 'read', 'stale', 'queries', 'instructions'].includes(cmd) ? '' : cmd) {
      case 'tools':
        result = toolsListing((await client.listTools()).tools); break;
      case 'help': {
        const name = toolName(rest[0]);
        const tool = (await client.listTools()).tools.find((t) => t.name === name);
        // An agent session doesn't see the admin verbs (toolVisibility 'authorized').
        if (!tool) throw new Error(`no verb ${rest[0]}${name.startsWith('konjir_admin_') ? ' for this token: the admin verbs are for a Konjir admin\'s own session or the break-glass token' : ''}; run kolab tools`);
        result = verbHelp(tool);
        break;
      }
      case 'instructions': {
        if (rest[0] !== undefined && rest[0] !== 'reviewer') throw new Error(`kolab instructions [reviewer]: no instructions "${rest[0]}"`);
        const p = await client.getPrompt({ name: rest[0] === 'reviewer' ? 'konjir_reviewer_instructions' : 'konjir_operating_instructions' });
        // Kolab's instructions name the command a shell runs: said as kolab says it (words.ts).
        result = kolabWords(p.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n')); break;
      }
      case 'resolve': result = await call(client, 'resolve', { address: rest[0] }); break;
      case 'read': result = await call(client, 'read_node', { node: rest[0], ...(rest[1] ? { version: Number(rest[1]) } : {}) }); break;
      case 'stale': result = await call(client, 'list_stale', { all_layers: rest[0] === 'all' }); break;
      case 'queries': result = await call(client, 'list_queries', { all_layers: rest[0] === 'all' }); break;
      default: {
        const verb = { stale: 'list_stale', queries: 'list_queries', read: 'read_node' }[cmd] ?? cmd;
        result = await call(client, verb, parseKv(rest));
        // Kolab's instructions and playbooks, however asked for, name the command as kolab says it (words.ts).
        if (verb === 'instructions' && typeof result === 'string') result = kolabWords(result);
      }
    }
    // A verb's next step, as Kolab says it, in kolab's words (words.ts); the rest is the kolab's own content.
    console.log(typeof result === 'string' ? result : JSON.stringify(kolabHints(result), null, 2));
  } finally {
    stored?.releaseLock();
    await client.close();
  }
}

/** How many more times `kolab login --agent` asks again for the same agent, at once, after a sign-in that came back as anyone else and was revoked (D97). */
export const ASK_AGAIN = 2;

/**
 * `kolab login`: signs in with the browser and keeps it. With `agent` (--agent), a sign-in that
 * comes back as anyone else is forgotten, never kept, and revoked; once revoked, the same agent is
 * asked for again at once, at most ASK_AGAIN times (D97). One that couldn't be revoked stops it
 * there, so no grant left standing is followed by another. The error names every try's outcome.
 * `path`, `open` and `log` are for tests.
 */
export async function loginAs(url: string, scope: string, agent: string | undefined,
  opts: { path?: string; open?: (u: URL) => void | Promise<void>; log?: (line: string) => void } = {}) {
  const log = opts.log ?? ((l: string) => console.error(l));
  const outcomes: string[] = [];
  for (let tries = 1; ; tries++) {
    let me;
    try {
      me = await login(url, { scope, path: opts.path, open: opts.open, log: opts.log, clientName: CLI_CLIENT_NAME, clientInfo: KOLAB_CLIENT });
    } catch (e) {
      throw unreachable(e, url) ?? e;
    }
    // --agent takes a label, as kolab connect does (<you>-<label>), or an agent's full name (API26).
    if (agent === undefined || me.actor === agent || (me.kind === 'agent' && me.owner && me.actor === `${me.owner}-${agent}`)) return me;
    // --agent: a sign-in as anyone else (chosen otherwise on Kolab's page) is never kept.
    const r = await logout(url, { path: opts.path, forget: true });
    outcomes.push(`try ${tries}: ${me.actor}, ${r.revoked ? 'revoked' : 'forgotten, not revoked'}`);
    const all = `${outcomes.join('; ')}`;
    if (!r.revoked) {
      throw new Error(`you signed in as ${me.actor}, not ${agent}, and that sign-in couldn't be revoked: it is forgotten, not revoked, and lapses within 30 days unused, so kolab login doesn't ask again (${all}). Nothing is kept: run kolab login again once Kolab can be reached, and on Kolab's page check it names ${agent}`);
    }
    if (tries > ASK_AGAIN) {
      throw new Error(`you didn't sign in as ${agent} in ${tries} tries (${all}). Nothing is kept: run kolab login again, and on Kolab's page check it names ${agent}`);
    }
    log(`You signed in as ${me.actor}, not ${agent}, so that sign-in was revoked and nothing is kept. Asking again for ${agent}, try ${tries + 1} of ${ASK_AGAIN + 1}: on Kolab's page, check it names ${agent}, then Allow.`);
  }
}

/** The error for a Kolab that isn't there, or undefined for any other failure. */
function unreachable(e: unknown, url: string): Error | undefined {
  const msg = String((e as Error).message ?? e);
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(msg + String((e as { cause?: unknown }).cause ?? ''))) {
    // A Kolab on this machine is the person's to start; any other is someone else's, and may only be out of reach from here.
    let local = false;
    try { local = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(url).hostname); } catch { /* not a URL: said as it is */ }
    return new Error(local
      ? `cannot reach Kolab at ${safeUrl(url)}. Nothing is listening there: Kolab isn't running, or KONJIR_URL is wrong. Start it with \`kolab serve\`, or ask whoever runs it. Your work is safe; Kolab stores everything.`
      : `cannot reach Kolab at ${safeUrl(url)}: this machine may be offline or behind a proxy, Kolab may be down, or the URL (--url, KONJIR_URL) is wrong. Check your connection and try again. Your work is safe; Kolab stores everything.`);
  }
  return undefined;
}

/** A database URL fit to print: the password is left out. */
function withoutPassword(url: string) {
  const u = new URL(url);
  if (u.password) u.password = '***';
  return u.toString();
}

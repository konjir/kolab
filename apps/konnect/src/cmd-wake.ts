/**
 * `konnect wake`: plumbing, run by the agent's harness as a hook after each of its turns (Claude
 * Code: a Stop and a SessionStart hook with `asyncRewake`, which `konnect agent run <name> claude`
 * passes on the command line). It waits in the background for a message that wakes the agent, then
 * says so on standard error and exits with status 2, which starts a turn in the idle session.
 *
 * What it says is a notice (wake.ts): that messages wait, and where, never their words. Each
 * message is announced once: what was announced is kept beside the agent's login, so a message the
 * agent left unreceived doesn't wake it again after every turn; a new session of the harness starts
 * afresh, and hears of what an earlier one never received. A newer `konnect wake` for the same agent
 * takes over from an older one, which sees so and ends quietly; so does one whose harness has gone.
 *
 * It wakes the agent too when its instructions changed from what it last read (config.ts): its
 * owner's own, or its profile's. The harness's system prompt is fixed for the session, so the notice
 * says to read them with konnect_instructions. It is looked for as the hook starts, and when the
 * service signals the agent with nothing new in its answers, which is how a write to them arrives.
 *
 * And it wakes the agent when a schedule of its profile comes due (schedule.ts). This process only
 * waits while the harness is idle, so a schedule due during a turn fires as that turn ends, and the
 * heartbeat counts from when this wait began: the whole of it idle.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { StoredLogin } from '@konjir/login';
import { KonnectBridge } from '@konjir/channel-bridge/bridge';
import { listenList } from './agents.js';
import { CLIENT_NAME, Refused, SignInError, type TeamClient } from './client.js';
import { PROFILE, configFile, lookNow, readKept, saidChange, sameBody, type AgentConfig } from './config.js';
import { withReminder } from './reminder.js';
import { ScheduleTimer, schedFile } from './schedule.js';
import type { Ctx } from './context.js';
import { UsageError, Woke } from './errors.js';
import { clearHarness } from './cmd-harness.js';
import { agentFile } from './teams.js';
import { wakeDescriber, type Waking } from './wake.js';

/**
 * What is kept between one `konnect wake` and the next: whose turn it is to wait (`claim`, a word
 * only that process knows), the harness session the announcements were made to, and their ids.
 */
interface WakeState { claim?: string; session?: string; announced?: string[]; waiting?: boolean }

/**
 * Whether the agent's harness is waiting for a message now, as its hook last left it: true from
 * the moment a `konnect wake` starts waiting until it wakes the harness. The agent's own server
 * (`konnect mcp`) tells the service from this whether the agent is idle or working.
 */
export const waitingNow = (team: string, label: string, env: Record<string, string | undefined>): boolean => read(wakeFile(team, label, env)).waiting === true;

/** The most announced ids kept: enough to cover everything unread an agent could be shown. */
const KEPT = 500;
/** How often a waiting process looks whether a newer one has taken over, or its harness has gone. */
const LOOK_EVERY_MS = 3_000;
/** How long a hook that woke its agent for a schedule waits to tell the service so. */
const RAN_WAIT_MS = 2_500;
/** While the service can't be reached as the hook starts, how long between tries: it grows to the second. */
const RETRY_MS = [2_000, 60_000] as const;
/** How long after a signal it looks whether the agent's instructions changed: the agent's own write is kept by its server first, and is then no change. */
const CHANGE_LOOK_MS = 1_500;

const read = (file: string): WakeState => { try { const s = JSON.parse(readFileSync(file, 'utf8')) as WakeState; return s && typeof s === 'object' ? s : {}; } catch { return {}; } };
const write = (file: string, state: WakeState) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  renameSync(tmp, file);
};

/** Where an agent's wake state is kept: beside its login. */
export const wakeFile = (team: string, label: string, env: Record<string, string | undefined>) => join(dirname(agentFile(team, label, env)), `${label}.wake.json`);

/** What of `w` hasn't been announced, by id. */
export function unannounced(w: Waking, announced: ReadonlySet<string>): Waking {
  return { direct: w.direct.filter((m) => !announced.has(m.id)), woken: w.woken.filter((m) => !announced.has(m.id)) };
}

/** What the harness gives its hook on standard input (Claude Code: JSON naming the session), or '' when it gives nothing in time. */
export async function hookInput(): Promise<string> {
  if (process.stdin.isTTY) return '';
  return new Promise((resolve) => {
    let text = '';
    const done = () => { clearTimeout(t); process.stdin.pause(); resolve(text); };
    const t = setTimeout(done, 500);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { text += d; });
    process.stdin.once('end', done);
    process.stdin.once('error', done);
  });
}

export async function wake(ctx: Ctx, rest: string[]): Promise<void> {
  // Exit status 2 with words on standard error is what wakes the harness: nothing but a message
  // for the agent may end this command that way, so its own mistakes are plain failures (1).
  const plain = (e: unknown) => (e instanceof UsageError ? new Error(e.message) : e);
  if (rest.length) throw new Error(`konnect wake: unknown ${rest.join(' ')}`);
  if (ctx.as.kind !== 'agent') throw new Error('konnect wake runs as an agent, from its harness: KONNECT_AGENT names it');
  const { label } = ctx.as;
  let team: string, file: string;
  try { team = ctx.team(); file = ctx.file(team); } catch (e) { throw plain(e); }
  const stateFile = wakeFile(team, label, ctx.env);
  // A turn has ended, or a session started: whatever the harness waited for in the last one (cmd-harness.ts), it waits no more.
  clearHarness(team, label, ctx.env);

  // The harness's session, when it says: what was announced to an earlier session that never
  // received it is this one's to hear.
  let session: string | undefined;
  try { const given = JSON.parse(await (ctx.io.hookInput ?? hookInput)()) as { session_id?: unknown }; if (typeof given?.session_id === 'string') session = given.session_id; } catch { /* none given */ }

  // The newest waits. It takes the claim, and an older process for the same agent, which looks at
  // the claim as it waits, ends by itself: nothing is ever signalled.
  const claim = randomBytes(12).toString('hex');
  const before = read(stateFile);
  const announced = new Set(session !== undefined && before.session !== session ? [] : before.announced ?? []);
  write(stateFile, { claim, ...(session !== undefined ? { session } : {}), announced: [...announced], waiting: true });
  const mine = () => read(stateFile).claim === claim;
  // A harness that has gone leaves its hook an orphan (the parent is then 1): nobody is there to wake.
  const parent = process.ppid;
  const alone = () => process.ppid !== parent;

  // Whose login this is, checked before anything is listened to. A service that can't be reached
  // just now is tried again: a hook that gave up here would leave the session unwoken until someone typed.
  let actor: string | undefined;
  let owner: string | undefined;
  // The agent's instructions, when they changed from what it last read: looked for in the same session, and whenever the service signals a write.
  const named = ctx.env.KONNECT_PROFILE && PROFILE.test(ctx.env.KONNECT_PROFILE) ? ctx.env.KONNECT_PROFILE : undefined;
  const keptFile = configFile(file);
  // Its profile's schedules, as they are at each look, whether or not anything else changed.
  const timer = new ScheduleTimer(schedFile(file), ctx.io.now);
  timer.idleFrom((ctx.io.now ?? Date.now)());
  // The profile whose reminder goes with whatever wakes the agent: as the service holds it at the last look, or as it was kept.
  const held = readKept(keptFile);
  let runsWith = (held?.latest ?? held?.config)?.profile;
  const changed = async (client: TeamClient): Promise<{ notice: string; now: AgentConfig } | undefined> => {
    const looked = await lookNow(client, label, named, keptFile);
    if (looked) { timer.set(looked.now.profile, looked.now.owner); runsWith = looked.now.profile; }
    return looked?.notice ? { notice: looked.notice, now: looked.now } : undefined;
  };
  let change: { notice: string; now: AgentConfig } | undefined;
  /** The schedule this wait ended for. */
  let rang: { name: string; notice: string } | undefined;
  for (let waitMs: number = RETRY_MS[0]; actor === undefined;) {
    try {
      const client = await ctx.open(team);
      actor = client.me.actor;
      owner = client.me.owner ?? undefined;
      change = await changed(client);
      await client.close();
    } catch (e) {
      if (e instanceof SignInError || e instanceof Refused || e instanceof UsageError) throw plain(e);
      await ctx.pause(waitMs);
      if (!mine() || alone()) return;
      waitMs = Math.min(waitMs * 2, RETRY_MS[1]);
    }
  }

  const wakeOn = new Set(listenList(ctx.env.KONNECT_WAKE_ON ?? ctx.env.KONNECT_LISTEN ?? undefined));
  let last: Waking = { direct: [], woken: [] };
  const fresh = (w: Waking) => (last = unannounced(w, announced));

  const messages = wakeDescriber(wakeOn, fresh, owner);
  const notice = change ? change.notice : await new Promise<string | undefined>((resolve) => {
    let looking: ReturnType<typeof setInterval> | undefined;
    let look: ReturnType<typeof setTimeout> | undefined;
    const bridge = new KonnectBridge({
      url: ctx.url, login: new StoredLogin(ctx.url, { path: file, clientName: CLIENT_NAME }), agent: actor,
      catalog: false, channelName: 'konnect',
      describe: {
        startup: messages.startup,
        change: (uri, before, after) => {
          // A signal with nothing new in the answers: a write to the owner's instructions, profiles or memory, perhaps.
          if (sameBody(before, after) && !done && look === undefined) {
            look = setTimeout(() => {
              look = undefined;
              void (async () => {
                const client = await ctx.open(team);
                try { change = await changed(client); } finally { await client.close(); }
                if (change) end(change.notice);
              })().catch(() => undefined);
            }, CHANGE_LOOK_MS);
          }
          return messages.change(uri, before, after);
        },
      },
      loginCommand: `konnect agent add ${label} (run by the agent's owner)`,
      // Only a message for the agent wakes it. What the bridge says of its own troubles (a login
      // that lapsed, a service it can't reach) comes this way too, with nothing waking: left unsaid.
      forward: async (m) => { if (last.direct.length + last.woken.length) end(m.content); },
      // Standard error is what the agent is shown when it wakes: nothing else is written there.
      log: () => undefined,
    });
    let done = false;
    const end = (said: string | undefined) => {
      if (done) return;
      done = true;
      clearInterval(looking);
      clearTimeout(look);
      process.off('SIGTERM', quiet);
      process.off('SIGINT', quiet);
      void bridge.stop().catch(() => undefined).then(() => resolve(said));
    };
    const quiet = () => end(undefined);
    const ring = () => {
      if (done) return;
      const due = timer.look();
      if (due) { rang = { name: due.schedule.name, notice: due.notice }; end(due.notice); }
    };
    const tick = () => { if (!mine() || alone()) quiet(); else ring(); };
    // It keeps this process waiting, as it always has, and every way out of the wait goes through `end`, which clears it.
    if (ctx.io.looks) ctx.io.looks(tick); else looking = setInterval(tick, LOOK_EVERY_MS);
    process.on('SIGTERM', quiet);
    process.on('SIGINT', quiet);
    (ctx.io.waking ?? (() => undefined))(quiet);
    bridge.start();
    // Last, once a signal is heard and the bridge is there to stop: what came due during the turn that just ended, fires at once.
    ring();
  });
  if (notice === undefined) return;
  // The harness is about to start a turn: whatever the last one left said (a turn that failed ends
  // with no Stop, so nothing took it away), it is said no more.
  clearHarness(team, label, ctx.env);
  for (const m of [...last.direct, ...last.woken]) announced.add(m.id);
  // Told once: the next look finds it said, until the agent reads its instructions or they change again.
  if (change && notice === change.notice) saidChange(keptFile, change.now);
  // A schedule that fired is due again only at its next time, and the service is told it ran, for whoever looks at the profile.
  const fired = rang && notice === rang.notice ? rang.name : undefined;
  if (fired) timer.fired(fired);
  // What was announced is kept whoever holds the claim now: a newer process keeps its own claim.
  const now = read(stateFile);
  // The harness is woken, so it waits no more; unless a newer process has taken over, whose waiting is its own to say.
  write(stateFile, { ...(now.claim ? { claim: now.claim } : {}), ...(now.claim !== claim && now.waiting ? { waiting: true } : {}), ...(now.session !== undefined ? { session: now.session } : session !== undefined ? { session } : {}), announced: [...new Set([...(now.session === session ? now.announced ?? [] : []), ...announced])].slice(-KEPT) });
  // The service is told the schedule ran, for whoever looks at the profile, last of all and for a
  // moment only: the notice is this process's exit, and a service that is slow never holds the wake.
  const of = timer.profileName;
  if (fired && of) {
    let gave: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      ctx.open(team).then(async (client) => { try { await client.ranSchedule(of, fired); } finally { await client.close(); } }).catch(() => undefined),
      new Promise<void>((r) => { gave = setTimeout(r, RAN_WAIT_MS); gave.unref?.(); }),
    ]);
    clearTimeout(gave);
  }
  throw new Woke(withReminder(notice, runsWith, owner));
}

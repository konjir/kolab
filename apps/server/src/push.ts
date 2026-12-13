import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect, LimitError, maskTokens, type PushMessage, type PushSend, type PushTicket } from '@konjir/engine';
import { log } from '@konjir/log';
import { AGENT_NOTIFY_LEVELS, MAX_CHANNELS, MAX_PUSH_DEVICES, NOTIFICATION_LEVELS, PUSH_BATCH, PUSH_PLATFORMS, PUSH_PREVIEW_CHARS } from '@konjir/types';
import { AgentStates } from './agent-states.js';
import { args } from './args.js';
import { ListenStreams } from './listen-streams.js';
import { asAgent } from './results.js';
import { KONNECT, PUSH_OPTIONS, type PushOptions, type WebPushOptions } from './tokens.js';
import { makeVapidKeys, pushSenders, vapidPrivateKey, webPushSender, type VapidKeys } from './web-push.js';

/** Expo's push API (https://docs.expo.dev/push-notifications/sending-notifications/). */
export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

/**
 * How long one request to Expo's push service may take before it counts as unreachable, and is
 * retried with the push lane's own backoff: short, since a push is worth little late and the lane
 * waits on it.
 */
const EXPO_TIMEOUT_MS = 5_000;

/**
 * Push's settings from the environment, for `konnect-server` (S4): KONJIR_EXPO_ACCESS_TOKEN, Expo's
 * access token, which production's start.sh reads from SSM; without it, or with `unset` (the
 * placeholder Terraform makes the parameter with), push is off. KONJIR_PUSH_PREVIEW=off (or false,
 * 0, no) sends no words of a message, only who sent it and where; on by default.
 */
export function pushOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): PushOptions {
  const token = env.KONJIR_EXPO_ACCESS_TOKEN?.trim() ?? '';
  const preview = !/^(off|false|0|no)$/i.test(env.KONJIR_PUSH_PREVIEW?.trim() ?? '');
  return { accessToken: token && token !== 'unset' ? token : null, preview, web: webPushOptionsFromEnv(env) };
}

/**
 * Web push's settings from the environment (PROTOTYPE): on unless KONJIR_WEB_PUSH=off (or false, 0,
 * no); KONJIR_VAPID_PUBLIC_KEY and KONJIR_VAPID_PRIVATE_KEY together, or neither, when the pair is
 * kept in the database; KONJIR_VAPID_SUBJECT; KONJIR_WEB_PUSH_LOCAL_ENDPOINTS=on for a mock push
 * service on this machine.
 */
export function webPushOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): WebPushOptions | undefined {
  if (/^(off|false|0|no)$/i.test(env.KONJIR_WEB_PUSH?.trim() ?? '')) return undefined;
  const pub = env.KONJIR_VAPID_PUBLIC_KEY?.trim() ?? '';
  const priv = env.KONJIR_VAPID_PRIVATE_KEY?.trim() ?? '';
  if (!!pub !== !!priv) throw new Error('KONJIR_VAPID_PUBLIC_KEY and KONJIR_VAPID_PRIVATE_KEY go together: set both, or neither to keep a pair konnect makes in its database');
  const subject = env.KONJIR_VAPID_SUBJECT?.trim();
  if (subject && !/^(mailto:|https:\/\/)/.test(subject)) throw new Error('KONJIR_VAPID_SUBJECT is a mailto: or https: URL');
  return {
    vapid: pub ? { publicKey: pub, privateKey: priv } : null,
    ...(subject ? { subject } : {}),
    localEndpoints: env.KONJIR_WEB_PUSH_LOCAL_ENDPOINTS?.trim().toLowerCase() === 'on',
  };
}

/**
 * A PushSend through Expo's push API: one POST of at most PUSH_BATCH messages, with the access
 * token. Each message's ticket comes back in order: `ok`, or an error, `unregistered` for
 * DeviceNotRegistered. It throws, so the outbox retries the job with backoff, when the service
 * can't be reached, times out, answers 429 or 5xx, or answers what isn't a ticket for each
 * message. Any other refusal (a 4xx: a bad token, a bad request) is the same next time: each
 * message gets an error ticket, which is logged at warn (a refusal of what konnect sent, not a fault
 * of konnect's), and nothing is retried.
 */
export function expoSender(opts: { accessToken: string; fetch?: typeof fetch; url?: string }): PushSend {
  const send = opts.fetch ?? fetch;
  const url = opts.url ?? EXPO_PUSH_URL;
  return async (messages: PushMessage[]): Promise<PushTicket[]> => {
    if (messages.length > PUSH_BATCH) throw new Error(`Expo takes at most ${PUSH_BATCH} pushes a request, not ${messages.length}`);
    let res: Response;
    try {
      res = await send(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${opts.accessToken}` },
        // data.kolab beside data.team: the installed phone apps read a push's team by its name before 0070.
        body: JSON.stringify(messages.map((m) => (m.data && typeof m.data === 'object' && 'team' in m.data ? { ...m, data: { ...m.data, kolab: m.data.team } } : m))),
        signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
      });
    } catch (e) {
      throw new Error(`Expo's push service could not be reached (${maskTokens(e)}); the push is tried again`);
    }
    if (res.status === 429 || res.status >= 500) throw new Error(`Expo's push service answered ${res.status}; the push is tried again`);
    const body = await res.json().catch(() => undefined) as { data?: unknown; errors?: { code?: string; message?: string }[] } | undefined;
    if (!res.ok) {
      const why = body?.errors?.map((e) => e.code ?? e.message).filter(Boolean).join(', ') || `HTTP ${res.status}`;
      log.warn(`Expo's push service refused ${messages.length} push(es): ${why}`, { event: 'push_refused', status: res.status });
      return messages.map(() => ({ ok: false, unregistered: false, error: why }));
    }
    const data = body?.data;
    if (!Array.isArray(data) || data.length !== messages.length) throw new Error('Expo\'s push service answered without a ticket for each push; the push is tried again');
    return data.map((t: { status?: string; message?: string; details?: { error?: string } }): PushTicket => (t?.status === 'ok'
      ? { ok: true }
      : { ok: false, unregistered: t?.details?.error === 'DeviceNotRegistered', error: t?.details?.error ?? t?.message ?? 'refused' }));
  };
}

/**
 * Push notifications to konnect's phone app (S4). With an Expo access token, it gives the engine
 * an Expo sender, which turns push on: each send then queues its push job in its own transaction,
 * and the outbox worker's push lane decides and sends it (Konnect.pushJob). It tells the engine which
 * sessions hold a listen stream on this process (`push.listening`): a person with one open in the
 * message's team is skipped. konnect runs one server process today, so that is every stream; with
 * more than one, a stream on another process isn't seen by a job this one runs. The sender stays
 * set as the server shuts down, so a job running then finishes, and a job left is sent by the next
 * process. Without a token, push is off: it says so once, at boot, to the logger it is given
 * (`konnect-server`'s), and queues nothing.
 */
@Injectable()
export class PushNotifications implements OnModuleInit, OnModuleDestroy {
  private sender?: PushSend;
  private listening?: () => string[];
  private running?: (team: string, agent: string) => boolean;

  constructor(
    @Inject(KONNECT) private readonly konnect: Konnect,
    @Inject(ListenStreams) private readonly streams: ListenStreams,
    @Inject(PUSH_OPTIONS) private readonly options: PushOptions,
    @Inject(AgentStates) private readonly states: AgentStates,
  ) {}

  /** The VAPID key pair web pushes are signed with, once web push is on (konjir_get_web_push_key gives its public half). */
  vapid?: VapidKeys;

  async onModuleInit() {
    let web = this.options.web;
    if (web) {
      if (web.vapid) vapidPrivateKey(web.vapid);
      try {
        const { dropped, ...keys } = await this.konnect.webPushVapid(web.vapid, makeVapidKeys);
        if (dropped) this.options.log?.info(`web push's VAPID key changed: ${dropped} subscription(s) made to the old one are dropped, and konnect subscribes again`, { event: 'web_push_rekeyed', dropped });
        this.vapid = keys;
        this.konnect.push.localEndpoints = web.localEndpoints ?? false;
      } catch (e) {
        // A database konnect can't write its key pair to (a read-only copy, as recovery's smoke check starts one on): web push stays off, and the rest starts.
        this.options.log?.warn(`web push is off: its VAPID key pair couldn't be kept in the database: ${e instanceof Error ? e.message : String(e)}`, { event: 'web_push_off' });
        web = undefined;
      }
    }
    if (!this.options.accessToken && !web) {
      this.options.log?.info('push notifications are off: no Expo access token is configured (KONJIR_EXPO_ACCESS_TOKEN), and web push is off (KONJIR_WEB_PUSH)', { event: 'push_off' });
      return;
    }
    if (!this.options.accessToken) this.options.log?.info('push to konnect\'s phone app is off: no Expo access token is configured (KONJIR_EXPO_ACCESS_TOKEN); web push is on', { event: 'push_off' });
    const expo = this.options.accessToken ? expoSender({ accessToken: this.options.accessToken, fetch: this.options.fetch, url: this.options.url }) : null;
    const webSend = web && this.vapid ? webPushSender({ vapid: this.vapid, subject: web.subject ?? 'https://localhost', fetch: web.fetch }) : null;
    this.sender = webSend ? pushSenders(expo, webSend) : expo!;
    this.konnect.push.send = this.sender;
    this.konnect.push.preview = this.options.preview;
    this.listening = () => this.streams.listeningSessions();
    this.konnect.push.listening = this.listening;
    // Something runs as an agent while it has said so lately (konjir_say_state), as konjir_list_members' state reads it.
    this.running = (team, agent) => this.states.stateOf(team, agent) !== null;
    this.konnect.push.agentRunning = this.running;
  }

  /**
   * The sender stays: nulling it would have a job still running, or taken as the worker stops, read
   * push as off and drop it. Only this process's listen streams go, as they close.
   */
  onModuleDestroy() {
    if (this.listening && this.konnect.push.listening === this.listening) this.konnect.push.listening = null;
    if (this.running && this.konnect.push.agentRunning === this.running) this.konnect.push.agentRunning = null;
  }
}

const registerPushDevice = args({
  token: z.string().describe('The app\'s Expo push token, ExponentPushToken[…], as expo-notifications\' getExpoPushTokenAsync gives it'),
  platform: z.enum(PUSH_PLATFORMS).describe('The device\'s platform'),
});
const unregisterPushDevice = args({ token: z.string().describe('The Expo push token the app registered') });
const setNotificationPrefs = args({
  level: z.enum(NOTIFICATION_LEVELS).describe('all: every direct message, and every message in a channel you follow or that mentions you. mentions_and_dms: direct messages and mentions only (the default). none: nothing'),
  muted_channels: z.array(z.string()).optional().describe(`The channels to mute, by name, at most ${MAX_CHANNELS}: nothing is pushed from them, mentions included. They replace those muted before; left out, those stay`),
  hide_preview: z.boolean().optional().describe('true: your pushes say who sent a message and where, never its words. Left out, it stays as it was (false at first)'),
  agents: z.record(z.string(), z.enum(AGENT_NOTIFY_LEVELS)).optional().describe('For your own agents in this team, by label (or <you>/<label>): never, nothing about it; stuck (the default), a push when it is stuck, saying it is blocked or failed, capped at the reply cap or not running while a message waits for it, at most once an hour; all, besides, each direct message to it and each mention of it from someone else. The agents it leaves out keep their choice'),
});
const noArgs = args({});
const registerWebPush = args({
  endpoint: z.string().describe('The subscription\'s endpoint, at the browser\'s push service'),
  keys: z.object({
    p256dh: z.string().describe('The subscription\'s P-256 public key, base64url'),
    auth: z.string().describe('The subscription\'s auth secret, base64url'),
  }).describe('The subscription\'s keys, as PushSubscription.toJSON() gives them'),
});
const unregisterWebPush = args({ endpoint: z.string().describe('The endpoint of the subscription konnect registered') });

/**
 * The tools konnect's app registers for push with, and sets what it is told of (S4). Each is for a
 * person's own session, never an agent's, and reaches only the caller's own devices and prefs, in
 * the session's team. None spends a budget.
 */
@Injectable()
export class PushTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect, @Inject(PushNotifications) private readonly notifications: PushNotifications) {}

  @McpTool({
    name: 'konjir_get_web_push_key',
    description: 'For konnect in a browser (PROTOTYPE): this server\'s VAPID public key, which a browser subscribes to push with (PushManager.subscribe\'s applicationServerKey). Returns { public_key }, base64url, the P-256 key\'s 65 bytes uncompressed; refused when web push is off here. A subscription made to another key gets nothing: subscribe again with this one.',
    schema: noArgs,
    annotations: { readOnlyHint: true },
  })
  getWebPushKey(_: z.infer<typeof noArgs>, context?: McpToolContext) {
    return asAgent(context, async () => {
      if (!this.notifications.vapid) throw new LimitError('web push is off on this server (KONJIR_WEB_PUSH)');
      return { public_key: this.notifications.vapid.publicKey };
    });
  }

  @McpTool({
    name: 'konjir_register_web_push',
    description: `For a person's own session in konnect only, never an agent's nor any other app's (PROTOTYPE): register this browser's web push subscription, as PushSubscription.toJSON() gives it ({ endpoint, keys: { p256dh, auth } }), made with konjir_get_web_push_key's key. Like konjir_register_push_device for the phone app: the subscription is yours, pushed messages from every team you are a member of under your prefs there; one for each sign-in; at most ${MAX_PUSH_DEVICES}. A push is encrypted to the subscription's keys and carries { title, body?, badge, data }, data as a phone's push has it. A push service that says the subscription is gone (404, 410) has it forgotten. Returns { subscription: { endpoint, created_at, last_seen_at } }.`,
    schema: registerWebPush,
    annotations: { idempotentHint: true },
  })
  registerWebPush({ endpoint, keys }: z.infer<typeof registerWebPush>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.registerWebPush(s, { endpoint, keys }));
  }

  @McpTool({
    name: 'konjir_unregister_web_push',
    description: 'For a person\'s own session in konnect only (PROTOTYPE): stop web pushes to one of your browsers, by its subscription\'s endpoint, as konnect does when push is turned off or it signs out. Returns { unregistered }: false when you had no such subscription.',
    schema: unregisterWebPush,
    annotations: { idempotentHint: true },
  })
  unregisterWebPush({ endpoint }: z.infer<typeof unregisterWebPush>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.unregisterWebPush(s, endpoint));
  }

  @McpTool({
    name: 'konjir_register_push_device',
    description: `For a person's own session in konnect's app only, never an agent's nor any other app's: register your phone's konnect app for push notifications, by its Expo push token and platform, from whichever of your teams this session is in. The device is yours, not this team's: it is pushed messages from every team you are a member of, each under your prefs there (konjir_set_notification_prefs). Idempotent: registering again renews it. A token someone else registered (the same phone, signed in as them) moves to you. One device for each sign-in: registering a token forgets any other registered from the same sign-in. A device gets nothing once its sign-in is revoked, lapses or has no open session, so register again after signing in. You keep at most ${MAX_PUSH_DEVICES} devices: one more forgets the one least recently seen. A push says who sent a message and, for a channel, which; its first ${PUSH_PREVIEW_CHARS} characters, unless this server sends no previews or you hide them; what to open, data.team naming its team; and, as the badge, your unread across all your teams. Returns { device: { token, platform, created_at, last_seen_at } }.`,
    schema: registerPushDevice,
    annotations: { idempotentHint: true },
  })
  registerPushDevice({ token, platform }: z.infer<typeof registerPushDevice>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.registerPushDevice(s, token, platform));
  }

  @McpTool({
    name: 'konjir_unregister_push_device',
    description: 'For a person\'s own session in konnect\'s app only, never an agent\'s nor any other app\'s: stop push notifications to one of your devices, from every team, by its Expo push token, as the app does when it signs out. Returns { unregistered }: false when you had no such device.',
    schema: unregisterPushDevice,
    annotations: { idempotentHint: true },
  })
  unregisterPushDevice({ token }: z.infer<typeof unregisterPushDevice>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.unregisterPushDevice(s, token));
  }

  @McpTool({
    name: 'konjir_set_notification_prefs',
    description: 'For a person\'s own session in konnect\'s app only, never an agent\'s nor any other app\'s: choose what this team, the one this session is in, pushes to your devices; each of your teams has its own. level is all, mentions_and_dms (the default) or none; muted_channels, when given, replaces the channels you mute, by name, which push nothing, mentions included; hide_preview, when given, true keeps every word of a message out of your pushes, which then say only who sent it and where. agents, when given, sets what you are pushed of each of your own agents here it names (never, stuck or all), the rest keeping theirs; a push about an agent has data { team, kind: agent, agent, reason: message, mention, capped or not_running, message_id, with or channel }. Nothing from this team is pushed while a listen stream of yours is open in it. Returns { team, level, muted_channels, hide_preview, agents }.',
    schema: setNotificationPrefs,
    annotations: { idempotentHint: true },
  })
  setNotificationPrefs({ level, muted_channels, hide_preview, agents }: z.infer<typeof setNotificationPrefs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.setNotificationPrefs(s, { level, muted_channels, hide_preview, agents }));
  }

  @McpTool({
    name: 'konjir_get_notification_prefs',
    description: 'For a person\'s own session in konnect\'s app only, never an agent\'s nor any other app\'s: what your team pushes to your devices, as konjir_set_notification_prefs set it: { team, level, muted_channels, hide_preview, agents }, mentions_and_dms, none muted, previews shown and each of your agents here stuck until you choose.',
    schema: noArgs,
    annotations: { readOnlyHint: true },
  })
  getNotificationPrefs(_: z.infer<typeof noArgs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.notificationPrefs(s));
  }
}

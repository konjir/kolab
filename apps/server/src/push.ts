import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect, LimitError, type PushSend } from '@konjir/engine';
import { AGENT_NOTIFY_LEVELS, MAX_CHANNELS, MAX_PUSH_DEVICES, NOTIFICATION_LEVELS } from '@konjir/types';
import { AgentStates } from './agent-states.js';
import { args } from './args.js';
import { ListenStreams } from './listen-streams.js';
import { asAgent } from './results.js';
import { KONNECT, PUSH_OPTIONS, type PushOptions, type WebPushOptions } from './tokens.js';
import { makeVapidKeys, vapidPrivateKey, webPushSender, type VapidKeys } from './web-push.js';
import { PersonOnly } from './person-only.js';

/**
 * Push's settings from the environment, for `konnect-server` (S4): web push's (webPushOptionsFromEnv),
 * without which push is off; and KONJIR_PUSH_PREVIEW=off (or false, 0, no), which sends no words of a
 * message, only who sent it and where; on by default.
 */
export function pushOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): PushOptions {
  const preview = !/^(off|false|0|no)$/i.test(env.KONJIR_PUSH_PREVIEW?.trim() ?? '');
  return { preview, web: webPushOptionsFromEnv(env) };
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
 * Push notifications to konnect in a browser (S4; web push, 0067). With web push on, it gives the
 * engine a sender, which turns push on: each send then queues its push job in its own transaction,
 * and the outbox worker's push lane decides and sends it (Konnect.pushJob). It tells the engine which
 * sessions hold a listen stream on this process (`push.listening`), by which an agent is known to
 * be running. konnect runs one server process today, so that is every stream; with more than one, a
 * stream on another process isn't seen by a job this one runs. The sender stays set as the server
 * shuts down, so a job running then finishes, and a job left is sent by the next process. With web
 * push off, push is off: it says so once, at boot, to the logger it is given (`konnect-server`'s),
 * and queues nothing.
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
    if (!web || !this.vapid) {
      this.options.log?.info(this.options.web ? 'push notifications are off: web push could not start' : 'push notifications are off: web push is off (KONJIR_WEB_PUSH)', { event: 'push_off' });
      return;
    }
    this.sender = webPushSender({ vapid: this.vapid, subject: web.subject ?? 'https://localhost', fetch: web.fetch });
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

const setNotificationPrefs = args({
  level: z.enum(NOTIFICATION_LEVELS).optional().describe('all: every direct message, and every message in a channel you follow or that mentions you. mentions_and_dms: direct messages and mentions only (the default). none: nothing. Left out, it stays as it was'),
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
 * The tools konnect in a browser subscribes to push with, and sets what it is told of (S4). Each is
 * for a person's own session, never an agent's, and reaches only the caller's own subscriptions and
 * prefs, in the session's team. None spends a budget.
 */
@Injectable()
export class PushTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect, @Inject(PushNotifications) private readonly notifications: PushNotifications) {}

  @McpTool({
    name: 'konjir_get_web_push_key',
    description: `For konnect in a browser (PROTOTYPE): this server's VAPID public key, to subscribe to web push with (PushManager.subscribe's applicationServerKey); refused when web push is off here.`,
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
    description: `For a person's own session in konnect only (PROTOTYPE): register this browser's web push subscription, as PushSubscription.toJSON() gives it, made with konjir_get_web_push_key's key. The subscription is yours: it is pushed messages from every team you are a member of, under your prefs there (konjir_set_notification_prefs). One for each sign-in, at most ${MAX_PUSH_DEVICES}; one its push service says is gone is forgotten.`,
    schema: registerWebPush,
    annotations: { idempotentHint: true },
  })
  @PersonOnly()
  registerWebPush({ endpoint, keys }: z.infer<typeof registerWebPush>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.registerWebPush(s, { endpoint, keys }));
  }

  @McpTool({
    name: 'konjir_unregister_web_push',
    description: 'For a person\'s own session in konnect only (PROTOTYPE): stop web pushes to one of your browsers, by its subscription\'s endpoint, as konnect does when push is turned off or it signs out. Returns { unregistered }: false when you had no such subscription.',
    schema: unregisterWebPush,
    annotations: { idempotentHint: true },
  })
  @PersonOnly()
  unregisterWebPush({ endpoint }: z.infer<typeof unregisterWebPush>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.unregisterWebPush(s, endpoint));
  }

  @McpTool({
    name: 'konjir_set_notification_prefs',
    description: `For a person's own session in konnect only: choose what this team pushes to your browsers (each team has its own). level is all, mentions_and_dms (the default) or none; muted_channels replaces the channels that push nothing; hide_preview keeps a message's words out of your pushes; agents sets what you are pushed of each of your own agents here (never, stuck or all). What you leave out stays as it is. A push of a conversation you have open and in front isn't shown.`,
    schema: setNotificationPrefs,
    annotations: { idempotentHint: true },
  })
  @PersonOnly()
  setNotificationPrefs({ level, muted_channels, hide_preview, agents }: z.infer<typeof setNotificationPrefs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.setNotificationPrefs(s, { level, muted_channels, hide_preview, agents }));
  }

  @McpTool({
    name: 'konjir_get_notification_prefs',
    description: 'For a person\'s own session in konnect only, never an agent\'s nor any other app\'s: what your team pushes to your browsers, as konjir_set_notification_prefs set it: { team, level, muted_channels, hide_preview, agents }, mentions_and_dms, none muted, previews shown and each of your agents here stuck until you choose.',
    schema: noArgs,
    annotations: { readOnlyHint: true },
  })
  @PersonOnly()
  getNotificationPrefs(_: z.infer<typeof noArgs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.notificationPrefs(s));
  }
}

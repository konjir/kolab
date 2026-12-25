/**
 * Web push in konnect (PROTOTYPE, docs/plans/konnect-pwa-self-hosting.md part 4): what a push
 * carries, where tapping it opens, and what the browser can do. Plain TypeScript, shared by the
 * pages and the service worker (src/service-worker).
 */
import type { PushData } from '@konjir/types';
import { conversationHref, memberHref, teamHome } from './routes.ts';

/** A push's payload, as konnect's server encrypts it to the subscription (apps/server/src/web-push.ts). */
export interface WebPushPayload { title: string; body?: string; badge: number; data: PushData }

/** Where tapping a push opens: the conversation at its message, or the agent it is about. */
export function pushHref(data: PushData): string {
  if (data.kind === 'dm') return conversationHref(data.team, 'dm', data.with, { message: data.message_id });
  if (data.kind === 'channel') return conversationHref(data.team, 'channel', data.channel, { message: data.message_id });
  if (data.kind === 'agent' && data.message_id) {
    if (data.channel) return conversationHref(data.team, 'channel', data.channel, { message: data.message_id });
    if (data.with) return conversationHref(data.team, 'dm', data.with, { message: data.message_id, as: data.agent });
  }
  if (data.kind === 'agent') return memberHref(data.team, data.agent, 'agent');
  return teamHome((data as { team: string }).team);
}

/**
 * Whether a push's address (pushHref) is a conversation's, which a window can be on: the person's
 * own, `/<team>/c/<kind>/<name>`, or one of their agents', `/<team>/agent/<agent>/with/<member>`,
 * where its owner reads it.
 */
export const isConversation = (href: string) => /^\/[^/]+\/(c\/[^/]+\/[^/?]+|agent\/[^/]+\/with\/[^/?]+)(\?|$)/.test(href);

/** The payload of a push, or undefined for one that isn't konnect's. */
export function parsePush(text: string | undefined): WebPushPayload | undefined {
  try {
    const p = JSON.parse(text ?? '') as WebPushPayload;
    return typeof p?.title === 'string' && typeof p.data?.team === 'string' ? p : undefined;
  } catch {
    return undefined;
  }
}

/** A base64url string as bytes (a VAPID public key, for PushManager.subscribe's applicationServerKey). */
export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

/** What this browser can do about push, for the Notifications screen. */
export type PushSupport =
  | { kind: 'ready' }
  /** An iPhone or iPad in Safari, not yet on the Home Screen: web push there needs konnect installed (iOS 16.4 or later). */
  | { kind: 'install-first' }
  | { kind: 'unsupported'; why: string };

export function pushSupport(env: { userAgent: string; maxTouchPoints: number; standalone: boolean; hasPush: boolean; hasWorker: boolean; secure: boolean }): PushSupport {
  const ios = /iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.maxTouchPoints > 1);
  if (ios && !env.standalone) return { kind: 'install-first' };
  if (!env.secure) return { kind: 'unsupported', why: 'Push needs konnect over HTTPS.' };
  if (!env.hasWorker || !env.hasPush) return { kind: 'unsupported', why: 'This browser has no web push.' };
  return { kind: 'ready' };
}

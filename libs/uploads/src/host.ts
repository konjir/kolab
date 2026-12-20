/**
 * What the uploads module needs from the rest of konnect, and nothing more: who a session is, what
 * it may read and send to, how a message is sent, and the installation's settings. The server adapts
 * the engine to it (apps/server/src/uploads/host.ts); a test, or a fork's own konnect, can give its
 * own. The module never imports the engine, nor any other module of konnect's.
 */
import type { Db } from '@konjir/db';

/** Who a session is, in its team. */
export interface Who {
  team: string; actor: string; kind: string; owner: string | null;
  /** The session's person owns the team. */
  owns_team: boolean;
  /** A Konjir admin of the installation. */
  admin: boolean;
}

/** A conversation of a team: a channel by its id, or the direct conversation between two members, in order. */
export type ConversationRef = { channel_id: string; channel?: string } | { dm: [string, string] };

/** What a session may do in a conversation, and how it names it (`#general`, `@bob`) and sends to it. */
/** What a session may do in a conversation; `gone` for a deleted channel, whose things are as good as deleted. */
export interface Access { read: boolean; send: boolean; label: string; to: string | null; gone?: boolean }

export interface UploadHost {
  whoIs(token: string): Promise<Who>;
  /** The conversation `to` names from the session's side ('#name', or a member), refused as sending is. */
  conversationTo(token: string, to: string): Promise<ConversationRef>;
  /** What the session may do in a conversation of `team`. */
  conversationAccess(token: string, c: ConversationRef, team: string): Promise<Access>;
  /**
   * Sends a message as the session, to '#channel' or a member, as konnect's tools do. `attach` runs
   * in the transaction that inserts the message, once its id is known, so the uploads it attaches
   * and the message commit together, or neither does (when it throws, which refuses the send). A
   * send repeated by its nonce, which inserts nothing, doesn't run it.
   */
  send(token: string, to: string, body: string, opts: { replyTo?: string; mentions?: string[]; nonce?: string; attach?: (tx: { query: Db['query'] }, messageId: string) => Promise<void> }): Promise<{ id: string }>;
  /** An actor's owner (an agent's person), or null. */
  ownerOf(actor: string): Promise<string | null>;
  /** Writes a line of the installation's audit log. */
  audit(e: { actor: string; action: 'upload.sent' | 'upload.deleted'; team: string; subject: string; detail?: Record<string, unknown> }): Promise<void>;
  /** Where an upload opens in konnect's app, as a message links to it: `<origin>/<team>/uploads/<id>/<name>`. */
  appLink(team: string, id: string, fileName: string): string;
}

/** One setting a module defines (the engine's Settings takes these). */
export interface SettingDefinition<T = unknown> {
  key: string; about: string; default: T; check(value: unknown): T;
}

/** The installation's settings, as the module reads them: the engine's Settings, or a test's. */
export interface SettingsRegistry {
  define<T>(d: SettingDefinition<T>): SettingDefinition<T>;
  get<T>(d: SettingDefinition<T>): Promise<T>;
}

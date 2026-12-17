/**
 * What the pins module needs from the rest of konnect, and nothing more: who a session is, what it
 * may read and send to, the messages it pins, the audit log, and a way to tell a conversation's
 * people that its pins changed. The server adapts the engine to it (apps/server/src/pins/host.ts);
 * a test, or a fork's own konnect, can give its own. The module never imports the engine, nor any
 * other module of konnect's.
 */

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
export interface Access { read: boolean; send: boolean; label: string; to: string | null }

/**
 * A message as konnect reads it, a channel's or a direct one: who sent it, its words, and when. A
 * channel's names its channel and the members it mentions; a direct one, who it went to.
 */
export interface PinnedMessage {
  id: string; from: string; message: string; reply_to: string | null; sent_at: string;
  channel?: string; mentions?: string[]; to?: string;
  from_deleted?: true; to_deleted?: true;
}

export type PinAuditAction = 'pin.added' | 'pin.changed' | 'pin.removed';

export interface PinHost {
  whoIs(token: string): Promise<Who>;
  /** The conversation `to` names from the session's side ('#name', or a member), refused as sending is. */
  conversationTo(token: string, to: string): Promise<ConversationRef>;
  /** What the session may do in a conversation of `team`. */
  conversationAccess(token: string, c: ConversationRef, team: string): Promise<Access>;
  /**
   * The messages of the session's team among `ids`, each with its conversation; one the team has
   * no message of is left out. Who may read them is asked of conversationAccess.
   */
  messagesIn(token: string, ids: string[]): Promise<Map<string, { conversation: ConversationRef; message: PinnedMessage }>>;
  /** Writes a line of the installation's audit log; `actor` 'system' for konnect's own (the sweep). */
  audit(e: { actor: string; action: PinAuditAction; team: string; subject: string; detail?: Record<string, unknown> }): Promise<void>;
  /** Tells the people who read the conversation, as the session sees it, that its pins changed: their app re-reads them. */
  signal(token: string, c: ConversationRef): Promise<void>;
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

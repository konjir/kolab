/**
 * What the artifacts module needs from the rest of konnect, and nothing more: who a session is, what
 * it may read and send to, how a message is sent, and the installation's settings. The server adapts
 * the engine to it (apps/server/src/artifacts/host.ts); a test, or a fork's own konnect, can give
 * its own. The module never imports the engine.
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

export interface ArtifactHost {
  whoIs(token: string): Promise<Who>;
  /** The conversation `to` names from the session's side ('#name', or a member), refused as sending is. */
  conversationTo(token: string, to: string): Promise<ConversationRef>;
  /**
   * What the session may do in a conversation of `team`, and how it names it (`#general`, `@bob`)
   * and sends to it; `gone` for a deleted channel, whose things are as good as deleted.
   */
  conversationAccess(token: string, c: ConversationRef, team: string): Promise<{ read: boolean; send: boolean; label: string; to: string | null; gone?: boolean }>;
  /** Sends a message as the session, to '#channel' or a member, as konnect's tools do. */
  send(token: string, to: string, body: string, opts: { replyTo?: string }): Promise<{ id: string }>;
  /** An actor's owner (an agent's person), or null. */
  ownerOf(actor: string): Promise<string | null>;
  /** Whether a team is there and not archived. */
  teamLive(team: string): Promise<boolean>;
  /** Writes a line of the installation's audit log. */
  audit(e: { actor: string; action: string; team: string; subject: string; detail?: Record<string, unknown> }): Promise<void>;
  /** Where an artifact opens in konnect's app, as a message links to it. */
  appLink(team: string, id: string, version?: number): string;
  /** Where a public link opens. */
  publicLink(token: string): string;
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

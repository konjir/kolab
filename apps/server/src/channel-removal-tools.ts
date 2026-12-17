import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect } from '@konjir/engine';
import { CHANNEL_RESTORE_DAYS } from '@konjir/types';
import { args } from './args.js';
import { asAgent } from './results.js';
import { KONNECT } from './tokens.js';

const channel = z.string().describe('The channel, by name, with or without its #');
const deleteChannel = args({
  channel,
  confirm: z.string().optional().describe("The channel's name again, to delete it. Left out, nothing changes: you are told what deleting it would take"),
});
const named = args({ channel });
const clearConversation = args({
  with: z.string().describe('The agent your conversation is with: by name, or as <owner>/<label>'),
  agent_too: z.boolean().optional().describe('For your own agent only: clear its view of the conversation too, so it starts fresh'),
});

/**
 * Deleting a channel, and clearing a conversation with an agent (migration 0076;
 * docs/plans/konnect-channel-and-chat-removal.md): a person's tools, from their own session. Each
 * refuses an agent's session: deleting or hiding history isn't something an agent does because a
 * message told it to. konnect's agent tools (konnect mcp) have none of them.
 */
@Injectable()
export class ChannelRemovalTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  @McpTool({
    name: 'konjir_delete_channel',
    description: `For a person's own session only, never an agent's: delete a channel of your team, and everything in it, for everyone: its messages, mentions, read positions and follows, and the files and artifacts sent there. A team owner deletes any channel; the one who made it (or the owner of the agent that did) deletes it only while nobody else has written in it, and then it is purged at once. general is never deleted. Otherwise it is gone for everyone at once, but a team owner can restore it, whole, for ${CHANNEL_RESTORE_DAYS} days (konjir_restore_channel), its name kept till then; after that it is purged for good. Without confirm, nothing changes: you are told what it would take (messages, and holds: files and artifacts), whether it is purged at once, and until when it could be restored. With confirm, its name, it is deleted.`,
    schema: deleteChannel,
    annotations: { destructiveHint: true },
  })
  deleteChannel({ channel: name, confirm }: z.infer<typeof deleteChannel>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.deleteChannel(s, name, confirm));
  }

  @McpTool({
    name: 'konjir_restore_channel',
    description: 'For a team owner\'s own session only: restore a deleted channel of your team, whole, as it was, for everyone, before it is purged. konjir_list_deleted_channels lists them.',
    schema: named,
  })
  restoreChannel({ channel: name }: z.infer<typeof named>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.restoreChannel(s, name));
  }

  @McpTool({
    name: 'konjir_list_deleted_channels',
    description: 'For a team owner\'s own session only: the deleted channels of your team not yet purged, the soonest purged first, each with who made and deleted it, when, how many messages it holds, and purge_after, when it goes for good.',
    schema: args({}),
    annotations: { readOnlyHint: true },
  })
  listDeletedChannels(_: Record<string, never>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.deletedChannels(s));
  }

  @McpTool({
    name: 'konjir_purge_channel',
    description: 'For a team owner\'s own session only: purge a deleted channel of your team now, for good, rather than when its week is over (Delete now). Nothing of it can be restored after. Returns how many messages went, and of each module\'s things (holds).',
    schema: named,
    annotations: { destructiveHint: true },
  })
  purgeChannel({ channel: name }: z.infer<typeof named>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.purgeChannel(s, name));
  }

  @McpTool({
    name: 'konjir_check_channel_name',
    description: 'Whether a name is free for a new channel in your team, as konjir_make_channel would take it: taken by a channel there (taken: channel), or by a deleted one until it is purged (taken: deleted, with restorable_until). It reads only.',
    schema: named,
    annotations: { readOnlyHint: true },
  })
  checkChannelName({ channel: name }: z.infer<typeof named>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.checkChannelName(s, name));
  }

  @McpTool({
    name: 'konjir_clear_conversation',
    description: 'For a person\'s own session only, never an agent\'s: clear your direct conversation with an agent, for you: from now on it starts after its newest message, in your lists, unread counts, search and mentions, as if new. Nothing is deleted: the agent, and its owner if it is someone else\'s, keep every message, and konjir_list_messages with=<agent> cleared=true lists what you cleared. Clearing again moves the mark. With agent_too, for your own agent only, its view is cleared too, so its next turn starts without the old conversation. Returns the mark (cleared: { at, before }, the newest message it hides), or null when there was nothing to clear.',
    schema: clearConversation,
  })
  clearConversation({ with: other, agent_too }: z.infer<typeof clearConversation>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.clearConversation(s, other, { agentToo: agent_too }));
  }
}

/**
 * Purges deleted channels whose week is over (Konnect.purgeDeletedChannels), every `ms` (10
 * minutes), as artifacts' and uploads' sweeps run: each purge is its own transaction and checks
 * again, so two servers at once only repeat a little. Gives back what stops it.
 */
export function startChannelSweep(konnect: Konnect, ms = 10 * 60_000, log: (e: unknown) => void = () => undefined): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    konnect.purgeDeletedChannels().catch(log).finally(() => { running = false; });
  };
  const timer = setInterval(tick, ms);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}

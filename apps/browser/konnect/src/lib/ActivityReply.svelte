<!--
  The reply being written from Activity's grid (docs/plans/konnect-activity-grid.md, *Replying*): the
  conversation's composer, docked under the grid rather than in the row, whose DOM is let go as it
  is scrolled away. It says what it answers and where, since the row may be off the screen. What is
  sent is what the conversation itself would send: a reply to an agent's message in a channel mentions
  it, and `@` and `#` complete as they do there. Files are attached in the conversation, a row's Open.

  While it is on its way the composer gives way to a line saying so; one that konnect doesn't take
  comes back with its words, to be sent again. Escape goes back to the card, and closes the reply
  when nothing is written. A phone's toast, at the foot of the screen, is lifted over it
  (`--toast-lift`). The words and what they answer are the store's (activity-reply.svelte.ts).
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { toMsg } from '@konjir/konnect-client';
  import { keys } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import type { Member } from '@konjir/types';
  import type { ActivityReplies, ReplyTo } from './activity-reply.svelte.ts';
  import Composer from './Composer.svelte';
  import { displayName, groupOptions, handleOf, mentionsFor, replyMentions, senderName } from './names.ts';
  import { channelsQuery } from './queries.svelte.ts';
  import { conversationHref } from './routes.ts';
  import { session } from './session.svelte.ts';
  import { toast } from './toast.svelte.ts';

  interface Props {
    team: string;
    reply: ActivityReplies;
    members: readonly Member[] | undefined;
    me: string | undefined;
    /** Sent: konnect's message, and what it answered. */
    onSent: (to: ReplyTo, sent: ReturnType<typeof toMsg>) => void;
    /** Back to the card it answers. */
    onBack: (to: ReplyTo) => void;
  }
  let { team, reply, members, me, onSent, onBack }: Props = $props();

  const qc = useQueryClient();
  const channels = channelsQuery(() => team);
  const channelNames = $derived((channels.data?.channels ?? []).map((c) => c.channel));
  const people = $derived((members ?? []).filter((m) => m.actor !== me).map(handleOf));
  const to = $derived(reply.to);
  const c = $derived(to?.conversation);
  const nameOf = (x: ReplyTo['conversation']) => (x.kind === 'channel' ? `#${x.name}` : displayName(x.with, members));
  const groups = $derived(c?.kind === 'channel' ? groupOptions(members ?? [], me) : []);
  // Whose message, and where: "bo in #deploy", "your message to bo".
  const whose = $derived.by(() => {
    if (!to || !c) return '';
    if (to.m.from === me) return `your message ${c.kind === 'channel' ? 'in' : 'to'} ${nameOf(c)}`;
    return `${senderName(to.m, members)}${c.kind === 'channel' ? ` in ${nameOf(c)}` : ''}`;
  });
  const answers = $derived(to && { from: whose, message: to.m.message, mentions: c?.kind === 'channel' && replyMentions(to.m, members, me ?? '') });

  async function send(words: string) {
    // Where it goes, as it is now: another may be opened, or the team left, before it is sent.
    const t = team;
    const at = to;
    if (!at) return;
    const where = nameOf(at.conversation);
    const done = await reply.send(words, async ({ conversation: x, m }, text, nonce) => {
      const k = await session.api(t);
      return toMsg(x.kind === 'channel'
        ? (await k.sendChannelMessage(x.name, text, { mentions: mentionsFor(text, members ?? [], m, me ?? ''), replyTo: m.id, nonce })).sent
        : (await k.sendMessage(x.with, text, { replyTo: m.id, nonce })).sent);
    });
    if (!done) return;
    if ('problem' in done) {
      if (!reply.isOpen(at) || !dock?.isConnected) { toast.show(`Your reply to ${where} wasn't sent: ${done.problem}`, { testid: 'reply-problem' }); return; }
      // Open still, it says so itself; and takes back the focus that went with the composer, unless the person moved it since.
      await tick();
      if (!document.activeElement || document.activeElement === document.body) focus();
      return;
    }
    const { sent } = done;
    const [kind, name] = at.conversation.kind === 'channel' ? ['channel' as const, at.conversation.name] : ['dm' as const, at.conversation.with];
    // The conversation, held from before, is read again when it is next opened.
    void qc.invalidateQueries({ queryKey: keys.conversation(t, kind, name), refetchType: 'none' });
    if (kind === 'dm') void qc.invalidateQueries({ queryKey: keys.conversations(t) });
    toast.show(`Replied ${kind === 'channel' ? 'in' : 'to'} ${where}`, { testid: 'replied', action: { label: 'Open', run: () => goto(conversationHref(t, kind, name, { message: sent.id })) } });
    onSent(at, sent);
  }

  let dock = $state<HTMLElement>();
  let composer = $state<ReturnType<typeof Composer>>();
  /** To the composer, when the grid's Reply asks: it doesn't take the focus itself, as when Activity is come back to with a reply open. */
  export function focus() { composer?.focus(); }
  const liftToasts = (el: HTMLElement) => {
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => root.setProperty('--toast-lift', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => { ro.disconnect(); root.removeProperty('--toast-lift'); };
  };
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !to) return;
    // An input method's own Escape (Safari's comes with key code 229, as in Composer).
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    const at = to;
    if (!reply.text.trim()) reply.drop();
    onBack(at);
  }
</script>

{#if to && c && answers}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="dock" bind:this={dock} {@attach liftToasts} {onkeydown} data-testid="activity-reply">
    {#if reply.sending}
      <p class="line" role="status">Sending your reply to {nameOf(c)}…</p>
    {:else}
      {#if reply.problem}<p class="line k-problem" role="alert" data-testid="reply-failed">Not sent: {reply.problem}</p>{/if}
      {#key to.m.id}
        <Composer bind:this={composer} bind:text={() => reply.text, (v) => { reply.text = v; }} {people} {groups} channels={channelNames}
          placeholder="Reply {c.kind === 'channel' ? 'in' : 'to'} {nameOf(c)}" to={c.kind === 'channel' ? `#${c.name}` : c.with}
          replyTo={answers} onCancelReply={() => { const at = to; reply.drop(); if (at) onBack(at); }} onSend={(words) => void send(words)} />
      {/key}
    {/if}
  </div>
{/if}

<style>
  .dock { flex: none; }
  .line { margin: 0; padding: 10px 16px; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
  .line:not(.k-problem) { color: var(--ink-muted); }
  .line + :global(.composer) { border-top: 0; padding-top: 0; }
</style>

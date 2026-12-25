<!--
  A conversation (the Expo app's app/[team]/c/[kind]/[name].tsx): a channel (`/<team>/c/channel/<name>`)
  or a DM (`/<team>/c/dm/<member>`), with `?message=<id>` opened at that message, marked. Its title
  opens what it names: a channel's details, or the person or agent of a DM. Newest at the bottom,
  the composer under it. What is sent shows at once, and is reconciled with konnect's answer; one that
  fails stays, with Retry. At the newest end, what is unread here is marked read.

  Uploads (@konjir/browser-uploads): files chosen with the composer's attach button, dropped on the
  conversation or pasted in the composer go up at once and wait in its tray; Send sends one message
  with them (and the words written, if any). One that couldn't be sent keeps them, for Retry.

  Artifacts (@konjir/browser-artifacts): the header's Library lists this conversation's artifacts
  and files; the attach menu's Post as an artifact, New artifact beside it, or a long code block's
  Save as artifact opens PublishDialog, which posts one here (and, on a desk, opens it beside).

  References (@konjir/browser-items): `#` in the composer picks a channel, an artifact or a file,
  this conversation's first; on a phone the attach menu's Link to… opens the same picker as a sheet.

  Pins (@konjir/browser-pins): the pinned strip under the header, while there are pins; the
  message list's marker, Pin and Unpin, and `p` (conversationPins); the panel, in the team layout,
  whose Reply on a pin answers it here, in the composer (answer-here.svelte.ts).
  Removal (docs/plans/konnect-channel-and-chat-removal.md): a DM with an agent has a header menu
  with Clear conversation… (ClearConversation.svelte); one the person cleared starts after the mark,
  saying so, and Show earlier messages loads what was before it, greyed, for this visit. A channel
  deleted while open (or opened after) says so in place of its messages and the composer.
  Sharing: a message's Share gives its address here (`?message=<id>`), and a DM's names the person
  sharing it as well (`&and=<them>`), since a DM's address is its reader's own. Opened by the other
  side, or by the owner of an agent on either side, such a link leads to the conversation as they
  have it (routes.ts's dmAddressFor); to anyone else it says the message isn't theirs to read.
  Agents: a reply to an agent's message in a channel mentions it (names.ts's mentionsFor), so it
  wakes, and the composer's strip says so. Above the composer, what the conversation waits on
  (waiting.ts): the agent of a DM, or the agents a channel's latest messages mention, working,
  waiting on its owner, failed, or not running; asked again every WATCH_MS while that is so, since
  an agent's state changes without a message.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { DELETED_ACCOUNT } from '@konjir/types';
  import { conversationHref, detailsHref, dmAddressFor, memberHref, searchHref, teamHome } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';
  import { desk } from '#lib/desk.svelte.ts';
  import Composer from '#lib/Composer.svelte';
  import ClearConversation from '#lib/ClearConversation.svelte';
  import { shortDay } from '#lib/channel-name.ts';
  import MessageList from '#lib/MessageList.svelte';
  import Screen from '#lib/Screen.svelte';
  import { at as handle, displayName, groupOptions, handleOf, isGone, mentionsFor, replyMentions, senderName } from '#lib/names.ts';
  import { channelsQuery, conversationsQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { answerHere } from '#lib/answer-here.svelte.ts';
  import { whenGoingTo } from '#lib/go-to-message.ts';
  import { replies } from '#lib/replies.svelte.ts';
  import { nonce, type ShownMsg } from '#lib/thread.ts';
  import { agentNotes, noteWords } from '#lib/waiting.ts';
  import { conversationQuery, keys, markedRead, oldestFirst, readNewer, readNewest, shortOfNewest, type ConversationData } from '@konjir/konnect-client/query';
  import { createInfiniteQuery, notifyManager, useQueryClient } from '@tanstack/svelte-query';
  import { Glyph, NewArtifactButton, PublishDialog, artifactsHref, closedHref, panelHref, type Draft } from '@konjir/browser-artifacts';
  import { PinnedStrip, conversationPins, pinsHref } from '@konjir/browser-pins';
  import { Glyph as ItemGlyph } from '@konjir/browser-items';
  import { AttachMenu, UploadDraft, UploadTray, filesDrop, filesPasted, messageBody, uploadKeys, uploadsHost, type Upload } from '@konjir/browser-uploads';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const team = $derived(page.params.team!);
  const here = $derived(conversationHref(team, data.kind, data.name));
  // This conversation opened at a message, with what is open beside it (a panel) kept.
  const messageHref = (id: string) => { const u = new URL(page.url.href); u.searchParams.set('message', id); return u.pathname + u.search; };
  // To a message from a reply to it: this history entry is first made the conversation opened at the
  // reply, so Back returns there. A whole navigation, not a shallow one: Kit takes Back to a shallow
  // entry as the page it was made on, which is the conversation at its newest.
  // One at a time, so a double click makes one entry; and Kit resolves a navigation another took the
  // place of, so the second is made only from the reply's address: a link or Back used meanwhile wins.
  let going = false;
  // Going to the message it is opened at already (go-to-message.ts): the list goes back to it, once
  // there, since what was open beside it may have closed. Any other navigation leaves it where it is.
  let messageList = $state<ReturnType<typeof MessageList>>();
  let backTo: string | undefined;
  $effect(() => whenGoingTo((href) => { backTo = at && href === conversationHref(team, data.kind, data.name, { message: at }) ? at : undefined; }));
  afterNavigate(() => { if (backTo && backTo === at) messageList?.toMessage(backTo); backTo = undefined; });
  const goToMessage = async (id: string, from: string) => {
    if (going) return;
    going = true;
    try {
      const [original, reply] = [messageHref(id), messageHref(from)];
      await goto(reply, { replace: true });
      if (page.url.pathname + page.url.search === reply) await goto(original);
    } finally { going = false; }
  };
  // Someone's cache shows (whoever was last signed in, till konnect says who is), and asks konnect, with the session's cookie.
  const signedIn = $derived(!!session.cache.person);
  const qc = useQueryClient();

  const me = meQuery(() => team);
  const members = membersQuery(() => team);
  const channels = channelsQuery(() => team);
  const conversations = conversationsQuery(() => team);
  const actor = $derived(me.data?.actor ?? session.me?.actor ?? '');

  // A conversation, opened at a message (`?message=`) or at its newest: a query of each.
  const at = $derived(data.message ?? undefined);
  // A DM's address that someone shared names them (`and`): whoever opens it is taken to that
  // conversation as they have it, their own or their agent's, and nothing is read here till where
  // they belong is known (once who they are is, and the team's members for an agent's). Their own
  // with this member already, or no conversation of theirs: it stays here.
  const elsewhere = $derived.by(() => {
    if (data.kind !== 'dm' || !data.and) return null;
    const theirs = dmAddressFor(team, [data.and, data.name], at, actor || undefined, members.data?.members ?? (members.isError ? [] : undefined));
    return theirs === conversationHref(team, 'dm', data.name, { message: at }) ? null : theirs;
  });
  $effect(() => { if (elsewhere) void goto(elsewhere, { replace: true }); });
  // Till then nothing of this conversation's is offered either (its pins, its composer): it may be another the person is taken to.
  const settled = $derived(elsewhere === null);
  // Show earlier messages: a DM the person cleared, with what was before the mark too, for this visit.
  // Held as the conversation it was asked for, so another conversation starts without it, in the same render.
  const convKey = $derived(`${team}/${data.kind}/${data.name}`);
  let earlierFor = $state<string>();
  const earlier = $derived(earlierFor === convKey);
  const setEarlier = (on: boolean) => { earlierFor = on ? convKey : undefined; };
  const convo = createInfiniteQuery(() => ({ ...conversationQuery((t) => session.api(t), team, data.kind, data.name, at, data.kind === 'dm' && earlier), enabled: signedIn && settled }));
  const cleared = $derived(convo.data?.pages.find((p) => p.cleared)?.cleared);
  // A channel deleted since it was opened, or before: konnect refuses it, saying so.
  const channelDeleted = $derived(data.kind === 'channel' && convo.isError && /was deleted/.test(convo.error?.message ?? ''));
  const loaded = $derived(oldestFirst(convo.data));
  // Only the page it was opened at says how (a refetch from a newer page's cursor doesn't), so the message itself is what's looked for.
  const opened = $derived(convo.data?.pages.find((p) => p.opened)?.opened);
  // Read again from its newest (toNewest), it is a view of its own: the list starts afresh, at the bottom.
  let jumps = $state(0);
  const view = $derived(`${team}/${data.kind}/${data.name}@${at ?? `newest${jumps}`}`);

  // To the newest: out of the message it is opened at, if it is; and where what is held of the
  // conversation stops short of its newest (more came at once than a page, while the phone slept,
  // say), the address is its newest's already, so it is read again from there.
  const newestKey = $derived(keys.conversation(team, data.kind, data.name, undefined, data.kind === 'dm' && earlier));
  // One at a time in a conversation; another opened meanwhile has its own.
  let jump = $state.raw<{ key: string; done: Promise<void> }>();
  const jumping = $derived(jump?.key === newestKey.join('/'));
  // The conversation whose last jump couldn't be read: the button says so, and is the way to try again.
  let failed = $state<string>();
  const jumpFailed = $derived(failed === newestKey.join('/'));
  // What it said is over once the conversation is seen another way, or isn't short any more.
  const short = $derived(convo.hasPreviousPage);
  $effect(() => { void view; void short; failed = undefined; });
  const toNewest = (): Promise<void> => {
    const queryKey = newestKey;
    const key = queryKey.join('/');
    if (jump?.key === key) return jump.done;
    const still = () => !at && newestKey.join('/') === key;
    failed = undefined;
    const go = async () => {
      try {
        if (at) await goto(here, { replace: true });
        if (!still() || !shortOfNewest(qc, queryKey)) return;
        await readNewest(qc, (t) => session.api(t), queryKey);
        // Once the list has the new messages: the cache tells its queries in this same queue. Till
        // then this is under way, and the list, still where it was, loads no page beside it.
        await new Promise<void>((done) => { notifyManager.schedule(() => { if (still()) jumps++; done(); }); });
        // What came while it was read; not waited for, so the button is never held by it.
        void readNewer(qc, (t) => session.api(t), queryKey);
      } catch {
        failed = key;
      }
    };
    const mine = { key, done: go().finally(() => { if (jump === mine) jump = undefined; }) };
    jump = mine;
    return mine.done;
  };

  // What this page sent and konnect hasn't yet listed: shown at the bottom, Sending… or Not sent.
  let pending = $state<ShownMsg[]>([]);
  let pendingFor = '';
  $effect(() => { const v = `${team}/${data.kind}/${data.name}`; if (v !== pendingFor) { pendingFor = v; pending = []; replyTo = undefined; files.clear(); trayNote = undefined; } });
  const messages = $derived<ShownMsg[]>([...loaded, ...pending.filter((p) => !loaded.some((l) => l.id === p.id))]);
  // One listed is konnect's from then on: if it goes from the list later (cleared, say), it isn't shown from here.
  $effect(() => {
    const listed = new Set(loaded.map((l) => l.id));
    const was = untrack(() => pending);
    if (was.some((p) => listed.has(p.id))) pending = was.filter((p) => !listed.has(p.id));
  });
  let replyTo = $state<ShownMsg>();
  let atNewest = $state(false);
  // To the composer, the message answered already too; once a touch screen's sheet, which it may come from, is closed.
  const reply = (m: ShownMsg) => { replyTo = m; void tick().then(() => composer?.focus()); };

  const memberList = $derived(members.data?.members);
  const other = $derived(data.kind === 'dm' ? memberList?.find((m) => m.actor === data.name) : undefined);
  const partnerGone = $derived(data.kind === 'dm' && (isGone(data.name) || loaded.some((x) => (x.from === data.name && x.from_deleted) || (x.to === data.name && x.to_deleted))));
  const title = $derived(data.kind === 'channel' ? `#${data.name}` : partnerGone ? DELETED_ACCOUNT : displayName(data.name, memberList));
  const titleHref = $derived(data.kind === 'channel' ? detailsHref(team, data.name) : partnerGone ? undefined : memberHref(team, data.name, other?.kind));
  // A shared link that names another member's conversation with this one, opened by a member who has no part in it:
  // whose it says it is, which konnect can't check (it reads no one else's), so the page says it as the link's word.
  const notTheirs = $derived(data.kind === 'dm' && data.and && actor && data.and !== actor && data.and !== data.name && data.name !== actor && memberList?.some((m) => m.actor === data.and) ? data.and : undefined);
  // A message's own address, to give someone: this conversation at it, with nothing open beside it; a DM's says whose it is.
  const messageLink = (id: string) => page.url.origin + conversationHref(team, data.kind, data.name, { message: id, and: actor || undefined });
  // Who else reads a DM with an agent: its owner, unless that is you.
  const disclosure = $derived(other?.kind === 'agent' && other.owner && other.owner !== actor && (other as { owner_reads?: boolean }).owner_reads !== false
    ? `${displayName(other.owner, memberList)} can read this conversation too: ${title} is their agent.` : undefined);
  const people = $derived((memberList ?? []).filter((m) => m.actor !== actor).map(handleOf));
  // A channel's group mentions, @agents and @humans, offered first; a direct conversation has none.
  const groups = $derived(data.kind === 'channel' ? groupOptions(memberList ?? [], actor) : []);
  const channelNames = $derived((channels.data?.channels ?? []).map((c) => c.channel));
  // What is unread here, as Home counts it.
  const unread = $derived(data.kind === 'channel'
    ? channels.data?.channels.find((c) => c.channel === data.name)?.unread ?? 0
    : conversations.data?.conversations.find((c) => c.with === data.name)?.unread ?? 0);

  // The agents this conversation waits on, and what each is doing; asked again while it waits.
  const WATCH_MS = 15_000;
  const waiting = $derived(partnerGone ? { notes: [], watch: false } : agentNotes({ kind: data.kind, name: data.name, messages, members: memberList, me: actor }));
  const watching = $derived(signedIn && waiting.watch);
  $effect(() => {
    if (!watching) return;
    const t = team;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void qc.invalidateQueries({ queryKey: keys.members(t) }); }, WATCH_MS);
    return () => clearInterval(timer);
  });

  // The files attached to the message being written, each up as soon as it is attached.
  const uploads = uploadsHost();
  const to = $derived(data.kind === 'channel' ? `#${data.name}` : data.name);
  const files = new UploadDraft({ api: () => uploads.api, to: () => to });
  let trayNote = $state<string>();
  const attachFiles = (given: File[]) => { if (canPost) trayNote = files.add(given); };

  // Its pins: the panel opens in the address, in place of an artifact's beside it.
  const openPins = () => void goto(pinsHref(new URL(closedHref(page.url), page.url.href), to), { reset: false });
  const pins = conversationPins(() => to, openPins);
  $effect(() => () => files.clear());
  // What is drawn beside or over this conversation answers its messages here too, in the composer (a pin's Reply), while there is one.
  $effect(() => { if (signedIn && settled && !partnerGone && !channelDeleted) return answerHere.offer(to, reply); });

  async function send(text: string, retryOf?: ShownMsg) {
    // The files ready in the tray go with it: shown at once by their links, as konnect will write them.
    // Those that couldn't go up stay in the tray, with their error.
    const attached: Upload[] = retryOf ? [] : files.take();
    if (attached.length) trayNote = undefined;
    // Where it goes, as it is now: another conversation may be opened before it is sent.
    const [{ kind, name }, where, key] = [data, to, newestKey];
    // What it answers, found before the messages held are others.
    const answers = replyTo && $state.snapshot(replyTo);
    // Its id is its nonce: a Retry sends the same one (and the same files), so konnect keeps the message once.
    const local: ShownMsg = retryOf ?? {
      id: nonce(), from: actor, message: attached.length ? messageBody(text, attached) : text, sent_at: new Date().toISOString(), reply_to: replyTo?.id ?? null, pending: 'sending',
      ...(attached.length ? { uploads: attached.map((u) => u.id), words: text } : {}),
      ...(answers ? { answers } : {}),
    };
    pending = [...pending.filter((x) => x.id !== local.id), { ...local, pending: 'sending' }];
    replyTo = undefined;
    // Sent from a conversation opened at a message, or short of its newest: to the newest, where it shows.
    const there = at || convo.hasPreviousPage ? toNewest() : undefined;
    try {
      const k = await session.api(team);
      const words = local.uploads ? (local.words ?? '') : local.message;
      // A reply to an agent's message mentions it, so the answer starts a turn in it as its words alone wouldn't.
      const mentions = kind === 'channel' ? mentionsFor(words, memberList ?? [], local.answers, actor) : undefined;
      const id = local.uploads ? (await uploads.api.send({ to: where, uploads: local.uploads, message: words || undefined, replyTo: local.reply_to ?? undefined, mentions, nonce: local.id })).message
        : (kind === 'channel' ? await k.sendChannelMessage(name, local.message, { mentions, replyTo: local.reply_to ?? undefined, nonce: local.id })
        : await k.sendMessage(name, local.message, { replyTo: local.reply_to ?? undefined, nonce: local.id })).sent.id;
      // Its files, read while it was being sent, are now the message's (MessageUploads shows them by that).
      if (local.uploads) await qc.invalidateQueries({ queryKey: uploadKeys.all(team) });
      // Sent: konnect's message from here on, shown till the conversation lists it, so it is neither
      // twice on screen nor gone from it where the conversation can't be read just now.
      pending = pending.map((x) => (x.id === local.id ? { ...x, id, pending: undefined } : x));
      await there;
      // What is newer than the conversation holds, its own message among it: one request.
      await readNewer(qc, (t) => session.api(t), key);
      if (kind === 'dm') void qc.invalidateQueries({ queryKey: keys.conversations(key[0]!) });
      // Held another way too (a cleared DM with its earlier messages, or without), it is read again when it is shown so.
      void qc.invalidateQueries({ queryKey: keys.conversation(key[0]!, kind, name), predicate: (q) => q.queryKey.join('/') !== key.join('/'), refetchType: 'none' });
      if (oldestFirst(qc.getQueryData<ConversationData>(key)).some((x) => x.id === id)) pending = pending.filter((x) => x.id !== id);
    } catch {
      pending = pending.map((x) => (x.id === local.id ? { ...x, pending: 'failed' } : x));
    }
  }

  // At the newest end, with something unread here: read up to the newest message, and its unread
  // set to none in the lists held (markedRead), with nothing read again.
  let marking = '';
  $effect(() => {
    const newest = loaded.at(-1)?.id;
    if (!atNewest || !unread || !newest || marking === newest) return;
    marking = newest;
    void (async () => {
      try {
        const k = await session.api(team);
        // Its counts cleared only when the mark moved: one up to a message read already (the count
        // newer than the messages held) leaves them, so the newest, once here, is marked too.
        const moved = data.kind === 'channel' ? (await k.markChannelRead(data.name, newest)).moved : (await k.markMessagesRead(data.name, newest)).marked > 0;
        if (moved) markedRead(qc, team, data.kind, data.name);
      } catch { marking = ''; }
    })();
  });

  // Posting an artifact here.
  let artifactFile = $state<HTMLInputElement>();
  let draft = $state<Draft>();
  const canPost = $derived(signedIn && !partnerGone);
  const SAVED_KINDS: Record<string, Draft['kind']> = { mermaid: 'mermaid', html: 'html', svg: 'svg', markdown: 'markdown', md: 'markdown' };
  const saveCode = (code: string, lang: string) => {
    const kind = SAVED_KINDS[lang.toLowerCase()] ?? 'code';
    draft = { text: code, kind, language: kind === 'code' ? lang : undefined };
  };
  const posted = (id: string) => {
    replyTo = undefined;
    void qc.invalidateQueries({ queryKey: keys.conversation(team, data.kind, data.name) });
    if (desk.current) void goto(panelHref(new URL(here, page.url.href), id), { reset: false });
    else if (at || convo.hasPreviousPage) void toNewest();
  };

  // Link to… is a phone's way to the picker, for anyone who won't think to type #.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const linkMenu = $derived(coarse || !desk.current);

  // An empty DM says who it's with; one with an agent offers a few ways to start, put in the composer.
  let composer = $state<ReturnType<typeof Composer>>();
  const STARTERS = ['What can you help me with?', 'What are you working on?', 'Summarize what I missed in #general'];
  const starters = $derived(other?.kind === 'agent' ? STARTERS.filter((s) => !s.includes('#general') || channelNames.includes('general')) : []);
  const ownerOf = $derived(other?.kind === 'agent' ? other.owner : undefined);
  // A DM with an agent can be cleared, from the header's menu.
  const clearable = $derived(data.kind === 'dm' && other?.kind === 'agent' && !partnerGone && signedIn);
  let clearing = $state(false);
  let menuAt = $state<{ top: number; right: number }>();
  let menu = $state<HTMLElement>();
  const empty = $derived(convo.isError ? `Couldn't read ${title}: ${convo.error?.message}` : data.kind === 'dm' && other?.kind === 'agent' ? `No messages yet. Say something to ${title}.` : 'No messages yet. Say something.');
</script>

<svelte:head><title>{title} · konnect</title></svelte:head>

{#snippet dmStart()}
  <Avatar name={other?.kind === 'agent' ? (ownerOf ?? data.name) : data.name} agent={other?.kind === 'agent'} size={64} />
  <p class="start-name">{title}</p>
  <p class="start-line">{other?.kind === 'agent'
    ? `${ownerOf === actor ? 'Your agent' : ownerOf ? `${displayName(ownerOf, memberList)}'s agent` : 'An agent'}. Ask it something, or give it a task.`
    : `This is the start of your conversation with ${title}.`}</p>
  {#if starters.length && canPost}
    <div class="starters">
      {#each starters as s (s)}<button type="button" class="starter" onclick={() => composer?.fill(s)} data-testid="starter">{s}</button>{/each}
    </div>
  {/if}
{/snippet}

<Screen back={teamHome(team)} hideBack={desk.current} bare testid="conversation">
  {#snippet heading()}
    {#if titleHref}
      <a class="title" href={titleHref} data-testid="conversation-title"><h1>{title}</h1><Icon name="chevron" size={14} /></a>
    {:else}
      <h1 class="title" data-testid="conversation-title">{title}</h1>
    {/if}
  {/snippet}
  {#snippet bar()}
    <a class="tool" href={artifactsHref(team, to)} aria-label="Library of {title}" title="Library of {title}: its artifacts and files" data-testid="conversation-artifacts"><Glyph name="artifacts" size={18} /></a>
    <a class="tool" href={searchHref(team, '', data.kind === 'channel' ? `#${data.name}` : handle(data.name, memberList))} aria-label="Search in {title}" title="Search in {title}"><Icon name="search" size={18} /></a>
    {#if clearable}
      <button type="button" class="tool" popovertarget="conversation-menu" aria-haspopup="menu" aria-label="More" title="More" data-testid="conversation-menu-open"
        onclick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menuAt = { top: r.bottom + 6, right: Math.max(8, innerWidth - r.right) }; }}><Icon name="more" size={18} /></button>
      <div bind:this={menu} id="conversation-menu" popover="auto" class="menu" role="menu" style:top="{menuAt?.top ?? 56}px" style:right="{menuAt?.right ?? 12}px">
        <button type="button" role="menuitem" class="menu-item" data-testid="clear-conversation" onclick={() => { menu?.hidePopover(); clearing = true; }}><Icon name="history" size={18} />Clear conversation…</button>
      </div>
    {/if}
  {/snippet}
  <div class="conversation" {@attach filesDrop(attachFiles)} data-loads={data.loads} data-at={data.message ?? ''}>
    {#if disclosure && settled}<p class="strip" data-testid="disclosure">{disclosure}</p>{/if}
    {#if signedIn && settled}<PinnedStrip {to} onOpen={openPins} />{/if}
    {#if opened === 'missing'}<p class="strip" role="status" data-testid="missing">{notTheirs ? `This link says its message is in ${displayName(notTheirs, memberList)}'s conversation with ${title}, which isn't yours to read: here is your own with ${title}.` : 'The message this link is to isn\'t in this conversation: here is its newest.'}</p>{/if}
    {#if cleared && !channelDeleted}
      <p class="strip cleared" role="status" data-testid="cleared-note">
        {#if earlier}
          Greyed: what you cleared on {shortDay(cleared.at)}. <button type="button" class="link" onclick={() => setEarlier(false)} data-testid="hide-earlier">Hide them</button>
        {:else}
          You cleared this conversation on {shortDay(cleared.at)}. <button type="button" class="link" onclick={() => setEarlier(true)} data-testid="show-earlier">Show earlier messages</button>
        {/if}
      </p>
    {/if}
    {#if !signedIn}
      <div class="state" role="status" data-testid="signed-out">
        <p>You're not signed in.</p>
        <a class="kb fill" href="/sign-in?next={encodeURIComponent(page.url.pathname + page.url.search)}">Sign in</a>
      </div>
    {:else if channelDeleted}
      <div class="state" role="status" data-testid="channel-deleted">
        <p class="start-name">#{data.name} was deleted</p>
        <p class="start-line">Nothing in it can be read or sent to. A team owner can restore it for a week, from Deleted channels in the team menu.</p>
        <a class="kb line small" href={teamHome(team)}>Back to {team}</a>
      </div>
    {:else if convo.isError && !convo.data}
      <p class="state k-problem" role="alert" data-testid="error">Couldn't read this conversation: {convo.error?.message}</p>
    {:else if convo.isPending}
      <p class="state" role="status" data-testid="loading">Reading…</p>
    {:else}
      <MessageList
        bind:this={messageList}
        {team}
        {messages}
        members={memberList}
        {at}
        {view}
        {empty}
        hasOlder={convo.hasNextPage}
        hasNewer={convo.hasPreviousPage}
        loadingOlder={convo.isFetchingNextPage}
        loadingNewer={convo.isFetchingPreviousPage}
        loadOlder={() => { if (!jumping) void convo.fetchNextPage(); }}
        loadNewer={() => { if (!jumping) void convo.fetchPreviousPage(); }}
        jumpToNewest={() => void toNewest()}
        {jumping}
        {jumpFailed}
        onReply={partnerGone ? undefined : reply}
        onReplies={(m) => replies.open({ conversation: data.kind === 'channel' ? { kind: 'channel', name: data.name } : { kind: 'dm', with: data.name }, m, cleared: earlier && cleared && m.id <= cleared.before ? cleared.before : undefined })}
        onRetry={(m) => void send(m.message, m)}
        onSaveCode={canPost ? saveCode : undefined}
        {pins}
        {messageHref}
        {messageLink}
        goToMessage={(id, from) => void goToMessage(id, from)}
        emptyState={data.kind === 'dm' && other && !convo.isError ? dmStart : undefined}
        dimThrough={earlier ? cleared?.before : undefined}
        bind:atNewest
      />
    {/if}
    {#if signedIn && settled && !channelDeleted}
      {#if partnerGone}
        <p class="strip foot" data-testid="deleted-note">This account was deleted, so there's no one to message. What was said here stays.</p>
      {:else}
        {#if waiting.notes.length}
          <p class="waiting" role="status" data-testid="agent-notes">
            {#each waiting.notes as n, i (n.actor)}{#if i}<span class="sep" aria-hidden="true"> · </span>{/if}<span class="note" data-testid="agent-note-{n.actor}" data-what={n.what}>{#if n.what === 'working'}<span class="pulse" aria-hidden="true"></span>{/if}<a href={memberHref(team, n.actor, 'agent')}>{displayName(n.actor, memberList)}</a> {noteWords(n, data.kind)}</span>{/each}
          </p>
        {/if}
        <Composer bind:this={composer} {people} {groups} channels={channelNames} placeholder="Message {title}" {to}
          replyTo={replyTo && { id: replyTo.id, from: senderName(replyTo, memberList), message: replyTo.message, mentions: data.kind === 'channel' && replyMentions(replyTo, memberList, actor) }}
          onCancelReply={() => { replyTo = undefined; }} onSend={(t) => void send(t)}
          files={files.busy ? 'busy' : files.ids.length ? 'ready' : 'none'}
          room={files.room(page.url.origin)}
          onPaste={(e) => { const pasted = filesPasted(e, canPost); if (pasted.length) attachFiles(pasted); }}>
          {#snippet tray()}<UploadTray draft={files} note={trayNote} />{/snippet}
          {#snippet attach()}
            <AttachMenu onFiles={attachFiles}>
              {#snippet more(close)}
                {#if linkMenu}
                  <button type="button" class="ku-item" onclick={() => { close(); composer?.linkTo(); }} data-testid="attach-link"><ItemGlyph name="link" size={18} />Link to…</button>
                {/if}
                <button type="button" class="ku-item" onclick={() => { close(); artifactFile?.click(); }} data-testid="attach-artifact"><Glyph name="create" />Post as an artifact</button>
              {/snippet}
            </AttachMenu>
            <NewArtifactButton onclick={() => { draft = {}; }} />
          {/snippet}
        </Composer>
        <input bind:this={artifactFile} type="file" hidden tabindex="-1" aria-hidden="true" data-testid="attach-artifact-input"
          onchange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) draft = { file }; }} />
        <PublishDialog {draft} {to} toLabel={title} replyTo={replyTo?.id} onClose={() => { draft = undefined; }} onPosted={(a) => posted(a.id)} />
      {/if}
    {/if}
  </div>
</Screen>

{#if clearable}
  <ClearConversation {team} with={data.name} label={handle(data.name, memberList)} own={other?.owner === actor} bind:open={clearing} oncleared={() => setEarlier(false)} />
{/if}

<style>
  .conversation { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  :global(.conversation[data-dropping])::after { content: 'Drop to attach it'; position: absolute; inset: 8px; z-index: 10; display: flex; align-items: center; justify-content: center; border: 2px dashed var(--accent); border-radius: var(--r-lg); background: color-mix(in srgb, var(--surface) 85%, transparent); color: var(--accent); font-weight: 700; font-size: var(--fs-lg); pointer-events: none; }
  .title { flex: 0 1 auto; min-width: 0; min-height: var(--tap); display: inline-flex; align-items: center; gap: 4px; padding: 0 6px; margin: 0 auto 0 -6px; border-radius: var(--r-md); color: var(--ink); text-decoration: none; }
  a.title:hover { background: var(--accent-soft); }
  .title h1, h1.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-lg); font-weight: 700; }
  a.title :global(.kj-icon) { color: var(--ink-muted); }
  .tool { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--tap); height: var(--tap); border-radius: 50%; color: var(--ink-muted); }
  .tool:hover { background: var(--accent-soft); color: var(--ink); }
  button.tool { padding: 0; border: 0; background: none; cursor: pointer; }
  button.tool:hover { background: var(--accent-soft); }
  .strip { margin: 0; padding: 7px 16px; border-bottom: 1px solid var(--line); background: var(--accent-soft); font-size: var(--fs-sm); color: var(--ink); }
  .strip.cleared { color: var(--ink-muted); background: var(--surface-raised); text-align: center; }
  .link { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-weight: 600; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .menu { position: fixed; inset: auto; margin: 0; min-width: 220px; padding: 4px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface); color: var(--ink); box-shadow: 0 12px 36px rgba(0, 0, 0, 0.3); }
  .menu-item { display: flex; align-items: center; gap: 10px; width: 100%; min-height: var(--tap); padding: 6px 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink); font: inherit; font-size: var(--fs-sm); font-weight: 500; text-align: left; cursor: pointer; }
  .menu-item:hover, .menu-item:focus-visible { background: var(--accent-soft); }
  .menu-item :global(.kj-icon) { color: var(--ink-muted); }
  .strip.foot { border-bottom: 0; border-top: 1px solid var(--line); text-align: center; color: var(--ink-muted); background: var(--surface-raised); padding: 14px 16px; }
  .waiting { margin: 0; padding: 4px 16px 0; font-size: var(--fs-xs); color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .waiting a { color: var(--ink); font-weight: 600; text-decoration: none; }
  .waiting a:hover { text-decoration: underline; }
  .waiting [data-what='blocked'], .waiting [data-what='failed'] { color: var(--boundary); }
  .pulse { display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%; background: var(--accent); vertical-align: 1px; }
  @media (prefers-reduced-motion: no-preference) { .pulse { animation: k-pulse 1.2s ease-in-out infinite; } }
  @keyframes k-pulse { 50% { opacity: 0.3; } }
  .state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; margin: 0; padding: 24px; color: var(--ink-muted); text-align: center; }
  .state p { margin: 0; }
  .start-name { margin: 4px 0 0; color: var(--ink); font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; }
  .start-line { max-width: 36ch; margin: 0; font-size: var(--fs-sm); }
  .starters { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; max-width: 520px; margin-top: 8px; }
  .starter { min-height: var(--tap); padding: 0 14px; border: 1px solid var(--line-strong); border-radius: var(--r-full); background: var(--surface-raised); color: var(--ink); font-size: var(--fs-sm); cursor: pointer; }
  .starter:hover { border-color: var(--accent); background: var(--accent-soft); }
</style>

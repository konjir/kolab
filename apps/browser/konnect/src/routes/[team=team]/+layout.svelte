<!--
  A team's screens, in the Expo app's layout: at a desk's width the sidebar (Home's list) beside the
  screen open; narrower, one screen at a time, the tabs along the bottom of a tab's screen. The live
  stream is open while a team's screens are, on the person's answers and their agents' resource,
  and each burst of updates re-reads what it can have changed (liveUpdates).

  Artifacts (@konjir/browser-artifacts) get what they need of the app here (provideArtifacts). On a
  desk, one open in the address (`?artifact=<id>&v=<n>`) is a panel beside whatever is open, and
  its full screen hides the rest; narrower, the address opens its own page instead. Uploads
  (@konjir/browser-uploads) get theirs here too (provideUploads), with Make an artifact, which
  opens the artifact made as a card does. References (@konjir/browser-items, provideItems): what
  a message points at, read with konjir_read_items, and the composer's # picker, over
  konjir_find_items; each module registers its kind on the line after it is provided, so an app
  without one drops that line. Pins (@konjir/browser-pins, providePins): the Pins panel, open in
  the address (`?pins=<conversation>`), beside what is open on a desk (where an artifact's panel
  goes, which takes the place first) and a sheet over it on a phone; and the popover that pins. A
  pin's Reply answers its message in its conversation's composer (#lib/answer-here.svelte.ts): beside
  the panel on a desk; a phone's sheet closes for it; and from anywhere else the conversation opens.

  A message's replies (#lib/Replies.svelte): drawn here, over whichever screen has the message.

  The finder (#lib/finder): drawn here, opened by ⌘K or Ctrl+K anywhere but over another modal (a
  lightbox, Link to…), and each conversation opened is recorded for its Recent.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { desk } from '#lib/desk.svelte.ts';
  import Home from '#lib/Home.svelte';
  import { goingTo } from '#lib/go-to-message.ts';
  import { listenTo } from '#lib/konnect.ts';
  import { channelsQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, teamHome, teamHref } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';
  import Replies from '#lib/Replies.svelte';
  import TabBar from '#lib/TabBar.svelte';
  import Toast from '#lib/Toast.svelte';
  import { McpHttpError } from '@konjir/konnect-client/mcp';
  import { ArtifactPanel, artifactHref, artifactItemView, artifactsApi, changed as artifactsChanged, closedHref, panelHref, panelOf, provideArtifacts } from '@konjir/browser-artifacts';
  import { provideUploads, uploadItemView, uploadsApi } from '@konjir/browser-uploads';
  import { provideItems } from '@konjir/browser-items';
  import { PinEditor, PinsPanel, pinsApi, pinsClosedHref, pinsOf, providePins, withPins, type PinnedMessage } from '@konjir/browser-pins';
  import { answerHere } from '#lib/answer-here.svelte.ts';
  import { askedTwice, call } from '@konjir/konnect-client';
  import { ask } from '#lib/ask.svelte.ts';
  import Markdown from '#lib/Markdown.svelte';
  import { displayName } from '#lib/names.ts';
  import { keys, liveUpdates, onTeamUpdate } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import Finder from '#lib/finder/Finder.svelte';
  import { conversationKeyOf, isShortcut, openFinder, recents } from '#lib/finder/finder.svelte.ts';

  let { data, children } = $props();
  const qc = useQueryClient();
  let live = $state(false);
  // One sign-in covers every team the person is in (Lee, 2026-12-12): who they are here, asked in this team.
  const me = meQuery(() => data.team);
  // A team the person isn't a member of: konnect refuses it (403), and nothing of it shows.
  const refused = $derived(me.error instanceof McpHttpError && me.error.status === 403 ? me.error.message : undefined);
  // konnect's start no longer opens a team that refused the person.
  $effect(() => { if (refused && localStorage.getItem('konnect.team') === data.team) localStorage.removeItem('konnect.team'); });
  $effect(() => {
    const team = data.team;
    // Each read every time, not short-circuited: the query tells only of what was read, so me.data
    // unread while session.me was missing would arrive unheard, and the stream never open.
    const ready = [!!session.me, !refused, !!me.data];
    if (ready.includes(false)) return;
    localStorage.setItem('konnect.team', team);
    // Each burst of updates answered once, by what it can have changed (konnect-client's liveUpdates).
    const updates = liveUpdates(qc, team, (t) => session.api(t));
    const stop = listenTo(team, (uri) => updates.update(uri), (open) => { live = open; });
    return () => { stop(); updates.stop(); live = false; };
  });
  // Nobody signed in (none ever, or the session gone, say after the server forgot it): a team's
  // queries never run, so its screens would say "Reading…" for good. To sign in, then back here.
  // An account deleted from here, or one whose deletion got no answer before konnect said nobody is
  // signed in, has Delete account's screen to read; and a session that ended while in use says so
  // instead (the root layout's notice).
  $effect(() => {
    if (session.me !== null) return;
    if (session.deleted || session.deletionUnsure) return void goto('/delete-account', { replace: true });
    if (session.ended) return;
    void goto(`/sign-in?next=${encodeURIComponent(page.url.pathname + page.url.search)}`, { replace: true });
  });
  // Artifacts: what the module needs of the app, and the desk's panel.
  const members = membersQuery(() => data.team);
  // A 401 asked once more before it is taken for signed out, as konnect's own calls are (askedTwice).
  const artifacts = $derived(artifactsApi(data.team, { fetch: askedTwice() }));
  provideArtifacts({
    get team() { return data.team; },
    get api() { return artifacts; },
    openHref: (id, v) => (desk.current ? panelHref(page.url, id, v) : artifactHref(data.team, id, v)),
    pageHref: (id, v) => artifactHref(data.team, id, v),
    conversationHref: (c) => (c.startsWith('#') ? conversationHref(data.team, 'channel', c.slice(1)) : c ? conversationHref(data.team, 'dm', c) : undefined),
    go: (href, o) => void goto(href, { reset: false, replace: o?.replace }),
    ask,
    nameOf: (actor) => displayName(actor, members.data?.members),
    markdown: Markdown,
  });
  // Uploads: what the module needs of the app.
  const uploads = $derived(uploadsApi(data.team, { fetch: askedTwice() }));
  provideUploads({
    get team() { return data.team; },
    get api() { return uploads; },
    ask,
    nameOf: (actor) => displayName(actor, members.data?.members),
    // `#general`, or `@bo` for the person's DM with Bo (an owner reading their agent's, `@a and @b`, has no page of their own here).
    conversationHref: (c, message) => {
      const at = message ? { message } : {};
      if (c.startsWith('#')) return conversationHref(data.team, 'channel', c.slice(1), at);
      return /^@[^\s]+$/.test(c) ? conversationHref(data.team, 'dm', c.slice(1), at) : undefined;
    },
    // Made, it opens as a card's artifact does: beside what is open on a desk, at its own page on a phone.
    makeArtifact: async (u) => {
      const made = await uploads.makeArtifact(u.id);
      void artifactsChanged(qc, data.team);
      onTeamUpdate(qc, data.team)();
      await goto(desk.current ? panelHref(page.url, made.artifact.id) : artifactHref(data.team, made.artifact.id), { reset: false });
    },
  });
  // References: the core's channels, and each module's kind, registered just below where it is provided.
  const channels = channelsQuery(() => data.team);
  const channelNames = $derived((channels.data?.channels ?? []).map((c) => c.channel));
  provideItems({
    get team() { return data.team; },
    get origin() { return page.url.origin; },
    views: [artifactItemView(), uploadItemView()],
    get channels() { return channelNames; },
    read: async (links) => (await session.api(data.team)).readItems(links),
    find: async (q) => (await session.api(data.team)).findItems(q),
    // The picker's Create #name: made and followed, and the team's channels read again for it.
    makeChannel: async (name) => { await (await session.api(data.team)).makeChannel(name); await qc.invalidateQueries({ queryKey: keys.channels(data.team) }); },
    go: (href) => void goto(href, { reset: false }),
    nameOf: (actor) => displayName(actor, members.data?.members),
  });
  // Pins: what the module needs of the app; its panel, below.
  const pinCalls = $derived(pinsApi(async (tool, args) => call(await session.client(data.team), tool, args)));
  const toHref = (to: string, message?: string) => {
    const at = message ? { message } : {};
    if (to.startsWith('#')) return conversationHref(data.team, 'channel', to.slice(1), at);
    return /^@?[^\s#]+$/.test(to) ? conversationHref(data.team, 'dm', to.replace(/^@/, ''), at) : undefined;
  };
  providePins({
    get team() { return data.team; },
    get api() { return pinCalls; },
    get desk() { return desk.current; },
    nameOf: (actor) => displayName(actor, members.data?.members),
    memberOf: (actor) => members.data?.members.find((m) => m.actor === actor),
    conversationHref: toHref,
    go: (href, o) => void goto(href, { reset: false, replace: o?.replace }),
    markdown: Markdown,
  });
  const pinsOpen = $derived(pinsOf(page.url));
  const closePins = () => void goto(pinsClosedHref(page.url), { reset: false, replace: true });
  // A pinned message: on a desk, the panel stays open beside it; a phone's sheet gives way to it.
  const jumpTo = (message: string) => {
    const href = pinsOpen && toHref(pinsOpen, message);
    if (!href) return;
    goingTo(href);
    void goto(desk.current ? withPins(href, pinsOpen) : href, { reset: false, replace: true });
  };
  // A pinned message answered from the panel: in its conversation's composer. On a desk the panel
  // stays beside it; a phone's sheet, over the composer, closes first; and where the conversation
  // isn't the screen open (its details), it is opened, and answers once there. No Reply while the
  // conversation is on screen and can't be written in (a deleted account's).
  const pinsHere = $derived(!!pinsOpen && page.url.pathname === toHref(pinsOpen));
  const canAnswerPins = $derived(!!pinsOpen && (answerHere.has(pinsOpen) || (!pinsHere && !!toHref(pinsOpen))));
  async function answerPinned(m: PinnedMessage) {
    const to = pinsOpen;
    if (!to) return;
    if (answerHere.has(to)) {
      if (!desk.current) await goto(pinsClosedHref(page.url), { reset: false, replace: true });
      // Its page gone meanwhile, nothing waits for another.
      if (!answerHere.ask(to, m)) answerHere.forget(m);
      return;
    }
    const href = toHref(to);
    if (!href) return;
    answerHere.ask(to, m);
    // Its page takes it as it opens. Once the way there is over, wherever it ended, nothing waits: a page opened later answers nothing by itself.
    try { await goto(desk.current ? withPins(href, to) : href, { reset: false }); await tick(); } finally { answerHere.forget(m); }
  }
  const opened = $derived(panelOf(page.url));
  let full = $state(false);
  $effect(() => { if (!opened) full = false; });
  // A phone opens an artifact's own page; an address with the panel (a desk's, shared) goes there.
  $effect(() => { if (opened && !desk.current) void goto(artifactHref(data.team, opened.id, opened.version), { replace: true }); });
  const closePanel = () => void goto(closedHref(page.url), { reset: false, replace: true });
  const panelAt = (v: number | null) => void goto(panelHref(page.url, opened!.id, v), { reset: false, replace: true });

  // The finder: the shortcut, and the conversations opened, for its Recent.
  const onFinderKey = (e: KeyboardEvent) => {
    if (!isShortcut(e) || refused) return;
    if ([...document.querySelectorAll('dialog')].some((d) => d.matches(':modal') && d.dataset.testid !== 'finder')) return;
    e.preventDefault();
    void openFinder();
  };
  $effect(() => {
    const key = conversationKeyOf(data.team, page.url);
    if (key) recents.record(data.team, key);
  });

  const tab = $derived([teamHome(data.team), ...(['activity', 'agents'] as const).map((t) => teamHref(data.team, t))].includes(page.url.pathname));
</script>

<div class="shell" class:desk={desk.current} class:wide={desk.current && !!opened} class:full={desk.current && full} data-testid="shell" data-team={data.team} data-live={live}>
  {#if refused}
    <div class="refused" role="alert" data-testid="not-member">
      <p>You aren't a member of {data.team}.</p>
      <a class="kb line" href="/">Your teams</a>
    </div>
  {:else}
    {#if desk.current}
      <aside class="side"><Home team={data.team} sidebar /></aside>
    {/if}
    <div class="pane">
      <div class="screen">{@render children()}</div>
      {#if !desk.current && tab}<TabBar team={data.team} />{/if}
    </div>
    {#if desk.current && opened && session.cache.person}
      <ArtifactPanel id={opened.id} version={opened.version} keep={700} bind:full onVersion={panelAt} onClose={closePanel} onDeleted={closePanel} />
    {:else if pinsOpen && session.cache.person}
      {#key pinsOpen}<PinsPanel to={pinsOpen} sheet={!desk.current} onClose={closePins} onJump={jumpTo} onReply={canAnswerPins ? (m) => void answerPinned(m) : undefined} />{/key}
    {/if}
    <PinEditor />
    <Replies team={data.team} />
    <Finder team={data.team} />
  {/if}
</div>

<svelte:window onkeydown={onFinderKey} />

<Toast />

<style>
  /*
   * Full-bleed at every width: each screen caps its own measure. The foot clears the horizon and,
   * on a phone with a home indicator, the safe area under it (the tab bar doesn't add it again);
   * a phone held sideways keeps clear of its notch.
   */
  .shell { box-sizing: border-box; display: flex; height: 100%; padding-bottom: calc(var(--kj-horizon-h, 11px) + env(safe-area-inset-bottom, 0px)); padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px); }
  .side { flex: none; width: 300px; min-height: 0; border-right: 1px solid var(--line); background: var(--surface-raised); }
  .shell.full .side, .shell.full .pane { display: none; }
  .pane { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
  .screen { flex: 1; min-height: 0; }
  .refused { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 16px; height: 100%; padding: 24px; text-align: center; font-size: var(--fs-lg); }
</style>

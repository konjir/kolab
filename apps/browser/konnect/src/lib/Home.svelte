<!--
  Home, in Slack's order (the Expo app's src/Home.tsx): the team, which opens the team menu, and a
  new message at the top; "Jump to…", which filters what's below and, on Enter or the magnifier,
  searches the team's messages; any invitation waiting for the person, to accept or decline
  (Invitations.svelte); the team's Library, its artifacts and files; then two tabs (NavTabs.svelte): Chats, everyone you
  can message, each person with their agents under them (people.ts), and Channels, those you follow,
  with a way to browse the others. Unread rows are bold; mentions and direct messages have a badge,
  and a tab not shown has a dot while something in it is unread. The tab chosen is kept per team
  (localStorage, `konnect.home-tab.<team>`, gone at sign-out), Chats at first; at a desk, opening a
  conversation shows the tab that holds it, for this visit. While "Jump to…" filters, both lists show, one above the other.
  Beside the tabs, while Channels is shown, + opens New channel (NewChannel.svelte).

  At a desk's width it is the sidebar (`sidebar`): the same list beside whatever is open, the
  conversation shown marked in it, with the other tabs at its foot (DMs, Activity, Agents, You), the
  one whose screen is open marked: Agents also for what your agents are told (instructions, memory,
  profiles, their versions) and for your own agents' pages; You also for the team's people and notifications.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Badge, Icon } from '@konjir/browser-ui';
  import DirectoryList from './DirectoryList.svelte';
  import Invitations from './Invitations.svelte';
  import { directoryOf, entriesOf } from './people.ts';
  import { channelsQuery, conversationsQuery, meQuery, membersQuery, myTeamsQuery } from './queries.svelte.ts';
  import { conversationHref, searchHref, tabOf, teamHref } from './routes.ts';
  import { Glyph, artifactsHref } from '@konjir/browser-artifacts';
  import TeamMenu from './TeamMenu.svelte';
  import NavTabs from './NavTabs.svelte';
  import NewChannel from './NewChannel.svelte';

  interface Props { team: string; sidebar?: boolean }
  let { team, sidebar = false }: Props = $props();

  const me = meQuery(() => team);
  const channels = channelsQuery(() => team);
  const members = membersQuery(() => team);
  const conversations = conversationsQuery(() => team);
  const myTeams = myTeamsQuery();
  let jump = $state('');
  let menu = $state(false);
  let making = $state(false);
  let plus = $state<HTMLElement>();

  const q = $derived(jump.trim().toLowerCase().replace(/^[@#]/, ''));
  const searching = $derived(jump.trim().length > 0);
  const actor = $derived(me.data?.actor ?? '');
  // The channels you follow, and any other with a mention of you, so nothing for you hides.
  const shownChannels = $derived((channels.data?.channels ?? []).filter((c) => (c.following || c.mentions > 0) && (!q || c.channel.toLowerCase().includes(q))));
  const directory = $derived(directoryOf({ me: actor, members: members.data?.members ?? [], conversations: conversations.data?.conversations ?? [], query: jump }));
  const problem = $derived([channels, members, conversations].find((x) => x.error)?.error);
  // Something unread in another team: a dot on the team's tile.
  const elsewhere = $derived((myTeams.data?.teams ?? []).some((t) => t.team !== team && t.unread > 0));
  // An invitation waiting: a dot on the team's tile too, as the card below says it.
  const invited = $derived((myTeams.data?.invitations ?? []).length);
  const path = $derived(decodeURIComponent(page.url.pathname));
  const shownDm = $derived(sidebar && !page.url.searchParams.get('as') && path.startsWith(`/${team}/c/dm/`) ? path.slice(`/${team}/c/dm/`.length) : undefined);
  const shownChannel = $derived(sidebar && path.startsWith(`/${team}/c/channel/`) ? path.slice(`/${team}/c/channel/`.length) : undefined);

  // Chats or Channels: what was chosen here this time, else what was last chosen in this team, else Chats.
  type HomeTab = 'chats' | 'channels';
  const tabKey = (t: string) => `konnect.home-tab.${t}`;
  const storedTab = (t: string): HomeTab | undefined => {
    try { const v = globalThis.localStorage?.getItem(tabKey(t)); return v === 'chats' || v === 'channels' ? v : undefined; } catch { return undefined; }
  };
  const chosen: Record<string, HomeTab> = $state({});
  const homeTab = $derived<HomeTab>(chosen[team] ?? storedTab(team) ?? 'chats');
  const choose = (t: HomeTab) => {
    chosen[team] = t;
    try { globalThis.localStorage?.setItem(tabKey(team), t); } catch { /* private mode: kept for this visit */ }
  };
  // Shown for what is open, not chosen: kept for this visit only.
  const follow = (t: HomeTab) => { chosen[team] = t; };
  // What is open beside the sidebar decides the tab each time it changes, however it was reached (a
  // link, search, Back); choosing the other tab while it stays open is left alone.
  $effect(() => {
    const t: HomeTab | undefined = shownChannel !== undefined || path === `/${team}/browse` ? 'channels' : shownDm !== undefined ? 'chats' : undefined;
    void path;
    if (t) untrack(() => { if (homeTab !== t) follow(t); });
  });
  // The dots on the tabs: a direct message unread, or a mention, is for you; a channel's other unread is not.
  // (The tabs show only while nothing filters, so `directory` is everyone then.)
  const dmUnread = $derived(entriesOf(directory).reduce((n, e) => n + e.unread, 0));
  const listedChannels = $derived((channels.data?.channels ?? []).filter((c) => c.following || c.mentions > 0));
  const channelMentions = $derived(listedChannels.reduce((n, c) => n + c.mentions, 0));
  const channelUnread = $derived(listedChannels.reduce((n, c) => n + c.unread, 0));
  const tabsId = $props.id();
  const homeTabs = $derived([
    { id: 'chats' as const, title: 'Chats', unread: dmUnread ? 'alert' as const : undefined, unreadLabel: `${dmUnread} unread` },
    {
      id: 'channels' as const, title: 'Channels',
      unread: channelMentions ? 'alert' as const : channelUnread ? 'plain' as const : undefined,
      unreadLabel: channelMentions ? `${channelMentions} mention${channelMentions === 1 ? '' : 's'}` : 'unread',
    },
  ]);

  const searchMessages = () => goto(searchHref(team, jump.trim()));
  const tabs = [
    { tab: 'dms', title: 'DMs', icon: 'dms' },
    { tab: 'activity', title: 'Activity', icon: 'activity' },
    { tab: 'agents', title: 'Agents', icon: 'agent' },
    { tab: 'you', title: 'You', icon: 'you' },
  ] as const;
  const ownAgent = (a: string) => !!actor && members.data?.members.some((m) => m.actor === a && m.kind === 'agent' && m.owner === actor) === true;
  const currentTab = $derived(tabOf(team, page.url.pathname, ownAgent));
</script>

{#snippet channelList()}
  {#each shownChannels as c (c.channel)}
    {@const bold = c.unread > 0}
    <a class="item" class:bold class:current={shownChannel === c.channel} href={conversationHref(team, 'channel', c.channel)}
      aria-current={shownChannel === c.channel ? 'page' : undefined} aria-label="#{c.channel}{bold ? `, ${c.unread}${c.unread_more ? '+' : ''} unread` : ''}" data-testid="channel-row-{c.channel}">
      <span class="icon"><Icon name="channel" size={18} /></span><span class="label">{c.channel}</span><Badge count={c.mentions} more={c.mentions_more} />
    </a>
  {/each}
  {#if channels.data && shownChannels.length === 0}<p class="k-hint">{searching ? 'No channel matches.' : 'You follow no channel.'}</p>{/if}
  {#if !searching}
    <a class="item" class:current={path === `/${team}/browse`} href={teamHref(team, 'browse')} aria-current={path === `/${team}/browse` ? 'page' : undefined} data-testid="browse-channels"><span class="icon"><Icon name="compass" size={18} /></span><span class="label">Browse channels</span></a>
  {/if}
{/snippet}

{#snippet chatList()}
  {#if members.data}
    <DirectoryList {team} me={actor} {directory} members={members.data.members} compact shown={shownDm} />
    {#if !directory.groups.length && !directory.former.length}<p class="k-hint">{searching ? 'Nobody matches.' : `Nobody else is in ${team} yet.`}</p>{/if}
  {:else if members.isPending}
    <p class="k-hint">Reading…</p>
  {/if}
{/snippet}

<div class="home" class:sidebar data-testid={sidebar ? 'sidebar' : 'home'}>
  <div class="scroll">
    <header class="head">
      <button type="button" class="team" data-testid="team-switcher" onclick={() => { menu = true; }}
        aria-label="Teams: {team}{invited ? `, ${invited} invitation${invited === 1 ? '' : 's'} waiting` : ''}{elsewhere ? ', unread in another team' : ''}">
        <span class="tile">{team.slice(0, 2).toUpperCase()}{#if elsewhere || invited}<span class="elsewhere" data-testid={invited ? 'invitation-dot' : undefined}></span>{/if}</span>
        <span class="name" data-testid="team">{team}</span>
        <span class="caret"><Icon name="chevronDown" size={16} /></span>
      </button>
      <a class="round" href={teamHref(team, 'new')} data-testid="new-message" aria-label="New message" title="New message"><Icon name="compose" size={20} /></a>
    </header>

    <Invitations />

    <form class="find" onsubmit={(e) => { e.preventDefault(); if (searching) void searchMessages(); }}>
      <input class="k-input" data-testid="jump" bind:value={jump} placeholder="Jump to…" aria-label="Jump to a channel or a person, or search messages" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
      <a class="round" href={searchHref(team, jump.trim())} data-testid="search-open" aria-label={searching ? `Search messages for ${jump.trim()}` : 'Search messages'} title="Search messages"><Icon name="search" size={18} /></a>
    </form>
    {#if searching}
      <a class="search-row" href={searchHref(team, jump.trim())} data-testid="search-messages"><Icon name="search" size={18} /><span>Search messages for “{jump.trim()}”</span></a>
    {/if}
    {#if problem}<p class="k-problem" role="alert">{problem.message}</p>{/if}

    {#if !searching}
      <div class="list">
        <a class="item" class:current={path === `/${team}/artifacts`} href={artifactsHref(team)} aria-current={path === `/${team}/artifacts` ? 'page' : undefined} data-testid="team-artifacts"><span class="icon"><Glyph name="artifacts" size={18} /></span><span class="label">Library</span></a>
      </div>
    {/if}

    {#if searching}
      <section class="k-section">
        <h2 class="k-section-title">Channels</h2>
        <div class="list">{@render channelList()}</div>
      </section>
      <section class="k-section">
        <h2 class="k-section-title">Chats</h2>
        <div class="list">{@render chatList()}</div>
      </section>
    {:else}
      <div class="tabbed">
        <div class="tabrow">
          <NavTabs id={tabsId} tabs={homeTabs} selected={homeTab} onselect={choose} label="Conversations" />
          {#if homeTab === 'channels'}
            <button type="button" class="round add" bind:this={plus} onclick={() => { making = true; }} data-testid="new-channel-open-sheet" aria-label="New channel" title="New channel"><Icon name="add" size={20} /></button>
          {/if}
        </div>
        <div class="list" role="tabpanel" id="{tabsId}-{homeTab}-panel" aria-labelledby="{tabsId}-{homeTab}-tab" data-testid="nav-panel-{homeTab}">
          {#if homeTab === 'chats'}{@render chatList()}{:else}{@render channelList()}{/if}
        </div>
      </div>
    {/if}
  </div>

  {#if sidebar}
    <nav class="foot" aria-label="{team}'s tabs">
      {#each tabs as t (t.tab)}
        {@const here = currentTab === t.tab}
        <a href={teamHref(team, t.tab)} data-testid="side-{t.tab}" aria-current={here ? 'page' : undefined} class:here>
          <Icon name={t.icon} size={22} /><span>{t.title}</span>
        </a>
      {/each}
    </nav>
  {/if}
</div>

<TeamMenu {team} actor={me.data?.actor} bind:open={menu} />
<NewChannel {team} bind:open={making} anchor={plus} />

<style>
  .home { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .scroll { flex: 1; min-height: 0; overflow-y: auto; box-sizing: border-box; display: flex; flex-direction: column; gap: 18px; padding: 16px 16px 24px; }
  .home:not(.sidebar) .scroll { max-width: 760px; width: 100%; margin: 0 auto; }
  .sidebar .scroll { padding: 14px 10px 20px; gap: 16px; }
  /* The sidebar's titles, captions and rows share one left edge: 14px inside its 10px gutter. */
  .sidebar .k-section-title { padding: 0 14px; }
  .tabbed { display: flex; flex-direction: column; gap: 10px; }
  .tabrow { display: flex; align-items: center; gap: 8px; }
  .tabrow > :global(.tabs) { flex: 1; min-width: 0; }
  .round.add { width: var(--tap); height: var(--tap); }
  .head { display: flex; align-items: center; gap: 12px; }
  .team { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: var(--tap); padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--ink); cursor: pointer; text-align: left; }
  .sidebar .team { padding: 0 4px; }
  .team:hover .caret { color: var(--ink); }
  .tile { position: relative; display: inline-flex; align-items: center; justify-content: center; flex: none; width: 36px; height: 36px; border-radius: var(--r-md); background: var(--accent); color: var(--on-accent); font-weight: 700; font-size: var(--fs-sm); }
  .elsewhere { position: absolute; right: -3px; top: -3px; width: 12px; height: 12px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface); background: var(--boundary); }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-display); font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -0.01em; line-height: 1.15; }
  .sidebar .name { font-size: var(--fs-2xl); }
  .caret { color: var(--ink-muted); }
  .round { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px; box-sizing: border-box; border-radius: 50%; border: 1px solid var(--line-strong); background: var(--surface-raised); color: var(--accent); }
  .round:hover { background: var(--accent-soft); color: var(--accent); }
  .find { display: flex; align-items: center; gap: 8px; }
  .find .k-input { flex: 1; min-width: 0; }
  .search-row { display: flex; align-items: center; gap: 12px; padding: 11px 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); color: var(--accent); }
  .search-row span { color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list { display: flex; flex-direction: column; }
  .home:not(.sidebar) .list { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); overflow: hidden; }
  .home:not(.sidebar) .list > * + * { border-top: 1px solid var(--line); }
  .sidebar .list { gap: 1px; }
  .sidebar .list :global(.row), .sidebar .item { border-radius: var(--r-md); }
  .sidebar .list :global(.group + .group) { border-top: 0; }
  /* Your own agents, first when you have any, stand apart from the people below them by a rule. */
  .sidebar .list :global(.group.you) { margin-bottom: 6px; padding-bottom: 6px; border-bottom: 1px solid var(--line-strong); }
  .item { display: flex; align-items: center; gap: 12px; min-height: 44px; box-sizing: border-box; padding: 9px 14px; color: var(--ink-muted); text-decoration: none; }
  .sidebar .item { min-height: 36px; padding: 7px 14px; gap: 10px; }
  .item:hover { background: var(--accent-soft); color: var(--ink); }
  /* What is open beside the sidebar: the strong tint, the accent's edge, and its name in ink. */
  .item.current { background: var(--accent-soft-strong); box-shadow: inset 3px 0 var(--accent); color: var(--ink); font-weight: 600; }
  .item.bold { color: var(--ink); font-weight: 700; }
  .icon { display: inline-flex; width: 20px; justify-content: center; }
  .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-md); }
  .foot { display: flex; border-top: 1px solid var(--line); background: var(--surface-raised); padding: 4px 0 2px; }
  .foot a { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 0; color: var(--ink-muted); font-size: var(--fs-xs); font-weight: 600; text-decoration: none; }
  .foot a.here, .foot a:hover { color: var(--accent); }
  @media (pointer: coarse) { .sidebar .item { min-height: 44px; } .round { width: 44px; height: 44px; } }
</style>

<!--
  Home, in Slack's order (the Expo app's src/Home.tsx): the team, which opens the team menu, and a
  new message at the top; "Jump to…", which filters what's below and, on Enter or the magnifier,
  searches the team's messages; any invitation waiting for the person, to accept or decline
  (Invitations.svelte); the team's artifacts; then Channels you follow, with a way to browse the
  others, and Direct messages: everyone you can
  message, each person with their agents under them (people.ts). Unread rows are bold; mentions and
  direct messages have a badge.

  At a desk's width it is the sidebar (`sidebar`): the same list beside whatever is open, the
  conversation shown marked in it, with the other tabs at its foot.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Badge, Icon } from '@konjir/browser-ui';
  import DirectoryList from './DirectoryList.svelte';
  import Invitations from './Invitations.svelte';
  import { directoryOf } from './people.ts';
  import { channelsQuery, conversationsQuery, meQuery, membersQuery, myTeamsQuery } from './queries.svelte.ts';
  import { conversationHref, searchHref, teamHref } from './routes.ts';
  import { Glyph, artifactsHref } from '@konjir/browser-artifacts';
  import TeamMenu from './TeamMenu.svelte';

  interface Props { team: string; sidebar?: boolean }
  let { team, sidebar = false }: Props = $props();

  const me = meQuery(() => team);
  const channels = channelsQuery(() => team);
  const members = membersQuery(() => team);
  const conversations = conversationsQuery(() => team);
  const myTeams = myTeamsQuery();
  let jump = $state('');
  let menu = $state(false);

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

  const searchMessages = () => goto(searchHref(team, jump.trim()));
  const tabs = [
    { tab: 'dms', title: 'DMs', icon: 'dms' },
    { tab: 'activity', title: 'Activity', icon: 'activity' },
    { tab: 'you', title: 'You', icon: 'you' },
  ] as const;
</script>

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
        <a class="item" class:current={path === `/${team}/artifacts`} href={artifactsHref(team)} aria-current={path === `/${team}/artifacts` ? 'page' : undefined} data-testid="team-artifacts"><span class="icon"><Glyph name="artifacts" size={18} /></span><span class="label">Artifacts</span></a>
      </div>
    {/if}

    <section class="k-section">
      <h2 class="k-section-title">Channels</h2>
      <div class="list">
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
      </div>
    </section>

    <section class="k-section">
      <h2 class="k-section-title">Direct messages</h2>
      <div class="list">
        {#if members.data}
          <DirectoryList {team} me={actor} {directory} members={members.data.members} compact shown={shownDm} />
          {#if !directory.groups.length && !directory.former.length}<p class="k-hint">{searching ? 'Nobody matches.' : `Nobody else is in ${team} yet.`}</p>{/if}
        {:else if members.isPending}
          <p class="k-hint">Reading…</p>
        {/if}
      </div>
    </section>
  </div>

  {#if sidebar}
    <nav class="foot" aria-label="{team}'s tabs">
      {#each tabs as t (t.tab)}
        {@const here = path === `/${team}/${t.tab}`}
        <a href={teamHref(team, t.tab)} data-testid="side-{t.tab}" aria-current={here ? 'page' : undefined} class:here>
          <Icon name={t.icon} size={22} /><span>{t.title}</span>
        </a>
      {/each}
    </nav>
  {/if}
</div>

<TeamMenu {team} actor={me.data?.actor} bind:open={menu} />

<style>
  .home { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .scroll { flex: 1; min-height: 0; overflow-y: auto; box-sizing: border-box; display: flex; flex-direction: column; gap: 18px; padding: 16px 16px 24px; }
  .home:not(.sidebar) .scroll { max-width: 760px; width: 100%; margin: 0 auto; }
  .sidebar .scroll { padding: 14px 10px 20px; gap: 16px; }
  /* The sidebar's titles, captions and rows share one left edge: 14px inside its 10px gutter. */
  .sidebar .k-section-title { padding: 0 14px; }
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

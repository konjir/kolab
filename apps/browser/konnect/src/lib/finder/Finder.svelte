<!--
  The finder (docs/plans/konnect-streamline.md, 3): one <dialog>, shown modally while
  `page.state.finder` is set (finder.svelte.ts), about 640px wide in the top third of the window at
  a desk, the whole screen on a phone with Cancel beside the field. It lists, for what is typed now:

  1. Go to, at once, from what the app holds (rank.ts): channels, followed or not, people and agents.
  2. Set up (places.ts): the person's profiles, read once the finder opens, and the screens that
     aren't conversations.
  3. Artifacts, then Files, from the items registry (konjir_find_items, `limit` 3), once two
     characters are typed and the typing has rested 150 ms. A fork without a module has no section
     for it; an app without the registry has neither.
  4. Search messages for "…", always last, which opens the Search page.

  Nothing typed: the conversations opened lately, but the one open now. The active row is the first
  unless the arrow keys moved it, and the first again whenever what is typed changes; Enter and Tab
  take it, and every row is a link, so ⌘-click opens it in a new tab. Rows for an older query are
  never shown, so Enter never takes one.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { Avatar, Badge, Icon } from '@konjir/browser-ui';
  import { ItemOption, itemKeys, maybeItems, type Item } from '@konjir/browser-items';
  import { createQuery } from '@tanstack/svelte-query';
  import { desk } from '../desk.svelte.ts';
  import { directoryOf, entriesOf } from '../people.ts';
  import { channelsQuery, conversationsQuery, meQuery, membersQuery, profilesQuery } from '../queries.svelte.ts';
  import { conversationHref, searchHref } from '../routes.ts';
  import { closeFinder, conversationKeyOf, finderOpen, giveFocusBack, recentTargets, recents, takeRow } from './finder.svelte.ts';
  import { placesOf, rankPlaces, type Place } from './places.ts';
  import { rank, readQuery, targetsOf, type Target } from './rank.ts';

  interface Props { team: string }
  let { team }: Props = $props();

  const items = maybeItems();
  const me = meQuery(() => team);
  const channels = channelsQuery(() => team);
  const members = membersQuery(() => team);
  const conversations = conversationsQuery(() => team);
  const id = $props.id();

  let dialog = $state<HTMLDialogElement>();
  let field = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let typed = $state('');
  /** The row the arrow keys moved to, by its id; none, the first row. */
  let moved = $state<string>();

  const open = $derived(finderOpen());
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      typed = '';
      moved = undefined;
      dialog.showModal();
      field?.focus();
    }
    if (!open && dialog.open) {
      dialog.close();
      giveFocusBack();
    }
  });

  const actor = $derived(me.data?.actor ?? '');
  const entries = $derived(entriesOf(directoryOf({ me: actor, members: members.data?.members ?? [], conversations: conversations.data?.conversations ?? [] })));
  const targets = $derived(targetsOf(channels.data?.channels ?? [], entries));
  const recentKeys = $derived(recents.list(team));
  const words = $derived(typed.trim());
  const goTo = $derived(words ? rank(targets, words, { recent: recentKeys, me: actor }) : []);
  const recent = $derived(words ? [] : recentTargets(recentKeys, targets, conversationKeyOf(team, page.url)));

  const profiles = profilesQuery(() => team, () => open);
  const places = $derived(words ? rankPlaces(placesOf(team, profiles.data ?? []), words) : []);

  // Artifacts and Files: asked once two characters are typed and the typing has rested.
  const read = $derived(readQuery(words));
  const want = $derived(items && read.only !== 'members' && read.q.length >= 2 ? read.q : '');
  let asked = $state('');
  $effect(() => {
    const w = want;
    const t = setTimeout(() => { asked = w; }, 150);
    return () => clearTimeout(t);
  });
  const kinds = $derived(items ? items.host.views.map((v) => v.kind.kind) : []);
  const found = createQuery(() => ({
    queryKey: [...itemKeys.find(team, asked), 'finder', kinds.join(','), 3],
    queryFn: () => items!.host.find({ query: asked, kinds, limit: 3 }),
    enabled: open && !!asked && kinds.length > 0,
    staleTime: 30_000,
    retry: false,
  }));
  /** Only the answer for what is typed now. */
  const current = $derived(!!want && asked === want);
  const itemRows = $derived(current && found.isSuccess ? found.data.items.filter((i) => kinds.includes(i.kind)) : []);
  const itemGroups = $derived(kinds.map((k) => ({ kind: k, heading: items!.heading(k), rows: itemRows.filter((i) => i.kind === k) })).filter((g) => g.rows.length));
  const failed = $derived(current && found.isError);
  let slow = $state(false);
  $effect(() => {
    if (!want || (current && !found.isPending)) return;
    const t = setTimeout(() => { slow = true; }, 400);
    return () => { clearTimeout(t); slow = false; };
  });

  // Every row, in order, as the arrow keys go through them.
  type Row = { id: string; href: string } & ({ kind: 'target'; target: Target } | { kind: 'item'; item: Item } | { kind: 'place'; place: Place } | { kind: 'search' });
  const targetRows = $derived((words ? goTo : recent).map((t): Row => ({
    kind: 'target', target: t, id: `${id}-t-${t.key}`,
    href: t.kind === 'channel' ? conversationHref(team, 'channel', t.name) : conversationHref(team, 'dm', t.actor),
  })));
  const placeRows = $derived(places.map((place): Row & { kind: 'place' } => ({ kind: 'place', place, id: `${id}-p-${place.key}`, href: place.href })));
  const itemRowsOrdered = $derived(itemGroups.flatMap((g) => g.rows.map((item): Row => ({ kind: 'item', item, id: `${id}-i-${item.kind}-${item.id}`, href: items!.hrefOf(item) }))));
  const searchRow = $derived<Row | undefined>(words ? { kind: 'search', id: `${id}-search`, href: searchHref(team, words) } : undefined);
  const rows = $derived([...targetRows, ...placeRows, ...itemRowsOrdered, ...(searchRow ? [searchRow] : [])]);
  const active = $derived(Math.max(0, rows.findIndex((r) => r.id === moved)));
  const activeRow = $derived(rows[active]);

  $effect(() => {
    void activeRow;
    list?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });

  // Said aloud once the typing has rested half a second.
  const results = $derived(targetRows.length + placeRows.length + itemRows.length);
  let said = $state('');
  $effect(() => {
    const text = !words ? '' : results ? `${results} result${results === 1 ? '' : 's'}` : 'No matches. Enter searches messages.';
    const t = setTimeout(() => { said = text; }, 500);
    return () => clearTimeout(t);
  });

  function take(row: Row | undefined) {
    if (row) void takeRow(row.href);
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return;
    const n = rows.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) moved = rows[(active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n]!.id;
    } else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey)) {
      if (!n) { if (e.key === 'Enter') e.preventDefault(); return; }
      e.preventDefault();
      take(activeRow);
    }
  }
  /** A plain click takes the row; a ⌘- or Ctrl-click, a Shift-click or a middle click is the browser's: a new tab or window. */
  function onclick(e: MouseEvent, row: Row) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    take(row);
  }

  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  function labelOf(t: Target): string {
    if (t.kind === 'channel') {
      const c = t.channel;
      return [`#${t.name}`, 'channel', c.mentions ? `${plural(c.mentions, 'mention')}${c.mentions_more ? '+' : ''}` : '', c.following ? '' : 'not following'].filter(Boolean).join(', ');
    }
    if (t.left) return `${t.name}, left the team`;
    const unread = t.entry.unread ? `${t.entry.unread}${t.entry.unreadMore ? '+' : ''} unread` : '';
    return [t.name, t.kind === 'agent' ? (t.owner ? `${t.owner}'s agent` : 'agent') : 'person', unread].filter(Boolean).join(', ');
  }
  const lineOf = (t: Target): string | undefined =>
    t.kind === 'channel' ? (t.channel.following ? undefined : 'not following') : t.left ? 'left the team' : t.kind === 'agent' ? (t.owner ? `${t.owner}'s agent` : 'agent') : undefined;

  // Closed by the browser itself (a second Escape, say) while its entry is still current: that entry
  // goes too. (The event comes a moment after the close: by then the finder may be open again.)
  function onclose() {
    if (open && !dialog?.open) void closeFinder();
  }
</script>

{#snippet targetRow(row: Row & { kind: 'target' }, i: number)}
  {@const t = row.target}
  <a class="opt" role="option" id={row.id} href={row.href} aria-selected={i === active} aria-label={labelOf(t)} tabindex="-1"
    data-testid="finder-option" data-kind={t.kind} data-key={t.key}
    onpointerdown={(e) => e.preventDefault()} onpointermove={() => { moved = row.id; }} onclick={(e) => onclick(e, row)}>
    {#if t.kind === 'channel'}
      <span class="mark"><Icon name="channel" size={18} /></span>
    {:else}
      <Avatar name={t.kind === 'agent' ? (t.owner ?? t.actor) : t.actor} agent={t.kind === 'agent'} size={28} />
    {/if}
    <span class="text">
      <span class="title">{t.kind === 'channel' ? `#${t.name}` : t.name}</span>
      {#if lineOf(t)}<span class="meta">{lineOf(t)}</span>{/if}
    </span>
    {#if t.kind === 'channel'}<Badge count={t.channel.mentions} more={t.channel.mentions_more} />{:else}<Badge count={t.entry.unread} more={t.entry.unreadMore} />{/if}
  </a>
{/snippet}

<dialog bind:this={dialog} class="finder" class:phone={!desk.current} aria-label="Find or search" data-testid="finder"
  oncancel={(e) => { e.preventDefault(); closeFinder(); }} {onclose} onclick={(e) => { if (e.target === dialog) closeFinder(); }}>
  {#if open}
    <div class="inner">
      <div class="top">
        <span class="glass" aria-hidden="true"><Icon name="search" size={18} /></span>
        <input bind:this={field} bind:value={typed} class="field" data-testid="finder-field" type="text" role="combobox"
          placeholder="Find a channel, a person, a profile or a file" aria-label="Find or search"
          aria-expanded="true" aria-autocomplete="list" aria-controls="{id}-list" aria-activedescendant={activeRow?.id}
          autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"
          oninput={() => { moved = undefined; }} {onkeydown} />
        {#if !desk.current}
          <button type="button" class="cancel" data-testid="finder-cancel" onclick={closeFinder}>Cancel</button>
        {/if}
      </div>
      <div class="list" role="listbox" id="{id}-list" aria-label="Results" bind:this={list} data-testid="finder-list">
        {#if targetRows.length}
          <div role="group" aria-labelledby="{id}-go">
            <p class="heading" id="{id}-go">{words ? 'Go to' : 'Recent'}</p>
            {#each targetRows as row, i (row.id)}{@render targetRow(row as Row & { kind: 'target' }, i)}{/each}
          </div>
        {:else if !words}
          <p class="empty" data-testid="finder-empty">Type to find a channel, a person, a profile, an artifact or a file.</p>
        {:else if !itemRows.length && !placeRows.length && !slow}
          <p class="empty" data-testid="finder-nothing">Nothing called “{words}”.</p>
        {/if}
        {#if placeRows.length}
          <div role="group" aria-labelledby="{id}-places" data-testid="finder-section-places">
            <p class="heading" id="{id}-places">Set up</p>
            {#each placeRows as row, i (row.id)}
              <a class="opt" role="option" id={row.id} href={row.href} aria-selected={targetRows.length + i === active} tabindex="-1" data-testid="finder-place" data-key={row.place.key}
                onpointerdown={(e) => e.preventDefault()} onpointermove={() => { moved = row.id; }} onclick={(e) => onclick(e, row)}>
                <span class="mark"><Icon name={row.place.icon} size={18} /></span>
                <span class="text"><span class="title">{row.place.name}</span>{#if row.place.meta}<span class="meta">{row.place.meta}</span>{/if}</span>
              </a>
            {/each}
          </div>
        {/if}
        {#each itemGroups as g (g.kind)}
          <div role="group" aria-labelledby="{id}-{g.kind}" data-testid="finder-section-{g.kind}">
            <p class="heading" id="{id}-{g.kind}">{g.heading}</p>
            {#each g.rows as item (`${item.kind}:${item.id}`)}
              {@const i = rows.findIndex((r) => r.kind === 'item' && r.item === item)}
              <ItemOption {item} id={rows[i]!.id} selected={i === active} href={rows[i]!.href} testid="finder-option"
                onhover={() => { moved = rows[i]!.id; }} onpick={(_, e) => onclick(e, rows[i]!)} />
            {/each}
          </div>
        {/each}
        {#if want && slow && !itemRows.length}
          <p class="empty" data-testid="finder-searching">Searching…</p>
        {:else if failed}
          <p class="empty" role="alert" data-testid="finder-failed">Couldn't search artifacts and files.</p>
        {/if}
        {#if searchRow}
          {@const i = rows.length - 1}
          <div role="group" aria-label="Messages">
            <a class="opt search" role="option" id={searchRow.id} href={searchRow.href} aria-selected={i === active} tabindex="-1" data-testid="finder-search"
              onpointerdown={(e) => e.preventDefault()} onpointermove={() => { moved = searchRow.id; }} onclick={(e) => onclick(e, searchRow)}>
              <span class="mark"><Icon name="search" size={18} /></span>
              <span class="text"><span class="title">Search messages for “{words}”</span></span>
            </a>
          </div>
        {/if}
      </div>
      <p class="sr-only" role="status" aria-live="polite" data-testid="finder-status">{said}</p>
    </div>
  {/if}
</dialog>

<style>
  .finder { box-sizing: border-box; width: min(640px, calc(100vw - 32px)); max-width: none; max-height: min(560px, 70dvh); margin: 12dvh auto auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface-raised); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); overflow: hidden; }
  .finder[open] { display: flex; flex-direction: column; }
  .finder::backdrop { background: rgba(10, 9, 6, 0.45); }
  .finder.phone { width: 100vw; height: 100dvh; max-height: none; margin: 0; border: 0; border-radius: 0; box-shadow: none; padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); }
  .inner { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .top { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 14px; border-bottom: 1px solid var(--line); }
  .glass { display: inline-flex; color: var(--ink-muted); }
  .field { flex: 1; min-width: 0; height: 44px; padding: 0 4px; border: 0; outline: none; background: none; color: var(--ink); font-size: var(--fs-lg); }
  .field::placeholder { color: var(--ink-muted); }
  .phone .field { font-size: 16px; }
  .cancel { flex: none; min-height: var(--tap); padding: 0 6px; border: 0; background: none; color: var(--accent); font-weight: 600; cursor: pointer; }
  .list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding: 6px; }
  .heading { margin: 8px 8px 2px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
  .empty { margin: 0; padding: 10px; font-size: var(--fs-sm); color: var(--ink-muted); }
  .opt { display: flex; align-items: center; gap: 10px; box-sizing: border-box; min-height: var(--tap); padding: 5px 8px; border-radius: var(--r-sm); color: var(--ink); text-decoration: none; cursor: pointer; }
  .opt[aria-selected='true'], .list :global(.ki-option[aria-selected='true']) { background: var(--accent-soft); box-shadow: inset 2px 0 var(--accent); }
  .mark { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px; border-radius: var(--r-sm); background: var(--surface-sunken); color: var(--accent); }
  .text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
  .title, .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { font-size: var(--fs-sm); font-weight: 600; }
  .meta { font-size: var(--fs-xs); color: var(--ink-muted); }
  .search { margin-top: 2px; border-top: 1px solid var(--line); border-radius: 0 0 var(--r-sm) var(--r-sm); }
  .search .title { color: var(--accent); }
  .phone .opt, .phone .list :global(.ki-option) { min-height: 48px; }
</style>

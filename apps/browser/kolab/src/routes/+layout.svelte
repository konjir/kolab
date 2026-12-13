<script lang="ts">
  // The design system's three faces, served by Kolab itself, so the page loads nothing from a third party.
  import '@fontsource-variable/fraunces/opsz.css';
  import '@fontsource-variable/instrument-sans/index.css';
  import '@fontsource-variable/jetbrains-mono/index.css';
  import '@konjir/browser-ui/brand.css';
  import '@konjir/browser-ui/base.css';
  import '../app.css';
  import { onMount, tick } from 'svelte';
  import { beforeNavigate, goto } from '$app/navigation';
  import { page, updated } from '$app/state';
  import type { WebMe, WebNodesView, WebOverview } from '@konjir/types';
  import { konnectHere } from '@konjir/kolab-client';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { KIND_ORDER, PLACE, RAIL, confirmMove, inviteOf, invitePlace, parseRoute, shortTitle } from '#lib/pages.ts';
  import { read } from '#lib/reads.svelte.ts';
  import { fromLegacyHash, parsePlace, placeLink } from '#lib/util.ts';
  import Bar from '#lib/components/Bar.svelte';
  import Connecting from '#lib/components/Connecting.svelte';
  import GoTo from '#lib/components/GoTo.svelte';
  import InviteCard from '#lib/components/InviteCard.svelte';
  import More from '#lib/components/More.svelte';
  import SignIn from '#lib/components/SignIn.svelte';

  let { children } = $props();
  const konnect = konnectHere();

  /** What the address carries that isn't a place: taken out of it, as the page loads and as it moves. */
  function take(url: URL) {
    // An address in apps/web's form (#/node/…, #/invite/…) opens the same place, at its path.
    const legacy = fromLegacyHash(url.hash);
    const at = legacy ? new URL(legacy, url.origin) : url;
    // A sign-in with the identity provider that didn't finish comes back with why (D55).
    const params = new URLSearchParams(url.search);
    const why = params.get('signin_error');
    if (why) { app.signInError = why; params.delete('signin_error'); }
    // An invite's secret is read, and taken out of the address, so it stays in no history or bookmark.
    const token = inviteOf(at.pathname);
    if (token) app.openInvite(token);
    if (legacy || why || invitePlace(at.pathname)) {
      const q = params.toString();
      void goto(`${invitePlace(at.pathname) ? '/' : at.pathname}${q ? `?${q}` : ''}${at.hash}`, { replace: true });
    }
  }
  $effect(() => { take(new URL(page.url.href)); });
  onMount(() => { void app.start(); });

  // Live while signed in: one stream per session, opened again after a move (API8).
  $effect(() => {
    if (!app.me) return;
    void `${app.me.kolab}/${app.me.role}`;
    return app.live();
  });

  const overview = read<WebOverview>(() => 'overview');
  // The rail's documents past the overview's first page (W2.21), read on asking; a new overview starts again.
  let moreNodes = $state<WebNodesView>();
  let readingNodes = $state(false);
  $effect(() => { void overview.data; moreNodes = undefined; });
  const nodesNext = $derived(moreNodes ? moreNodes.next : overview.data?.nodes_next ?? null);
  async function readMoreNodes() {
    if (!nodesNext || readingNodes) return;
    readingNodes = true;
    try {
      const p = await api<WebNodesView>(`nodes?cursor=${encodeURIComponent(nodesNext)}`);
      moreNodes = { nodes: [...(moreNodes?.nodes ?? []), ...p.nodes], next: p.next };
    } catch { /* the button stays, to try again */ } finally { readingNodes = false; }
  }

  const where = $derived(parsePlace(page.url.pathname, page.url.hash));
  const route = $derived(parseRoute(where.place));
  const me = $derived(app.me);

  // Another kolab's address, on a page showing a place: asked before anything shown is put away.
  beforeNavigate(({ to, cancel }) => {
    if (!to?.url || to.url.origin !== location.origin || !app.me) return;
    const { kolab } = parsePlace(to.url.pathname);
    if (kolab && kolab !== app.me.kolab && !confirmMove(`Work in ${kolab}`)) cancel();
  });

  /**
   * The address and the session agree on the kolab. An address that names the session's kolab is
   * written without it, in place. One that names another moves the session there, once no other
   * move is under way; a kolab Kolab won't open is said so, one way whether it exists or not, and
   * the address gives way to the place without it.
   */
  $effect(() => {
    const kolab = where.kolab;
    const now = app.me;
    if (!now || !kolab) { app.asked = undefined; return; }
    const plain = placeLink(where.place);
    if (kolab === now.kolab) { app.asked = undefined; void goto(plain, { replace: true }); return; }
    if (app.busy || app.asked === kolab) return;
    app.asked = kolab;
    void (async () => {
      const ok = await app.moveBy(() => api<WebMe>('session/switch', { kolab, role: now.role }), (n) => `Working in ${n.kolab} as ${n.role}`, { kolab }, { stay: true })
        .catch(() => false);
      if (ok) { await goto(plain, { replace: true }); return; }
      if (app.me && app.me.kolab !== kolab) app.say(`There’s no kolab ${kolab} you can reach. You’re still in ${app.me.kolab}.`);
      app.asked = undefined;
      await goto(plain, { replace: true });
    })();
  });

  const docs = $derived([...(overview.data?.nodes ?? []), ...(moreNodes?.nodes ?? [])]);
  const specs = $derived([...docs].sort((a, b) => (KIND_ORDER[a.kind] ?? 5) - (KIND_ORDER[b.kind] ?? 5)));
  const live = $derived(specs.filter((n) => n.kind !== 'plan'));
  const retired = $derived(specs.filter((n) => n.kind === 'plan'));
  const view = $derived(app.asked ? 'opening' : route.view === 'home' ? (specs.length || !overview.data ? 'inbox' : 'start') : route.view);
  const kolabTitle = $derived(overview.data?.kolab.title || me?.kolab || 'Kolab');
  const counts = $derived(overview.data?.counts);
  const belongs = $derived(!!me && me.access.layers.length > 0);
  const rail = $derived(RAIL.filter((v) => belongs || (v !== 'rulings' && v !== 'cases')));
  const waiting = $derived(counts ? counts.waiting + counts.reviews + counts.stale + counts.cases : 0);

  // The page names itself (WCAG 2.4.2): what it shows, in which kolab.
  const place = $derived.by(() => {
    if (!me) return 'Sign in';
    if (route.view === 'node') {
      const own = !route.kolab || route.kolab === me.kolab;
      return (own ? docs.find((n) => n.name === route.name)?.title ?? `kj:${route.name}` : `kj:${route.kolab}/${route.name}`)
        + (route.focus ? ` #${route.focus.split('#')[1]}` : '');
    }
    if (route.view === 'read') return `Reading ${route.kolab}`;
    if (route.view === 'rulings' && route.ref) return `Ruling ${route.ref}`;
    return PLACE[view] ?? '';
  });
  const title = $derived(!me ? 'Kolab' : place ? `${place} · ${kolabTitle} · Kolab` : `${kolabTitle} · Kolab`);

  const isDoc = (name: string) => route.view === 'node' && (!route.kolab || route.kolab === me?.kolab) && route.name === name;

  // On a narrow screen the rail scrolls sideways: the place shown stays in view. Only the rail
  // scrolls, never the page, so a jump to an element stays where it landed.
  let railEl = $state<HTMLElement>();
  $effect(() => {
    void page.url.pathname; void docs.length;
    void tick().then(() => {
      const current = railEl?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!railEl || !current || railEl.scrollWidth <= railEl.clientWidth) return;
      railEl.scrollLeft = current.offsetLeft - (railEl.clientWidth - current.offsetWidth) / 2;
    });
  });
  let mainEl = $state<HTMLElement>();
</script>

<svelte:head><title>{title}</title></svelte:head>

{#if me === undefined}
  <Bar />
  <Connecting />
{:else if me === null}
  <Bar />
  {#if app.invite?.preview || app.invite?.error}
    <div class="signin-invite">
      {#if app.invite.preview}<InviteCard invite={app.invite.preview} signedIn={false} />{:else}<p class="notice" role="alert">{app.invite.error}</p>{/if}
    </div>
  {/if}
  <SignIn />
{:else}
  <a class="skip" href="#main" onclick={(e) => { e.preventDefault(); mainEl?.focus(); }}>Skip to the page’s content</a>
  <Bar overview={overview.data} />
  <div class="frame">
    <div class="side">
      <nav class="rail" aria-label="Places" bind:this={railEl}>
        <a class="place" href="/inbox" aria-current={view === 'inbox' ? 'page' : undefined}>
          Inbox{#if waiting > 0}<span class="count question" title="Waiting on you: reviews, questions, marks and case files">{waiting}</span>{/if}
        </a>
        <div class="rail-label">Documents</div>
        {#snippet doc(n: (typeof specs)[number])}
          <a class="place" href={app.href(`node/${n.name}`)} title={n.title} aria-current={isDoc(n.name) ? 'page' : undefined}>
            {shortTitle(n.title, kolabTitle)}{#if n.in_review > 0}<span class="count question" title="{n.in_review} in review">{n.in_review}</span>{/if}
          </a>
        {/snippet}
        {#each live as n (n.name)}{@render doc(n)}{/each}
        <More more={nodesNext ? readMoreNodes : undefined} busy={readingNodes} what="documents" />
        {#if me.access.layers.includes(me.layer)}<a class="place add" href="/new" aria-current={view === 'new' ? 'page' : undefined}>New document</a>{/if}
        <div class="rail-label">{kolabTitle}</div>
        {#each rail as v (v)}
          <a class="place" href="/{v}" aria-current={view === v ? 'page' : undefined}>
            {PLACE[v]}
            {#if v === 'questions' && counts?.waiting}<span class="count question" title="{counts.waiting} waiting on you">{counts.waiting}</span>{/if}
            {#if v === 'reviews' && counts?.reviews}<span class="count question" title="{counts.reviews} waiting for your review">{counts.reviews}</span>{/if}
            {#if v === 'cases' && counts?.cases}<span class="count stale" title="{counts.cases} open on your layer">{counts.cases}</span>{/if}
          </a>
        {/each}
        {#if retired.length > 0}<div class="rail-label">Retired</div>{#each retired as n (n.name)}{@render doc(n)}{/each}{/if}
        <div class="rail-label">Konjir</div>
        <a class="place" href="/kolabs" aria-current={view === 'kolabs' ? 'page' : undefined}>All kolabs</a>
        {#if konnect}<a class="place" href="{konnect}/{me.kolab}" data-testid="rail-to-konnect">konnect</a>{/if}
      </nav>
      <GoTo />
      <div class="rail-foot">
        <span data-testid="who">{me.actor} in {me.kolab}, as {me.role}</span>
        {#if me.konjirAdmin}<span title="You are a Konjir admin: run admin verbs from the kolab CLI or MCP, signed in as yourself">Konjir admin</span>{/if}
      </div>
    </div>
    <!-- Keyed by the session's kolab and role: when either changes, every place starts afresh, and nothing drafted in one is left to submit in another. -->
    {#key `${me.kolab}/${me.role}`}
      <main id="main" bind:this={mainEl} tabindex="-1">
        {#if app.away}<p class="notice live-note" role="status">Kolab is restarting: reconnecting…</p>{/if}
        {#if updated.current}<p class="notice live-note" role="status">Kolab was updated. <button type="button" class="btn" onclick={() => location.reload()}>Reload</button></p>{/if}
        {#if app.invite?.preview}
          <InviteCard invite={app.invite.preview} signedIn onDismiss={() => app.dropInvite()} onJoin={() => app.joinInvite()} />
        {/if}
        {#if app.invite?.error}<p class="notice" role="alert">{app.invite.error}</p>{/if}
        {#if view === 'opening'}<p class="empty">Opening {app.asked}…</p>{:else}{@render children()}{/if}
      </main>
    {/key}
  </div>
{/if}
{#if app.toast}<div class="toast" role="status" aria-live="polite">{app.toast}</div>{/if}

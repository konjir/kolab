<script lang="ts">
  import { page } from '$app/state';
  import type { WebOverview } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { PLACE, parseRoute } from '#lib/pages.ts';
  import { read } from '#lib/reads.svelte.ts';
  import { parsePlace } from '#lib/util.ts';
  import ActivityView from '#lib/components/ActivityView.svelte';
  import CasesView from '#lib/components/CasesView.svelte';
  import ConnectPage from '#lib/components/ConnectPage.svelte';
  import ForeignKolabView from '#lib/components/ForeignKolabView.svelte';
  import GettingStarted from '#lib/components/GettingStarted.svelte';
  import InboxView from '#lib/components/InboxView.svelte';
  import KolabsView from '#lib/components/KolabsView.svelte';
  import LineageView from '#lib/components/LineageView.svelte';
  import NodeView from '#lib/components/NodeView.svelte';
  import PeopleView from '#lib/components/PeopleView.svelte';
  import QuestionsView from '#lib/components/QuestionsView.svelte';
  import ReviewsView from '#lib/components/ReviewsView.svelte';
  import RulingsView from '#lib/components/RulingsView.svelte';
  import SessionsView from '#lib/components/SessionsView.svelte';
  import SettingsView from '#lib/components/SettingsView.svelte';
  import Summary from '#lib/components/Summary.svelte';
  import WorkView from '#lib/components/WorkView.svelte';

  // Every place of Kolab's is this page's (pages.ts): its route is read from the address, as apps/web read its fragment.
  const overview = read<WebOverview>(() => 'overview');
  const route = $derived(parseRoute(parsePlace(page.url.pathname, page.url.hash).place));
  const me = $derived(app.me!);
  const hasDocs = $derived(!!overview.data?.nodes.length);
  const r = $derived(route.view === 'home' ? (hasDocs || !overview.data ? { view: 'inbox' as const } : { view: 'start' as const }) : route);
  // A full address in the session's own kolab is its own node's page; another kolab's is read in place.
  const nodeRoute = $derived(r.view === 'node' && r.kolab === me.kolab ? { ...r, kolab: undefined } : r);
  const headed = ['kolabs', 'people', 'connect', 'sessions', 'inbox', 'work', 'rulings', 'settings', 'node', 'read'];
</script>

{#if !headed.includes(r.view)}<h1 class="sr-only">{PLACE[r.view] ?? ''}</h1>{/if}
{#if overview.data && r.view === 'start'}<Summary overview={overview.data} />{/if}
{#if nodeRoute.view === 'node'}
  {#key `${nodeRoute.kolab ?? ''}/${nodeRoute.name}`}
    <NodeView name={nodeRoute.name} version={nodeRoute.version} focus={nodeRoute.focus} kolab={nodeRoute.kolab}
      read={(v) => app.go(`${nodeRoute.kolab ? `read/${nodeRoute.kolab}` : 'node'}/${nodeRoute.name}${v ? `@${v}` : ''}`)} />
  {/key}
{:else if nodeRoute.view === 'read'}
  {#if nodeRoute.kolab === me.kolab}<p class="empty">This is the kolab you work in: its documents are in the rail.</p>
  {:else}{#key nodeRoute.kolab}<ForeignKolabView kolab={nodeRoute.kolab} onOpen={(k) => app.move(k, me.role)} />{/key}{/if}
{:else if r.view === 'questions'}<QuestionsView />
{:else if r.view === 'cases'}<CasesView />
{:else if r.view === 'reviews'}<ReviewsView />
{:else if r.view === 'lineage'}<LineageView focus={r.focus} />
{:else if r.view === 'activity'}<ActivityView />
{:else if r.view === 'start'}<GettingStarted />
{:else if r.view === 'inbox'}{#if overview.data}<InboxView overview={overview.data} />{:else if overview.error}<p class="empty" role="alert">{overview.error}</p>{:else}<p class="empty">Reading your inbox…</p>{/if}
{:else if r.view === 'work'}<WorkView />
{:else if r.view === 'rulings'}<RulingsView focus={r.ref} />
{:else if r.view === 'settings'}<SettingsView />
{:else if r.view === 'missing'}
  <section class="notice" role="alert">
    <h2>There’s no page at <span class="addr">/{r.what}</span></h2>
    <p>Kolab has no place by that name. Choose one from the rail, or search for an address.</p>
  </section>
{:else if r.view === 'people'}{#if overview.data}<PeopleView overview={overview.data} />{/if}
{:else if r.view === 'connect'}<ConnectPage />
{:else if r.view === 'sessions'}<SessionsView />
{:else if r.view === 'new' && !me.access.layers.includes(me.layer)}<p class="empty">Working as {me.role}, you don’t write the {me.layer} layer here, so you make no document in it.</p>{/if}
{#if (r.view === 'start' || r.view === 'new') && overview.data}
  <KolabsView start overview={overview.data} onCreated={(n) => app.go(`node/${n}`)} onOpen={(k) => app.move(k, me.role)} />
{/if}
{#if r.view === 'kolabs' && overview.data}
  <KolabsView overview={overview.data} onCreated={(n) => app.go(`node/${n}`)} onOpen={(k) => app.move(k, me.role)} onRead={(k) => app.go(`read/${k}`)}
    onCreateKolab={(name, title) => app.createKolab(name, title)} />
{/if}

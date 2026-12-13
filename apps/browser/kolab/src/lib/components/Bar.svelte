<script lang="ts">
  import type { WebOverview } from '@konjir/types';
  import { AppBar } from '@konjir/browser-ui';
  import { konnectHere } from '@konjir/kolab-client';
  import { app } from '#lib/app.svelte.ts';

  /**
   * The bar: the wordmark, the products (Kolab, and konnect where the server names it), the kolab
   * picker, the server's host, who the session works as and its role, the theme, and sign out.
   */
  let { overview }: { overview?: WebOverview } = $props();
  const konnect = konnectHere();
  const products = konnect ? [{ name: 'Kolab', href: '/' }, { name: 'konnect', href: `${konnect}/` }] : [];
  let open = $state(false);
  let pick = $state<HTMLDivElement>();
  const me = $derived(app.me);
  const current = $derived(overview?.kolab);

  // The menu closes on Escape, giving focus back to its button, and on a click anywhere else.
  $effect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { open = false; pick?.querySelector<HTMLButtonElement>('.kolab-btn')?.focus(); } };
    const click = (e: MouseEvent) => { if (!pick?.contains(e.target as Node)) open = false; };
    addEventListener('keydown', key);
    addEventListener('mousedown', click);
    return () => { removeEventListener('keydown', key); removeEventListener('mousedown', click); };
  });
</script>

<AppBar product="Kolab" {products} home="/">
  {#if me}
    <div class="kolab-pick" bind:this={pick}>
      <button type="button" class="kolab-btn" aria-expanded={open} aria-controls="kolabMenu" aria-label="Kolab: {current?.title || me.kolab}. Switch kolab" onclick={() => { open = !open; }}>
        <span class="lbl">Kolab</span><span class="nm">{current?.title || me.kolab}</span>
        <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4l2.5 2.5L7.5 4" /></svg>
      </button>
      {#if open}
        <div class="menu" id="kolabMenu">
          {#each overview?.kolabs ?? [] as k (k.id)}
            <button type="button" class="mi" aria-current={k.current} disabled={app.busy && !k.current} onclick={() => { open = false; if (!k.current) void app.move(k.id, me.role); }}>
              <span class="nm">{k.title || k.id}</span><span class="slug">{k.id} · {k.access.level ?? 'no access'}</span>
            </button>
          {/each}
          <hr />
          <button type="button" class="mi plain" onclick={() => { open = false; app.go('kolabs'); }}>All kolabs</button>
          <button type="button" class="mi plain" onclick={() => { open = false; app.go('kolabs'); setTimeout(() => document.getElementById('kName')?.focus(), 50); }}>New kolab</button>
        </div>
      {/if}
    </div>
  {/if}
  <span class="server">{location.host}</span>
  {#snippet end()}
    {#if me}
      <span class="who" id="whoLabel">Working as <b>{me.name}</b></span>
      <div class="seg" role="radiogroup" aria-labelledby="whoLabel">
        {#each ['product', 'engineer'] as const as r (r)}
          <button type="button" role="radio" aria-checked={me.role === r} disabled={app.busy && me.role !== r}
            title={me.role === r ? `You work as ${r}` : `Switch to ${r}: this session ends, and one opens in that role`}
            onclick={() => { if (me.role !== r) void app.move(me.kolab, r); }}>{r}</button>
        {/each}
      </div>
    {/if}
  {/snippet}
  {#snippet after()}
    {#if me}<button type="button" class="btn quiet" onclick={() => app.signOut()} title="Ends this session: its token stops working everywhere">Sign out</button>{/if}
  {/snippet}
</AppBar>

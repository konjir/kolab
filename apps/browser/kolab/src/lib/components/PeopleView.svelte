<script lang="ts">
  import type { WebOverview } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { accessWords } from '#lib/onboarding.ts';
  import Invites from './Invites.svelte';

  /**
   * Inviting people to the session's kolab (W3.4): for those with Admin there. An invite is a link,
   * shown once, that grants its access to whoever signs in with it, once, within 7 days.
   */
  let { overview }: { overview: WebOverview } = $props();
  const me = $derived(app.me!);
</script>

{#if me.access.level === 'admin'}
  <Invites {overview} />
{:else}
  <section class="newk" aria-labelledby="p-title">
    <h1 class="section-title" id="p-title">People in {me.kolab}</h1>
    <p class="why-not">Those with Admin in {me.kolab} invite people to it; you hold {accessWords(me.access)}. Ask its owner, {overview.kolab.owner}.</p>
  </section>
{/if}

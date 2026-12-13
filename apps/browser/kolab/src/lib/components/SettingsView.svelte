<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import PolicySettings from './PolicySettings.svelte';

  /** The kolab's settings, apart from its people: how far agents act without a person (AUT1). */
  const me = $derived(app.me!);
</script>

<section class="summary" aria-label="Summary"><h1>Settings</h1>
  <span class="fact">{me.access.level === 'admin' ? `The policy of ${me.kolab}: only its Admins change it.` : `Only ${me.kolab}’s Admins read and change its policy; you hold ${me.access.level ?? 'no access'}.`}</span></section>
{#if me.access.level === 'admin'}<PolicySettings />{/if}

<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import LearnMore from './LearnMore.svelte';

  /**
   * The page while it learns whether this browser holds a session: a short status under the bar,
   * never an empty page. Away (Kolab can't be reached yet, as while it restarts or the browser is
   * offline), the page keeps trying by itself; Try again now tries at once.
   */
</script>

{#if !app.away}
  <main class="signin">
    <h1 class="sr-only">Kolab</h1>
    <p class="loading" role="status"><span class="pulse" aria-hidden="true"></span>Connecting to Kolab…</p>
  </main>
{:else}
  <main class="signin">
    <section class="newk" aria-labelledby="cx-title">
      <h1 class="section-title" id="cx-title">Can’t reach Kolab right now</h1>
      <p class="why-not" role="status">{app.retrying ? 'Trying again…' : 'Kolab may be restarting, or this browser may be offline. The page keeps trying, and carries on as soon as Kolab answers.'}</p>
      <!-- Stays in place, and keeps focus, while a try is under way: a second press then does nothing. -->
      <div class="edit-row"><button type="button" class="btn" aria-disabled={app.retrying || undefined} onclick={() => { if (!app.retrying) app.retry(); }}>Try again now</button></div>
    </section>
    <LearnMore />
  </main>
{/if}

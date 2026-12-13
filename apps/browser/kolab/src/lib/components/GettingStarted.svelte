<script lang="ts">
  import { app } from '#lib/app.svelte.ts';

  /** An empty kolab's first page: what to do first, with no admin. */
  const me = $derived(app.me!);
</script>

<section class="notice" aria-label="Getting started">
  <h2>Getting started in {me.kolab}</h2>
  <ol>
    <li><button type="button" class="chip" onclick={() => app.go('connect')}>Connect a harness</button> over MCP (Claude Code, OpenCode) or with the kolab CLI in a shell.</li>
    {#if me.access.level === 'admin'}<li><button type="button" class="chip" onclick={() => app.go('people')}>Invite a teammate</button> with a link: an engineer to write the binding, or a product owner.</li>{/if}
    <li>Write the spec below, or let your agent draft it for you to review.</li>
  </ol>
</section>

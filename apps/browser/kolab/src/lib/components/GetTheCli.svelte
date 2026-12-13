<script lang="ts">
  import type { WebCli } from '@konjir/types';
  import { CHECKOUT } from '#lib/onboarding.ts';
  import Command from './Command.svelte';

  /** Where the kolab CLI comes from, when it isn't published: a checkout of the repository. */
  let { cli }: { cli: WebCli | undefined } = $props();
</script>

{#if cli?.npm}
  <p class="why-not">The kolab CLI is the npm package <span class="mono">{cli.npm}</span>, run with <span class="mono">npx</span> (Node 22 or later).</p>
{:else}
  <p class="why-not">This Kolab names no published kolab CLI, so these commands run it from a checkout of <span class="mono">github.com/konjir/kolab</span> at <span class="mono">{CHECKOUT}</span> (Node 22 or later). Make the checkout once:</p>
  <Command label="Get the kolab CLI from its repository" text={`git clone https://github.com/konjir/kolab ${CHECKOUT} && (cd ${CHECKOUT} && npm ci)`} />
{/if}

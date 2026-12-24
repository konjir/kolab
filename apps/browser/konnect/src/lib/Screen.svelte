<!--
  A screen of konnect's: its own scroller, with the title in the display weight at its top (a
  tab's: Home, Activity, Agents), or, for a screen opened over another (a stack's, as the Expo
  app's), a bar with Back and the title. `bar` adds to the bar's end. On a desk, a screen whose
  Back leads to the team's home (which the sidebar already is) shows no Back.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import { goBack } from './back.ts';
  import { desk } from './desk.svelte.ts';

  interface Props {
    title?: string;
    /** A screen opened over another: Back, to the screen before or else `back`, with the title in a bar. */
    back?: string;
    /** The title's heading in the bar, in place of the plain one (a button that opens details, say). */
    heading?: Snippet;
    bar?: Snippet;
    children: Snippet;
    testid?: string;
    /** No body padding: the screen lays itself out (a conversation). */
    bare?: boolean;
    /** The bar without Back (a conversation beside the sidebar, which leads everywhere). */
    hideBack?: boolean;
    /** Room for a rail beside what the screen holds, where the window has it. */
    wide?: boolean;
  }
  let { title, back, heading, bar, children, testid, bare = false, hideBack = false, wide = false }: Props = $props();
  // A team's home is `/<team>`: on a desk the sidebar beside this screen is it.
  const noBack = $derived(hideBack || (desk.current && /^\/[^/]+\/?$/.test(back ?? '')));
</script>

<section class="k-screen" class:bare data-testid={testid}>
  {#if back !== undefined}
    <header class="k-bar">
      {#if !noBack}<button type="button" class="back" aria-label="Back" onclick={() => goBack(back)}><Icon name="back" size={22} /></button>{:else}<span class="gap"></span>{/if}
      {#if heading}{@render heading()}{:else}<h1 class="k-bar-title">{title}</h1>{/if}
      {@render bar?.()}
    </header>
  {/if}
  {#if bare}
    {@render children()}
  {:else}
    <div class="k-screen-body" class:wide>
      {#if back === undefined && title !== undefined}<h1 class="k-title">{title}</h1>{/if}
      {@render children()}
    </div>
  {/if}
</section>

<style>
  .k-screen-body.wide { max-width: 1060px; }
  .k-screen.bare { display: flex; flex-direction: column; overflow: hidden; }
  .back { display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); margin-left: -6px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--ink); cursor: pointer; }
  .back:hover { background: var(--accent-soft); }
  .gap { width: 6px; }
</style>

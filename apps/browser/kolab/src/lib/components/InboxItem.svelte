<script lang="ts">
  import type { Snippet } from 'svelte';
  import { app } from '#lib/app.svelte.ts';
  import { ago } from '#lib/util.ts';
  import Addr from './Addr.svelte';
  import Linked from './Linked.svelte';

  /**
   * One item of the inbox: what it is, where, and a line of why. Its address opens it where it lives;
   * `verb` opens what settles it, here in the inbox, so nothing that waits needs another page.
   */
  let { pill, where, text, at, href, verb, children }: { pill: Snippet; where: string; text: string; at?: string; href?: string; verb?: string; children?: Snippet } = $props();
  let open = $state(false);
</script>

<li class="inbox-item">
  {@render pill()}
  {#if href}<a href={app.href(href)} class="addr">{where}</a>{:else}<Addr text={where} />{/if}
  <span class="inbox-text"><Linked {text} /></span>
  {#if at}<time datetime={at}>{ago(at)}</time>{/if}
  {#if verb}<button type="button" class="btn quiet" aria-expanded={open} aria-label="{open ? 'Close' : verb} {where}" onclick={() => { open = !open; }}>{open ? 'Close' : verb}</button>{/if}
  {#if open}<div class="inbox-act">{@render children?.()}</div>{/if}
</li>

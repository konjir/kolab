<!-- An agent's message, its markdown drawn as elements (markdown.ts): nothing in it is read as HTML. -->
<script lang="ts">
  import { blocksOf, spansOf } from './markdown.ts';

  let { source }: { source: string } = $props();
  const blocks = $derived(blocksOf(source));
</script>

{#snippet inline(text: string)}
  {#each spansOf(text) as s, i (i)}
    {#if s.href}<a href={s.href} target="_blank" rel="noopener noreferrer">{s.text}</a>
    {:else if s.code}<code>{s.text}</code>
    {:else if s.bold}<strong>{s.text}</strong>
    {:else if s.italic}<em>{s.text}</em>
    {:else}{s.text}{/if}
  {/each}
{/snippet}

<div class="md">
  {#each blocks as b, i (i)}
    {#if b.type === 'code'}<pre><code>{b.text}</code></pre>
    {:else if b.type === 'h'}<p class="h h{b.level}">{@render inline(b.text)}</p>
    {:else if b.type === 'li'}<p class="li"><span class="bullet">{b.ordered ? `${b.n}.` : '•'}</span><span>{@render inline(b.text)}</span></p>
    {:else if b.type === 'quote'}<p class="quote">{@render inline(b.text)}</p>
    {:else}<p>{@render inline(b.text)}</p>{/if}
  {/each}
</div>

<style>
  .md { display: flex; flex-direction: column; gap: 6px; }
  p { margin: 0; overflow-wrap: anywhere; }
  .h { font-weight: 700; }
  .h1 { font-size: 1.25em; }
  .h2 { font-size: 1.12em; }
  .li { display: flex; gap: 6px; }
  .bullet { flex: none; color: var(--ink-muted); }
  .quote { border-left: 3px solid var(--line); padding-left: 8px; color: var(--ink-muted); }
  code { font-family: var(--font-mono); font-size: 0.86em; background: var(--surface-sunken); padding: 1px 4px; border-radius: 4px; }
  pre { margin: 0; padding: 8px 10px; background: var(--surface-sunken); border-radius: var(--r-md); overflow-x: auto; }
  pre code { padding: 0; background: none; }
  a { color: var(--accent); text-decoration: underline; }
</style>

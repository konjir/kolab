<!--
  An agent's message, its markdown drawn as elements (markdown.ts): nothing in it is read as HTML.
  A long code block offers Save as artifact (`onSaveCode`), where the conversation can post one.
-->
<script lang="ts">
  import { blocksOf, spansOf } from './markdown.ts';

  interface Props { source: string; onSaveCode?: (code: string, language: string) => void }
  let { source, onSaveCode }: Props = $props();
  const blocks = $derived(blocksOf(source));
  /** A code block of at least this many lines is long enough to keep as an artifact. */
  const LONG = 8;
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
    {#if b.type === 'code'}
      <div class="code">
        <pre><code>{b.text}</code></pre>
        {#if onSaveCode && b.text.split('\n').length >= LONG}
          <button type="button" class="save" onclick={() => onSaveCode(b.text, b.lang)} data-testid="save-code">Save as artifact</button>
        {/if}
      </div>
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
  .code { position: relative; }
  .save { position: absolute; top: 6px; right: 6px; display: none; padding: 3px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface-raised); color: var(--ink-muted); font-size: 12px; cursor: pointer; }
  .code:hover .save, .save:focus-visible { display: block; }
  .save:hover { color: var(--ink); }
  @media (hover: none) { .save { display: block; } }
  a { color: var(--accent); text-decoration: underline; }
</style>

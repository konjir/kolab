<!--
  An agent's message, its markdown drawn as elements (markdown.ts): nothing in it is read as HTML.
  A long code block offers Save as artifact (`onSaveCode`), where the conversation can post one. A
  table scrolls sideways in its own box when it's wider than the message. An artifact's document
  is drawn by this too, in its viewer's `.doc`, which gives it a document's spacing and headings.
  With `refs` (a message's), what it points at is drawn as chips (@konjir/browser-items): a link to
  an artifact or a file, and a channel's `#name`; never inside code.
-->
<script lang="ts">
  import { ItemRef, type References } from '@konjir/browser-items';
  import { blocksOf, spansOf } from './markdown.ts';

  interface Props { source: string; onSaveCode?: (code: string, language: string) => void; refs?: References }
  let { source, onSaveCode, refs }: Props = $props();
  const blocks = $derived(blocksOf(source));
  /** A code block of at least this many lines is long enough to keep as an artifact. */
  const LONG = 8;
</script>

{#snippet plain(text: string)}{#if refs}{#each refs.inline(text) as p, i (i)}{#if typeof p === 'string'}{p}{:else}<ItemRef ref={p} />{/if}{/each}{:else}{text}{/if}{/snippet}

{#snippet inline(text: string)}
  {#each spansOf(text) as s, i (i)}
    {#if s.href}
      {@const ref = refs?.parse(s.href, s.text)}
      {#snippet link()}<a href={s.href} target="_blank" rel="noopener noreferrer">{s.text}</a>{/snippet}
      {#if ref}<ItemRef {ref} fallback={link} />{:else}{@render link()}{/if}
    {:else if s.code}<code>{s.text}</code>
    {:else if s.bold}<strong>{@render plain(s.text)}</strong>
    {:else if s.italic}<em>{@render plain(s.text)}</em>
    {:else}{@render plain(s.text)}{/if}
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
    {:else if b.type === 'li'}<p class="li" style:--depth={b.depth}><span class="bullet">{b.ordered ? `${b.n}.` : b.depth % 2 ? '◦' : '•'}</span><span>{@render inline(b.text)}</span></p>
    {:else if b.type === 'hr'}<hr />
    {:else if b.type === 'table'}
      <div class="table" data-testid="md-table">
        <table>
          <thead><tr>{#each b.head as c, j (j)}<th style:text-align={b.align[j]}>{@render inline(c)}</th>{/each}</tr></thead>
          <tbody>
            {#each b.rows as r, k (k)}<tr>{#each r as c, j (j)}<td style:text-align={b.align[j]}>{@render inline(c)}</td>{/each}</tr>{/each}
          </tbody>
        </table>
      </div>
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
  .li { display: flex; gap: 6px; padding-left: calc(var(--depth, 0) * 1.25em); }
  .bullet { flex: none; min-width: 0.8em; color: var(--ink-muted); }
  .quote { border-left: 3px solid var(--line-strong); padding-left: 10px; color: var(--ink-muted); }
  hr { width: 100%; height: 1px; margin: 6px 0; border: 0; background: var(--line); }
  code { font-family: var(--font-mono); font-size: 0.86em; background: var(--surface-sunken); padding: 1px 4px; border-radius: var(--r-sm); }
  pre { margin: 0; padding: 8px 10px; background: var(--surface-sunken); border-radius: var(--r-md); overflow-x: auto; }
  pre code { padding: 0; background: none; }
  .table { max-width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--r-md); }
  table { border-collapse: collapse; min-width: 100%; font-size: 0.93em; }
  th, td { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  th + th, td + td { border-left: 1px solid var(--line); }
  tbody tr:last-child td { border-bottom: 0; }
  th { background: var(--surface-sunken); font-weight: 700; white-space: nowrap; }
  .code { position: relative; }
  .save { position: absolute; top: 6px; right: 6px; display: none; padding: 3px 8px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--surface-raised); color: var(--ink-muted); font-size: var(--fs-xs); cursor: pointer; }
  .code:hover .save, .save:focus-visible { display: block; }
  .save:hover { color: var(--ink); }
  @media (hover: none) { .save { display: block; } }
  a { color: var(--accent); text-decoration: underline; }
</style>

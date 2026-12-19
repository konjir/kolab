<!--
  An agent's message, its markdown drawn as elements (markdown.ts): nothing in it is read as HTML.
  A code block has Copy and its language's colors (CodeBlock.svelte), and a long one offers Save as
  artifact (`onSaveCode`), where the conversation can post one. A table scrolls sideways in its own
  box when it's wider than the message. An artifact's document is drawn by this too, in its
  viewer's `.doc`, which gives it a document's spacing and headings. With `breaks` (a message), a
  line's end breaks the line; without (a document), lines of a paragraph join.
  With `refs` (a message's), what it points at is drawn as chips (@konjir/browser-items): a link to
  an artifact or a file, written out or bare, and a channel's `#name`; never inside code.
-->
<script lang="ts">
  import { ItemRef, type References } from '@konjir/browser-items';
  import CodeBlock from './CodeBlock.svelte';
  import { blocksOf, type Block, type Inline, type ListItem } from './markdown.ts';

  interface Props { source: string; onSaveCode?: (code: string, language: string) => void; refs?: References; breaks?: boolean }
  let { source, onSaveCode, refs, breaks = false }: Props = $props();
  const blocks = $derived(blocksOf(source, { breaks }));
</script>

{#snippet plain(text: string)}{#if refs}{#each refs.inline(text) as p, i (i)}{#if typeof p === 'string'}{p}{:else}<ItemRef ref={p} />{/if}{/each}{:else}{text}{/if}{/snippet}

<!-- `bare`: inside a link, whose words are never chips of their own. On one line: a space between these would be drawn. -->
{#snippet inline(nodes: Inline[], bare: boolean)}{#each nodes as n, i (i)}{#if n.type === 'text'}{#if bare}{n.text}{:else}{@render plain(n.text)}{/if}{:else if n.type === 'code'}<code>{n.text}</code>{:else if n.type === 'br'}<br />{:else if n.type === 'link'}{@const ref = bare ? undefined : refs?.parse(n.href, n.auto ? undefined : n.text)}{#snippet link()}<a href={n.href} target="_blank" rel="noopener noreferrer">{@render inline(n.children, true)}</a>{/snippet}{#if ref}<ItemRef {ref} fallback={link} />{:else}{@render link()}{/if}{:else if n.type === 'strong'}<strong>{@render inline(n.children, bare)}</strong>{:else if n.type === 'em'}<em>{@render inline(n.children, bare)}</em>{:else}<del>{@render inline(n.children, bare)}</del>{/if}{/each}{/snippet}

{#snippet listItems(items: ListItem[])}
  {#each items as item, i (i)}
    {#if item.checked === undefined}<li>{@render drawn(item.blocks)}</li>
    {:else}<li class="task" data-checked={item.checked}><input type="checkbox" checked={item.checked} disabled aria-label={item.checked ? 'Done' : 'Not done'} /><div class="in">{@render drawn(item.blocks)}</div></li>{/if}
  {/each}
{/snippet}

{#snippet drawn(list: Block[])}
  {#each list as b, i (i)}
    {#if b.type === 'code'}<CodeBlock text={b.text} lang={b.lang} onSave={onSaveCode} />
    {:else if b.type === 'h'}<p class="h h{b.level}">{@render inline(b.children, false)}</p>
    {:else if b.type === 'list'}
      {#if b.ordered}<ol start={b.start}>{@render listItems(b.items)}</ol>{:else}<ul>{@render listItems(b.items)}</ul>{/if}
    {:else if b.type === 'hr'}<hr />
    {:else if b.type === 'table'}
      <div class="table" data-testid="md-table">
        <table>
          <thead><tr>{#each b.head as c, j (j)}<th style:text-align={b.align[j]}>{@render inline(c, false)}</th>{/each}</tr></thead>
          <tbody>
            {#each b.rows as r, k (k)}<tr>{#each r as c, j (j)}<td style:text-align={b.align[j]}>{@render inline(c, false)}</td>{/each}</tr>{/each}
          </tbody>
        </table>
      </div>
    {:else if b.type === 'quote'}<blockquote>{@render drawn(b.blocks)}</blockquote>
    {:else}<p>{@render inline(b.children, false)}</p>{/if}
  {/each}
{/snippet}

<div class="md">{@render drawn(blocks)}</div>

<style>
  .md, blockquote, .in { display: flex; flex-direction: column; gap: 6px; }
  p { margin: 0; overflow-wrap: anywhere; }
  .h { font-weight: 700; }
  .h1 { font-size: 1.25em; }
  .h2 { font-size: 1.12em; }
  ul, ol { display: flex; flex-direction: column; gap: 2px; margin: 0; padding-left: 1.6em; }
  /* A list item keeps its marker and holds blocks: what is in it stacks, a nested list or a code block under its words. */
  li > :global(* + *) { margin-top: 4px; }
  li::marker { color: var(--ink-muted); }
  li.task { display: flex; flex-direction: row; align-items: baseline; gap: 8px; margin-left: -1.6em; list-style: none; }
  li.task > :global(* + *) { margin-top: 0; }
  li.task input { flex: none; margin: 0; accent-color: var(--accent); translate: 0 1px; }
  .in { flex: 1; min-width: 0; gap: 4px; }
  blockquote { margin: 0; border-left: 3px solid var(--line-strong); padding-left: 10px; color: var(--ink-muted); }
  del { color: var(--ink-muted); }
  hr { width: 100%; height: 1px; margin: 6px 0; border: 0; background: var(--line); }
  code { font-family: var(--font-mono); font-size: 0.86em; background: var(--surface-sunken); padding: 1px 4px; border-radius: var(--r-sm); overflow-wrap: anywhere; }
  .table { max-width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--r-md); }
  table { border-collapse: collapse; min-width: 100%; font-size: 0.93em; }
  th, td { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  th + th, td + td { border-left: 1px solid var(--line); }
  tbody tr:last-child td { border-bottom: 0; }
  th { background: var(--surface-sunken); font-weight: 700; white-space: nowrap; }
  a { color: var(--accent); text-decoration: underline; }
</style>

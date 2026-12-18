<!--
  A code block of an agent's message, or of a document (Markdown.svelte): its language's name when
  it has one, Copy, and, for a long one where the conversation can post one, Save as artifact
  (`onSave`), in a bar above the code so nothing lies over it. Its colors come from highlight.ts,
  once the library is here: the same text until then, so its height never changes.
-->
<script lang="ts">
  import { highlight, highlighted, type Lit } from './highlight.ts';

  interface Props { text: string; lang: string; onSave?: (code: string, language: string) => void }
  let { text, lang, onSave }: Props = $props();

  /** A code block of at least this many lines is long enough to keep as an artifact. */
  const LONG = 8;
  const long = $derived(text.split('\n').length >= LONG);

  let colored = $state<{ text: string; lang: string; lit: Lit[] }>();
  const lit = $derived(colored && colored.text === text && colored.lang === lang ? colored.lit : highlighted(text, lang));
  $effect(() => {
    const t = text, l = lang;
    if (highlighted(t, l)) return;
    let live = true;
    void highlight(t, l).then((x) => { if (live && x) colored = { text: t, lang: l, lit: x }; });
    return () => { live = false; };
  });

  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      copied = true;
      clearTimeout(timer);
      timer = setTimeout(() => { copied = false; }, 1500);
    }, () => undefined);
  };
  $effect(() => () => clearTimeout(timer));
</script>

{#snippet spans(nodes: Lit[])}{#each nodes as n, i (i)}{#if typeof n === 'string'}{n}{:else}<span class={n.cls}>{@render spans(n.children)}</span>{/if}{/each}{/snippet}

<div class="code" data-testid="md-code" data-language={lang} data-colored={!!lit}>
  <div class="bar">
    <span class="lang">{lang || 'code'}</span>
    {#if onSave && long}<button type="button" onclick={() => onSave(text, lang)} data-testid="save-code">Save as artifact</button>{/if}
    <button type="button" onclick={copy} data-testid="copy-code">{copied ? 'Copied' : 'Copy'}<span class="sr"> code</span></button>
  </div>
  <pre><code>{#if lit}{@render spans(lit)}{:else}{text}{/if}</code></pre>
</div>

<style>
  .code { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-sunken); overflow: hidden; }
  .bar { display: flex; align-items: center; gap: 2px; min-height: 28px; padding: 0 4px 0 10px; border-bottom: 1px solid var(--line); font-size: var(--fs-xs); color: var(--ink-muted); }
  .lang { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); }
  button { flex: none; min-height: 24px; padding: 0 8px; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink-muted); font: inherit; cursor: pointer; }
  button:hover { background: var(--accent-soft); color: var(--ink); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  pre { margin: 0; padding: 8px 10px; overflow-x: auto; tab-size: 2; }
  code { font-family: var(--font-mono); font-size: 0.86em; }
  @media (pointer: coarse) { .bar { min-height: 36px; } button { min-height: 32px; padding: 0 10px; } }
  /* highlight.js's classes, in the brand's colors: its spans are made by the grammar, so they are named here as they come. */
  code :global(.hljs-comment), code :global(.hljs-quote), code :global(.hljs-meta) { color: var(--ink-muted); font-style: italic; }
  code :global(.hljs-keyword), code :global(.hljs-selector-tag), code :global(.hljs-doctag), code :global(.hljs-section), code :global(.hljs-name) { color: var(--question); }
  code :global(.hljs-string), code :global(.hljs-regexp), code :global(.hljs-symbol), code :global(.hljs-bullet), code :global(.hljs-template-tag) { color: var(--clean); }
  code :global(.hljs-number), code :global(.hljs-literal), code :global(.hljs-built_in), code :global(.hljs-type), code :global(.hljs-attr), code :global(.hljs-attribute), code :global(.hljs-variable), code :global(.hljs-template-variable), code :global(.hljs-selector-class), code :global(.hljs-selector-id) { color: var(--accent); }
  code :global(.hljs-title), code :global(.hljs-strong) { font-weight: 700; }
  code :global(.hljs-emphasis) { font-style: italic; }
  code :global(.hljs-link) { text-decoration: underline; }
  code :global(.hljs-addition) { background: var(--ins); }
  code :global(.hljs-deletion) { background: var(--del); }
</style>

<!-- What a version changed of the one before it (diff.ts): each part by its name, its lines put in and taken out marked by a sign as well as a colour. -->
<script lang="ts">
  import type { Change } from './diff.ts';

  interface Props { changes: Change[] }
  let { changes }: Props = $props();
  const SIGN = { same: ' ', in: '+', out: '−', gap: '⋯' } as const;
  const SAID = { same: '', in: 'Added: ', out: 'Removed: ', gap: '' } as const;
</script>

{#each changes as c (c.name)}
  <div class="k-card" data-testid="changed-{c.name}">
    <h3>{c.name}</h3>
    <div class="lines">
      {#each c.lines as l, i (i)}<p class={l.kind}><span class="sign" aria-hidden="true">{SIGN[l.kind]}</span><span><span class="sr-only">{SAID[l.kind]}</span>{l.text || ' '}</span></p>{/each}
    </div>
  </div>
{/each}

<style>
  h3 { padding: 10px 14px; font-size: var(--fs-sm); font-weight: 600; }
  .lines { padding: 6px 0; font-size: var(--fs-sm); }
  p { display: flex; gap: 8px; margin: 0; padding: 2px 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
  p > span:last-child { min-width: 0; }
  .sign { flex: 0 0 1em; font-family: var(--font-mono); color: var(--ink-muted); }
  .in { background: color-mix(in srgb, var(--clean) 16%, transparent); }
  .out { background: color-mix(in srgb, var(--boundary) 12%, transparent); }
  .out > span:last-child { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--boundary) 55%, transparent); }
  .gap { color: var(--ink-muted); font-style: italic; }
</style>

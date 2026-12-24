<!--
  A text field of a card (the Expo app's config-ui Field): a line, or with `lines` a box that
  grows; with `max`, its count shows near the limit, in the boundary colour past it, as the
  composer's does.
-->
<script lang="ts">
  import { countOf, countShows, isOver } from '../agent-config.ts';

  interface Props {
    testid: string; label: string; value: string; placeholder?: string; max?: number;
    /** More than one: a box of that many lines. */
    lines?: number; mono?: boolean;
    /** Names and the like: no capitals, no correction. */
    plain?: boolean; disabled?: boolean;
    oninput?: (value: string) => void;
    /** Values offered as it is typed in; anything may still be typed. */
    suggest?: readonly string[];
  }
  let { testid, label, value = $bindable(), placeholder, max, lines = 1, mono = false, plain = false, disabled = false, oninput, suggest }: Props = $props();
  const id = $props.id();
</script>

<div class="field">
  <label class="sr-only" for={id}>{label}</label>
  {#if lines > 1}
    <textarea {id} class="k-input box" class:mono data-testid={testid} bind:value {placeholder} {disabled} rows={lines}
      oninput={() => oninput?.(value)} autocapitalize={plain ? 'off' : undefined} spellcheck={plain ? 'false' : undefined}></textarea>
  {:else}
    <input {id} class="k-input" class:mono data-testid={testid} bind:value {placeholder} {disabled}
      oninput={() => oninput?.(value)} autocapitalize={plain ? 'off' : undefined} autocomplete="off" spellcheck={plain ? 'false' : undefined} list={suggest?.length ? `${id}-suggest` : undefined} />
    {#if suggest?.length}<datalist id="{id}-suggest">{#each suggest as s (s)}<option value={s}></option>{/each}</datalist>{/if}
  {/if}
  {#if max !== undefined && countShows(value, max)}
    <span class="count" class:over={isOver(value, max)} data-testid="{testid}-count">{countOf(value, max)}</span>
  {/if}
</div>

<style>
  .field { position: relative; display: flex; flex-direction: column; gap: 4px; padding: 10px 14px; }
  .k-input { width: 100%; }
  .box { height: auto; min-height: 88px; padding: 10px 12px; line-height: 1.45; resize: vertical; font-family: inherit; }
  .mono { font-family: var(--font-mono); font-size: var(--fs-sm); }
  .k-input:disabled { opacity: 0.7; }
  .count { align-self: flex-end; font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--ink-muted); }
  .count.over { color: var(--boundary); }
</style>

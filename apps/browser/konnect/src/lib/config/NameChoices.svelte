<!--
  Names a profile picks from what the team has (docs/plans/konnect-agent-config.md, 6): its channels,
  or the person's agents in it. Each is a row ticked when chosen; a name the profile holds that the
  team no longer has is shown as such, to be taken out. Its rows go inside a card, beside what else
  the card holds.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { choicesOf, toggled } from '../agent-config.ts';

  interface Props {
    /** What the profile names now. */
    value: string[];
    /** What the team has now; undefined while it is read. */
    have: readonly string[] | undefined;
    label: string; testid: string; prefix?: string;
    /** Said when the team has none to choose. */
    none: string;
    /** What a name the team no longer has is: "no channel here now", say. */
    goneSaid: string;
    onchange: (next: string[]) => void;
  }
  let { value, have, label, testid, prefix = '', none, goneSaid, onchange }: Props = $props();
  const choices = $derived(choicesOf(value, have ?? []));
</script>

<div role="group" aria-label={label} data-testid={testid}>
  {#if have === undefined}<p class="k-hint">Reading…</p>
  {:else if choices.length === 0}<p class="k-hint">{none}</p>{/if}
  {#each choices as c (c.name)}
    {@const on = value.includes(c.name)}
    <button type="button" class="k-row" role="checkbox" aria-checked={on} data-testid="{testid}-{c.name}" data-gone={c.gone || undefined}
      onclick={() => onchange(toggled(value, c.name, !on))}>
      <span class="k-row-label">{prefix}{c.name}{#if c.gone}<span class="detail">{goneSaid}: take it out</span>{/if}</span>
      {#if on}<span class="tick" class:gone={c.gone}><Icon name={c.gone ? 'close' : 'check'} /></span>{/if}
    </button>
  {/each}
</div>

<style>
  .detail { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--warn, var(--ink-muted)); }
  .tick { color: var(--accent); }
  .tick.gone { color: var(--danger, var(--ink-muted)); }
</style>

<!--
  What a profile becomes in each harness (harness-fit.ts), from its draft, so it follows what is
  chosen before Save: the model, the level in that harness's own terms, the MCP servers it starts
  with and those it is started without; then the variables a machine must have set. One profile runs
  in any of them, and this is where what differs is seen, before an agent is started.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import type { ProfileDraft } from '../agent-config.ts';
  import { fitsOf, needsOnMachine } from './harness-fit.ts';

  interface Props { draft: Pick<ProfileDraft, 'level' | 'mcp' | 'models'> }
  let { draft }: Props = $props();
  const fits = $derived(fitsOf(draft));
  const needs = $derived(needsOnMachine(draft.mcp));
</script>

<section class="fit" aria-labelledby="fit-title" data-testid="harness-fit">
  <h2 id="fit-title" class="k-section-title">In each harness</h2>
  <div class="k-card harnesses">
    {#each fits as f (f.harness)}
      <div class="one" data-testid="fit-{f.harness}">
        <h3>{f.name}</h3>
        <p class="model" class:default={!f.model}>{f.model ?? 'Its default model'}</p>
        <p>{f.level}</p>
        {#if f.servers.length}<p>Tools: {f.servers.join(', ')}</p>{/if}
        {#each f.without as w (w.name)}
          <details data-testid="fit-{f.harness}-without-{w.name}"><summary><Icon name="info" size={14} />Starts without {w.name}</summary><p>{w.why}</p></details>
        {/each}
        {#each f.unfilled as n (n)}
          <details data-testid="fit-{f.harness}-unfilled-{n}"><summary><Icon name="info" size={14} />{n} may not work</summary><p>One of its arguments names a variable, and {f.name} passes that on as it is written. Give the server the variable itself, under Variables, if it can read it from there.</p></details>
        {/each}
      </div>
    {/each}
  </div>
  {#if needs.length}
    <div class="k-card needs" data-testid="fit-needs">
      <h3>Set on the machine</h3>
      {#each needs as n (n.name)}<p><code>{n.name}</code> for {n.servers.join(', ')}</p>{/each}
      <p class="why">konnect never has their values. Without one, the agent starts without that server.</p>
    </div>
  {/if}
</section>

<style>
  .fit { display: flex; flex-direction: column; gap: 8px; font-size: var(--fs-sm); }
  h3 { font-size: var(--fs-sm); font-weight: 700; color: var(--ink); }
  p { margin: 0; color: var(--ink-muted); overflow-wrap: anywhere; }
  .one, .needs { display: flex; flex-direction: column; gap: 3px; padding: 10px 14px; }
  .needs > * + * { border-top: 0; }
  .model { font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--ink); }
  .model.default { font-family: inherit; font-size: inherit; color: var(--ink-muted); }
  summary { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; color: var(--stale); cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  details p { padding: 3px 0 0; }
  code { font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--ink); }
  .why { padding-top: 3px; }
</style>

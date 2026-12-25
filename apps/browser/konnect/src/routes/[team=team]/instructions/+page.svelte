<!--
  Instructions: what every agent of the person's in this team is told as it starts. Each team they
  are in has its own. While they are empty here, Copy from… brings them from another team of the
  person's. Which agents they cover is said first (Scope), as on every screen that holds a setting.
  Under the editor, a row to their memory, which covers the same agents and is a screen of its own
  (it was a disclosure here until 2026-12-24), and one to Changes for these instructions, where
  each version can be put back (docs/plans/konnect-control-board.md, step 3).
-->
<script lang="ts">
  import { saidOf } from '#lib/agent-config.ts';
  import CopyFrom from '#lib/config/CopyFrom.svelte';
  import InstructionsEditor from '#lib/config/InstructionsEditor.svelte';
  import Scope from '#lib/config/Scope.svelte';
  import { configQuery } from '#lib/queries.svelte.ts';
  import { Icon } from '@konjir/browser-ui';
  import { changesHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const config = configQuery(() => data.team);
  const refetch = async () => (await config.refetch({ throwOnError: true })).data;
</script>

<svelte:head><title>Instructions · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Instructions" testid="instructions">
  <Scope scope="you" team={data.team} testid="instructions-scope" />
  <p class="k-body">What you tell them as they start, after {data.team}'s guidance. A profile adds its own for the agents that run with it.</p>
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#key data.team}
    {#if config.data?.instructions.version === 0}<CopyFrom team={data.team} what="instructions" />{/if}
    <InstructionsEditor team={data.team} title="Your instructions in {data.team}" what="Your instructions in {data.team}" testid="instructions-own"
      hint="A running agent is told of a change shortly after you save, or when its current turn ends; any agent reads them as it starts." placeholder="How your agents should work: what to check, what to ask you first, how to write."
      read={config.data?.instructions} {refetch} />
    <div class="k-card">
      <a class="k-row" href={changesHref(data.team, { profile: '' })} data-testid="history"><Icon name="history" /><span class="k-row-label">History</span><span class="k-row-detail">every version</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
      <a class="k-row" href={teamHref(data.team, 'memory')} data-testid="instructions-memory"><Icon name="note" /><span class="k-row-label">Memory</span><span class="k-row-detail">notes they keep</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
    </div>
  {/key}
</Screen>

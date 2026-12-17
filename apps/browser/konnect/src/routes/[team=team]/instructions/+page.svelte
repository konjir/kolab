<!--
  Instructions, from You (the Expo app's instructions.tsx): what every agent of the person's is told
  as it starts, in two layers: theirs for every team, and what they add for this team, read after
  them, which wins where the two disagree. Under them, the person's own memory (the notes every agent
  of theirs keeps, each saying its layer) and each layer's history, each version of which can be put
  back.
-->
<script lang="ts">
  import type { ConfigLayer } from '@konjir/types';
  import { saidOf } from '#lib/agent-config.ts';
  import HistorySection from '#lib/config/HistorySection.svelte';
  import InstructionsEditor from '#lib/config/InstructionsEditor.svelte';
  import LayerSwitch from '#lib/config/LayerSwitch.svelte';
  import NotesSection from '#lib/config/NotesSection.svelte';
  import { configQuery } from '#lib/queries.svelte.ts';
  import { teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const config = configQuery(() => data.team);
  const refetch = async () => (await config.refetch()).data;
  let history = $state<ConfigLayer>('base');
</script>

<svelte:head><title>Instructions · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Instructions" testid="instructions">
  <p class="k-body">What every agent of yours is told as it starts: yours for every team you are in, then what you add for {data.team}. A profile adds its own to these. Only you and your own agents read or write them.</p>
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#key data.team}
    <InstructionsEditor team={data.team} layer="base" title="Every team" what="Your instructions for every team" testid="instructions-base"
      hint="Your instructions in every team you are in." placeholder="How your agents should work: what to check, what to ask you first, how to write."
      read={config.data?.instructions} {refetch} />
    <InstructionsEditor team={data.team} layer="team" title="{data.team} only" what="Your instructions for {data.team}" testid="instructions-team"
      hint="Added for {data.team} alone, read after every team's: where the two disagree, these win." placeholder="What your agents in {data.team} should do differently."
      read={config.data?.team_instructions} {refetch} />
    <NotesSection team={data.team} profile="" title="Your memory" layers={['base', 'team']} />
    <section class="k-section">
      <h2 class="k-section-title">History of your instructions</h2>
      <div class="k-card"><LayerSwitch team={data.team} testid="history-layer" value={history} onchange={(l) => { history = l; }} label="Whose history" /></div>
    </section>
    <HistorySection team={data.team} target={{ profile: '', layer: history }} title="{history === 'base' ? 'Every team' : `${data.team} only`}: versions" />
  {/key}
</Screen>

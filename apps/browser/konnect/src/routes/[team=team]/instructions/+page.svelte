<!--
  Instructions, from You (the Expo app's instructions.tsx): what every agent of the person's in this
  team is told as it starts. Each team they are in has its own. Under them, the person's own memory
  (the notes every agent of theirs here keeps) and the history, each version of which can be put
  back.
-->
<script lang="ts">
  import { saidOf } from '#lib/agent-config.ts';
  import HistorySection from '#lib/config/HistorySection.svelte';
  import InstructionsEditor from '#lib/config/InstructionsEditor.svelte';
  import NotesSection from '#lib/config/NotesSection.svelte';
  import { configQuery } from '#lib/queries.svelte.ts';
  import { teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const config = configQuery(() => data.team);
  const refetch = async () => (await config.refetch()).data;
</script>

<svelte:head><title>Instructions · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Instructions" testid="instructions">
  <p class="k-body">What every agent of yours in {data.team} is told as it starts. A profile adds its own to these. Only you and your own agents read or write them.</p>
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#key data.team}
    <InstructionsEditor team={data.team} title="Your instructions in {data.team}" what="Your instructions in {data.team}" testid="instructions-own"
      hint="Your instructions in {data.team}." placeholder="How your agents should work: what to check, what to ask you first, how to write."
      read={config.data?.instructions} {refetch} />
    <NotesSection team={data.team} profile="" title="Your memory" />
    <HistorySection team={data.team} target={{ profile: '' }} title="History of your instructions" />
  {/key}
</Screen>

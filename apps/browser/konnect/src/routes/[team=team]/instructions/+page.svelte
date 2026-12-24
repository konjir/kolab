<!--
  Instructions: what every agent of the person's in this team is told as it starts. Each team they
  are in has its own. While they are empty here, Copy from… brings them from another team of the
  person's. Under the editor, the person's own memory (the notes every agent of theirs here keeps),
  a disclosure read when it opens, and one row to Changes for these instructions, where each
  version can be put back (docs/plans/konnect-control-board.md, step 3).
-->
<script lang="ts">
  import { saidOf } from '#lib/agent-config.ts';
  import CopyFrom from '#lib/config/CopyFrom.svelte';
  import InstructionsEditor from '#lib/config/InstructionsEditor.svelte';
  import NotesSection from '#lib/config/NotesSection.svelte';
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
  <p class="k-body">What every agent of yours in {data.team} is told as it starts. A profile adds its own to these. Only you and your own agents read or write them.</p>
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#key data.team}
    {#if config.data?.instructions.version === 0}<CopyFrom team={data.team} what="instructions" />{/if}
    <InstructionsEditor team={data.team} title="Your instructions in {data.team}" what="Your instructions in {data.team}" testid="instructions-own"
      hint="Your instructions in {data.team}." placeholder="How your agents should work: what to check, what to ask you first, how to write."
      read={config.data?.instructions} {refetch} />
    <section class="k-section">
      <NotesSection team={data.team} profile="" title="Your memory" />
      <div class="k-card">
        <a class="k-row" href={changesHref(data.team, { profile: '' })} data-testid="history"><Icon name="history" /><span class="k-row-label">History</span><span class="k-row-detail">every version</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
      </div>
    </section>
  {/key}
</Screen>

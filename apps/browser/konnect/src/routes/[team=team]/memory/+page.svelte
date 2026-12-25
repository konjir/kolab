<!--
  Memory: the notes every agent of the person's in this team keeps between runs, which they and
  their agents both write. A screen of its own (Lee, 2026-12-24): it was a disclosure under
  Instructions, behind that screen's name, though the two are different things, one told to an agent
  and one kept by it. Both cover the same agents, all of the person's here, and say so the same way
  (Scope). A profile's own memory is on that profile's page, for the agents that run with it. Under
  the notes, one row to Changes, where every write to a note is kept and one removed is put back.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import NotesSection from '#lib/config/NotesSection.svelte';
  import Scope from '#lib/config/Scope.svelte';
  import { changesHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
</script>

<svelte:head><title>Memory · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Memory" testid="memory">
  <Scope scope="you" team={data.team} testid="memory-scope" />
  {#key data.team}<NotesSection team={data.team} profile="" title="Your memory in {data.team}" page />{/key}
  <div class="k-card">
    <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="memory-instructions"><Icon name="instructions" /><span class="k-row-label">Instructions</span><span class="k-row-detail">what they are told</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
    <a class="k-row" href={changesHref(data.team)} data-testid="changes-all"><Icon name="history" /><span class="k-row-label">Changes</span><span class="k-row-detail">every write</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
  </div>
</Screen>

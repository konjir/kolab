<!--
  Copy from another team (docs/plans/konnect-agent-config.md, 7): the person's own instructions, or
  one profile of theirs with its schedules, from another team they are in into this one, as a
  version here (konjir_copy_agent_config). Never memory, and never over what is here: the service
  refuses, and says so. Shown only to someone in another team; a profile they have here already is
  shown, and not offered.
-->
<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { otherTeams, saidOf } from '../agent-config.ts';
  import { myTeamsQuery, profilesQuery } from '../queries.svelte.ts';
  import { session } from '../session.svelte.ts';
  import Choice from './Choice.svelte';

  interface Props {
    team: string;
    /** Instructions, or a profile; `have` the profiles this team has already. */
    what: 'instructions' | 'profile';
    have?: readonly string[];
    oncopied?: (profile: string) => void;
  }
  let { team, what, have = [], oncopied }: Props = $props();

  const qc = useQueryClient();
  const teams = myTeamsQuery();
  const others = $derived(otherTeams(teams.data?.teams, team));
  let open = $state(false);
  let from = $state('');
  const theirs = profilesQuery(() => from, () => what === 'profile' && !!from);
  let busy = $state(false);
  let problem = $state<string>();
  let done = $state<string>();

  async function copy(profile?: string) {
    if (busy || !from) return;
    busy = true; problem = undefined; done = undefined;
    try {
      const r = await (await session.api(team)).copyAgentConfig(from, profile);
      done = profile ? `Copied profile ${profile} from ${r.copied_from}.` : `Copied your instructions from ${r.copied_from}.`;
      await qc.invalidateQueries({ queryKey: keys.config(team) });
      oncopied?.(profile ?? '');
    } catch (e) { problem = saidOf(e); } finally { busy = false; }
  }
</script>

{#if others.length}
  {#if !open}
    <div class="k-card">
      <button type="button" class="k-row" data-testid="copy-from-open" onclick={() => { open = true; }}>
        <Icon name="copy" /><span class="k-row-label">Copy from…<span class="sub">{what === 'profile' ? 'A profile of yours in another team' : 'Your instructions in another team'}</span></span>
      </button>
    </div>
  {:else}
    <p class="k-body small">A copy is a version here, and changes alone after: nothing links it to the team it came from. Memory isn't copied.</p>
    <div class="k-card" role="radiogroup" aria-label="The team to copy from" data-testid="copy-from-team">
      {#each others as t (t)}<Choice testid="copy-from-team-{t}" label={t} chosen={from === t} disabled={busy} onchoose={() => { from = t; problem = undefined; done = undefined; }} />{/each}
    </div>
    {#if from && what === 'instructions'}
      <div class="k-card">
        <button type="button" class="k-row" data-testid="copy-from-go" disabled={busy} onclick={() => copy()}>
          <Icon name="copy" /><span class="k-row-label">{busy ? 'Copying…' : `Copy your instructions from ${from}`}</span>
        </button>
      </div>
    {:else if from}
      <div class="k-card" data-testid="copy-from-profiles">
        {#if theirs.isPending}<p class="k-hint">Reading…</p>{/if}
        {#if theirs.error}<p class="k-problem" role="alert">{saidOf(theirs.error)}</p>{/if}
        {#if theirs.data?.length === 0}<p class="k-hint">You have no profiles in {from}.</p>{/if}
        {#each theirs.data ?? [] as p (p.name)}
          {@const here = have.includes(p.name)}
          <button type="button" class="k-row" data-testid="copy-from-profile-{p.name}" disabled={busy || here} onclick={() => copy(p.name)}>
            <Icon name="profiles" /><span class="k-row-label">{p.name}<span class="sub">{here ? `You have a profile ${p.name} in ${team} already` : p.purpose || `Copy it into ${team}`}</span></span>
          </button>
        {/each}
      </div>
    {/if}
    {#if done}<p class="k-body small" data-testid="copy-from-done">{done}</p>{/if}
    {#if problem}<p class="k-problem" role="alert" data-testid="copy-from-problem">{problem}</p>{/if}
  {/if}
{/if}

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .small { font-size: var(--fs-sm); color: var(--ink-muted); }
  .k-row:disabled { cursor: default; opacity: 0.6; }
</style>

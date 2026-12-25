<!--
  A team's guidance (docs/plans/konnect-control-board.md, step 5): one text a team, told to every
  agent in it, whoever owns the agent, after konnect's own words and before its owner's
  instructions. The team's owner writes it here, in the editor the person's instructions have
  (a save names the version read; a stale one says so and reloads: an organization's team has
  several owners, so another of them may have written it); everyone else reads it, with
  who wrote it last and when. Who it covers and who writes it is said first (Scope), in the words
  every screen that holds a setting says its reach in. Empty text clears it. It is read with the person's own instructions
  (konjir_read_agent_config), so the screen asks for nothing Instructions hasn't.
-->
<script lang="ts">
  import { keys } from '@konjir/konnect-client/query';
  import { NO_TEAM_GUIDANCE, type AgentConfig } from '@konjir/types';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { saidOf, whenOf } from '#lib/agent-config.ts';
  import InstructionsEditor from '#lib/config/InstructionsEditor.svelte';
  import Scope from '#lib/config/Scope.svelte';
  import { displayName } from '#lib/names.ts';
  import { configQuery, membersQuery, myTeamsQuery } from '#lib/queries.svelte.ts';
  import { teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const qc = useQueryClient();
  const config = configQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const mine = myTeamsQuery();
  const all = $derived(members.data?.members ?? []);
  // Whether the person owns the team, as People finds it: konnect says so of its owner's entry, and of the person's own teams.
  const owns = $derived(!!all.find((m) => m.you)?.owns_team || !!mine.data?.teams.find((t) => t.team === data.team)?.owner);
  const owner = $derived(all.find((m) => m.owns_team)?.actor);
  /**
   * Not until both are read is someone known not to own it: an organization's team has no owner's
   * entry among its people, and its owners are told so by their own teams alone. Teams that
   * can't be read leave the people's answer to say it.
   */
  const known = $derived(owns || (!!members.data && (!!mine.data || mine.isError)));
  // An answer the app kept from before the guidance has none: nothing, at version 0.
  const guidance = $derived(config.data && (config.data.guidance ?? NO_TEAM_GUIDANCE));
  const by = (actor: string) => (all.find((m) => m.you)?.actor === actor ? 'you' : displayName(actor, all));
  const set = $derived(guidance?.set_by ? `${guidance.text ? 'Written' : 'Cleared'} by ${by(guidance.set_by)}, ${whenOf(guidance.set_at ?? undefined)}.` : undefined);

  /** Writes it over the version read, and keeps the answer in what the app has read of the team. */
  async function save(text: string, version: number) {
    const team = data.team;
    const { guidance: kept } = await (await session.api(team)).setTeamGuidance(text, version);
    qc.setQueryData<AgentConfig>(keys.config(team, 'read', ''), (was) => was && { ...was, guidance: kept });
    void qc.invalidateQueries({ queryKey: keys.config(team) });
    return kept;
  }
  /** Reads it again, for the editor to take in place of a draft that was refused. */
  const refetch = async () => {
    const c = (await config.refetch({ throwOnError: true })).data;
    return c && { instructions: c.guidance ?? NO_TEAM_GUIDANCE };
  };
</script>

<svelte:head><title>Guidance · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'agents')} title="Guidance" testid="guidance">
  <Scope scope="team" team={data.team} owner={known ? (owns ? true : owner) : undefined} testid="guidance-scope" />
  <p class="k-body">How work is done in {data.team}, told to each agent as it starts: after konnect's own words and before its owner's instructions. It permits nothing an agent's owner hasn't, and where the two disagree an agent follows its owner's.</p>
  {#if config.error}<p class="k-problem" role="alert">{saidOf(config.error)}</p>{/if}
  {#key data.team}
    {#if !guidance || !known}
      {#if !config.error}<p class="k-hint">Reading…</p>{/if}
    {:else if owns}
      <InstructionsEditor team={data.team} title="{data.team}'s guidance" what="{data.team}'s guidance" testid="guidance-edit"
        hint="Save it empty to clear it. A running agent reads a change soon after its next message, and any agent at its next start."
        placeholder="How work is done in {data.team}: where things are kept, what to check before saying something is done, how to write."
        who={owner ? 'you wrote to it somewhere else' : 'you or another owner wrote to it'}
        read={guidance} {refetch} {save} />
      {#if set}<p class="k-body set" data-testid="guidance-set">{set}</p>{/if}
    {:else}
      <section class="k-section">
        <h2 class="k-section-title">{data.team}'s guidance</h2>
        {#if guidance.text}
          <div class="k-card"><p class="k-hint held" data-testid="guidance-read">{guidance.text}</p></div>
        {:else}
          <p class="k-hint" data-testid="guidance-none">{data.team} has no guidance{guidance.set_by ? ' now' : ' yet'}: its agents are told konnect's own words, and their owners' instructions.</p>
        {/if}
        {#if set || guidance.version}<p class="k-body set" data-testid="guidance-set">{set ?? ''}{guidance.version ? ` Version ${guidance.version}.` : ''}</p>{/if}
      </section>
    {/if}
  {/key}
</Screen>

<style>
  .held { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink); }
  .set { font-size: var(--fs-sm); }
</style>

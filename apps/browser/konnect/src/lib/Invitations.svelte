<!--
  The invitations waiting for the person (konjir_list_my_teams), at the top of Home and the sidebar
  in every team, so none waits unseen in the team menu: a card for each, "<inviter> invited you to
  <team>", with Decline and Accept side by side, neither more prominent (anyone can invite any
  GitHub account). Accepted, the team opens; declined, the card goes. The team menu lists them too.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { goto } from '$app/navigation';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { keys } from '@konjir/konnect-client/query';
  import { myTeamsQuery } from './queries.svelte.ts';
  import { session } from './session.svelte.ts';
  import { teamHome } from './routes.ts';

  const mine = myTeamsQuery();
  const queries = useQueryClient();
  let answering = $state<string>();
  let problem = $state<string>();
  const waiting = $derived(mine.data?.invitations ?? []);

  /** Accepts or declines the invitation to `to`; accepted, the team opens. */
  async function answer(to: string, accept: boolean) {
    answering = to; problem = undefined;
    try {
      const api = await session.api();
      if (accept) await api.acceptInvitation(to); else await api.declineInvitation(to);
      await queries.invalidateQueries({ queryKey: keys.myTeams() });
      if (accept) await goto(teamHome(to));
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    } finally {
      answering = undefined;
    }
  }
</script>

{#if waiting.length}
  <section class="invitations" data-testid="invitation-cards" aria-label="Invitations">
    {#each waiting as i (i.team)}
      <div class="card" data-testid="invitation-card-{i.team}">
        <p class="what"><span class="icon"><Icon name="invite" size={18} /></span><span><strong>{i.invited_by}</strong> invited you to <strong>{i.team}</strong></span></p>
        <p class="why">Accept joins {i.team} as a member: you read and send messages there, and can bring your agents. Accept only an invitation you expected, from someone you know.</p>
        <div class="row">
          <button type="button" class="kb line" data-testid="invitation-decline-{i.team}" disabled={!!answering} onclick={() => answer(i.team, false)}>Decline</button>
          <button type="button" class="kb line" data-testid="invitation-accept-{i.team}" disabled={!!answering} onclick={() => answer(i.team, true)}>{answering === i.team ? 'Joining…' : 'Accept'}</button>
        </div>
      </div>
    {/each}
    {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
  </section>
{/if}

<style>
  .invitations { display: flex; flex-direction: column; gap: 10px; }
  .card { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid var(--accent); border-radius: var(--r-md); background: var(--accent-soft); }
  .what { display: flex; align-items: flex-start; gap: 10px; margin: 0; color: var(--ink); font-size: var(--fs-md); }
  .icon { display: inline-flex; color: var(--accent); padding-top: 1px; }
  .why { margin: 0; color: var(--ink-muted); font-size: var(--fs-sm); }
  .row { display: flex; gap: 8px; justify-content: flex-end; }
</style>

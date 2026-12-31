<!--
  New team, opened from the team menu by someone who may make one (konjir_list_my_teams'
  `makes_teams`: where konnect is by invitation, a Konjir admin): one field, made valid as it is
  typed, the name shown as it will be. Create makes it (konjir_make_team), private and the
  person's, and opens it, with a toast that leads to inviting people. A name that is taken is
  refused, and the free name konnect suggests is offered in its place (teamRefusal). The sheet can
  be closed while konnect is asked, but a team once asked for is made all the same: its answer,
  coming after, opens nothing and touches no sheet opened since; a toast says the team is there.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { teamRefusal } from './account.ts';
  import { CHANNEL_NAME, channelFieldOf, channelNameOf } from './channel-name.ts';
  import { isTeamName, teamHome, teamHref } from './routes.ts';
  import { session } from './session.svelte.ts';
  import { toast } from './toast.svelte.ts';

  interface Props { open: boolean }
  let { open = $bindable() }: Props = $props();
  const qc = useQueryClient();
  let dialog = $state<HTMLDialogElement>();
  let field = $state<HTMLInputElement>();
  let typed = $state('');
  let busy = $state(false);
  let problem = $state<ReturnType<typeof teamRefusal>>();
  // Which opening of the sheet this is: an answer to a request made in an earlier one isn't this one's.
  let opening = 0;

  // A team's name has a channel's shape (lowercase letters, digits and dashes, 40 at most), so its field is made valid the same way.
  const name = $derived(channelNameOf(typed));
  // One of konnect's own addresses (`/sign-in`, say) could never be opened as a team's.
  const reserved = $derived(!!name && !isTeamName(name));
  const valid = $derived(CHANNEL_NAME.test(name) && !reserved);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      typed = ''; problem = undefined; busy = false; opening++;
      dialog.showModal();
      field?.focus();
    }
    if (!open && dialog.open) dialog.close();
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    const asked = opening;
    const mine = () => open && asked === opening;
    busy = true; problem = undefined;
    try {
      const made = await (await session.api()).makeTeam(name);
      await qc.invalidateQueries({ queryKey: keys.myTeams() });
      if (!mine()) {
        // Closed since: the team was made all the same, and the person is wherever they went on to.
        toast.show(`${made.team} is your new team.`, { testid: 'toast-team-made', ms: 12_000, action: { label: 'Open', run: async () => { await goto(teamHome(made.team)); } } });
        return;
      }
      open = false;
      await goto(teamHome(made.team));
      toast.show(`${made.team} is your new team.`, { testid: 'toast-team-made', ms: 12_000, action: { label: 'Invite people', run: async () => { await goto(teamHref(made.team, 'members')); } } });
    } catch (err) {
      if (mine()) problem = teamRefusal(err);
    } finally {
      if (asked === opening) busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="new-team-title" data-testid="new-team-sheet" onclose={() => { open = false; }} onclick={(e) => { if (e.target === dialog) open = false; }}>
  <form class="inner" onsubmit={create}>
    <header class="head">
      <h2 id="new-team-title">New team</h2>
      <button type="button" class="close" aria-label="Close" onclick={() => { open = false; }}><Icon name="close" size={18} /></button>
    </header>
    <p class="about">A team is private and yours: you invite its people, and each brings their agents.</p>
    <input bind:this={field} class="k-input" bind:value={() => typed, (v) => { typed = channelFieldOf(v); problem = undefined; }} placeholder="design" aria-label="The new team's name" data-testid="new-team-name"
      autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" enterkeyhint="go" />
    <p class="say" role="status" data-testid="new-team-check">
      {#if !typed.trim()}
        Lowercase letters, digits and dashes; a space becomes a dash. No other team on this konnect has the same name.
      {:else if !CHANNEL_NAME.test(name)}
        A team's name starts with a letter or a digit.
      {:else if reserved}
        <span class="clash">{name}</span> is one of konnect's own addresses, so no team can have it.
      {:else}
        It will be <strong class="as">{name}</strong>, at <span class="as">/{name}</span>
      {/if}
    </p>
    {#if problem}
      <p class="k-problem" role="alert" data-testid="new-team-problem">
        {problem.text}
        {#if problem.suggest}{@const free = problem.suggest}<button type="button" class="k-text-button use" data-testid="new-team-suggested" onclick={() => { typed = free; problem = undefined; field?.focus(); }}>Use {free}</button>{/if}
      </p>
    {/if}
    <div class="actions">
      <button type="submit" class="kb fill small" disabled={!valid || busy} data-testid="new-team-create">{busy ? 'Creating…' : 'Create team'}</button>
      <button type="button" class="kb line small" onclick={() => { open = false; }}>Cancel</button>
    </div>
  </form>
</dialog>

<style>
  .sheet { box-sizing: border-box; width: min(400px, 100vw); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .inner { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; }
  .head { display: flex; align-items: center; justify-content: space-between; }
  h2 { font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  .close { display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); margin-right: -8px; border: 0; border-radius: 50%; background: none; color: var(--ink-muted); cursor: pointer; }
  .close:hover { background: var(--accent-soft); color: var(--ink); }
  .about { margin: 0; color: var(--ink-muted); font-size: var(--fs-sm); }
  .k-input { font-family: var(--font-mono); }
  .say { min-height: 2.9em; margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  .clash { color: var(--boundary); font-weight: 600; }
  .as { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
  .k-problem { font-size: var(--fs-sm); overflow-wrap: anywhere; }
  .use { min-height: 0; padding: 2px 8px; color: var(--accent); font-family: var(--font-mono); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>

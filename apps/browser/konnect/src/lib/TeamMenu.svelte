<!--
  The team menu, opened from the team at the top of Home, as Slack's workspace menu (the Expo app's
  TeamSwitcher.tsx): the team shown and who you are in it, with this browser's theme, Predawn or
  Daybreak; its people and invitations, and its notification settings, below the person's
  invitations, first so none is missed, each accepted or declined here; then the person's teams
  (konjir_list_my_teams), each with its unread and mentions, the one shown ticked, and New team
  under them for someone who may make one (NewTeam.svelte); and, last, signing out, with the way
  to delete one's account (routes/delete-account). An owner has Deleted channels there too. On a desk it is a popover under the
  team's name (Escape or a click outside closes it); narrower, a sheet with Done.
-->
<script lang="ts">
  import { Icon, ThemeSwitch, theme } from '@konjir/browser-ui';
  import { THEME_NAMES } from '@konjir/brand';
  import type { MyTeam } from '@konjir/types';
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { keys } from '@konjir/konnect-client/query';
  import { desk } from './desk.svelte.ts';
  import NewTeam from './NewTeam.svelte';
  import { myTeamsQuery } from './queries.svelte.ts';
  import { session } from './session.svelte.ts';
  import { teamHome, teamHref } from './routes.ts';

  interface Props { team: string; actor?: string; open: boolean }
  let { team, actor, open = $bindable() }: Props = $props();
  const mine = myTeamsQuery();
  let dialog = $state<HTMLDialogElement>();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
  const order = (teams: readonly MyTeam[]) => [...teams].sort((a, b) => Number(b.team === team) - Number(a.team === team) || b.mentions - a.mentions || b.unread - a.unread || a.team.localeCompare(b.team));
  const tile = (name: string) => name.slice(0, 2).toUpperCase();
  const queries = useQueryClient();
  let answering = $state<string>();
  let problem = $state<string>();
  /** Accepts or declines the invitation to `to`; accepted, the team opens. */
  async function answer(to: string, accept: boolean) {
    answering = to; problem = undefined;
    try {
      const api = await session.api();
      if (accept) await api.acceptInvitation(to); else await api.declineInvitation(to);
      await queries.invalidateQueries({ queryKey: keys.myTeams() });
      if (accept) { open = false; await goto(teamHome(to)); }
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    } finally {
      answering = undefined;
    }
  }
  // New team is a dialog of its own: the menu closes for it.
  let making = $state(false);
  let leaving = $state(false);
  let leaveProblem = $state('');
  async function signOut() {
    leaving = true; leaveProblem = '';
    try { await session.signOut(); open = false; await goto('/'); } catch (e) { leaveProblem = e instanceof Error ? e.message : String(e); } finally { leaving = false; }
  }
</script>

<dialog bind:this={dialog} class="sheet" class:pop={desk.current} data-testid="team-switcher-sheet" aria-label="Teams" onclose={() => { open = false; }}
  onclick={(e) => { if (e.target === dialog) open = false; }}>
  <div class="inner">
    <div class="head" class:hidden={desk.current}>
      <button type="button" class="done" data-testid="team-menu-done" onclick={() => { open = false; }}>Done</button>
    </div>
    <div class="current">
      <span class="tile big">{tile(team)}</span>
      <div>
        <h2>{team}</h2>
        {#if actor}<p class="who">You're {actor}</p>{/if}
      </div>
    </div>
    <div class="k-card">
      <div class="k-row" data-testid="theme-row"><span class="k-row-label">Theme</span><span class="k-row-detail" data-testid="theme-name">{THEME_NAMES[theme.current]}</span><ThemeSwitch /></div>
    </div>
    {#if mine.data?.invitations.length}
      <section class="k-section">
        <h3 class="k-section-title">Invitations</h3>
        <div class="k-card">
          {#each mine.data.invitations as i (i.team)}
            <div class="k-row" data-testid="invitation-{i.team}">
              <Icon name="invite" /><span class="k-row-label">{i.invited_by} invited you to {i.team}</span>
              <button type="button" class="kb fill" data-testid="accept-{i.team}" disabled={!!answering} onclick={() => answer(i.team, true)}>{answering === i.team ? 'Joining…' : 'Accept'}</button>
              <button type="button" class="kb line" data-testid="decline-{i.team}" disabled={!!answering} onclick={() => answer(i.team, false)}>Decline</button>
            </div>
          {/each}
          {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
        </div>
      </section>
    {/if}
    <section class="k-section">
      <h3 class="k-section-title">{team}</h3>
      <div class="k-card">
        <a class="k-row" href={teamHref(team, 'members')} data-testid="team-members" onclick={() => { open = false; }}>
          <Icon name="team" /><span class="k-row-label">People and invitations</span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
        <a class="k-row" href={teamHref(team, 'notifications')} data-testid="notification-settings" onclick={() => { open = false; }}>
          <Icon name="notifications" /><span class="k-row-label">Notifications</span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
        <a class="k-row" href={teamHref(team, 'guidance')} data-testid="team-guidance" onclick={() => { open = false; }}>
          <Icon name="instructions" /><span class="k-row-label">Guidance for agents</span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
        {#if mine.data?.teams.find((t) => t.team === team)?.owner}
          <a class="k-row" href={teamHref(team, 'deleted-channels')} data-testid="deleted-channels-link" onclick={() => { open = false; }}>
            <Icon name="delete" /><span class="k-row-label">Deleted channels</span><span class="chev"><Icon name="chevron" size={16} /></span>
          </a>
        {/if}
      </div>
    </section>
    <section class="k-section">
      <h3 class="k-section-title">Switch teams</h3>
      <div class="k-card">
        {#if mine.isPending}<p class="k-hint">Reading…</p>{/if}
        {#if mine.error}<p class="k-hint">{mine.error.message}</p>{/if}
        {#each order(mine.data?.teams ?? []) as t (t.team)}
          {@const here = t.team === team}
          <a class="k-row team" href={teamHome(t.team)} data-testid="team-{t.team}" aria-current={here ? 'true' : undefined} onclick={() => { open = false; }}
            aria-label="{t.team}{here ? ', current' : ''}{t.unread ? `, ${t.unread}${t.unread_more ? '+' : ''} unread` : ''}{t.mentions ? `, ${t.mentions} mentions` : ''}">
            <span class="tile" class:here>{tile(t.team)}{#if !here && t.unread > 0 && !t.mentions}<span class="dot"></span>{/if}</span>
            <span class="k-row-label" class:bold={t.unread > 0}>{t.team}</span>
            {#if t.mentions > 0 && !here}<span class="count">{t.mentions}{t.mentions_more ? '+' : ''}</span>{/if}
            {#if here}<span class="tick"><Icon name="check" /></span>{/if}
          </a>
        {/each}
        {#if mine.data?.makes_teams}
          <button type="button" class="k-row" data-testid="new-team" onclick={async () => { open = false; await tick(); making = true; }}>
            <Icon name="add" /><span class="k-row-label">New team</span>
          </button>
        {/if}
      </div>
    </section>
    {#if session.me}
      <div class="leave">
        <button type="button" class="kb line" onclick={signOut} disabled={leaving} data-testid="sign-out">{leaving ? 'Signing out…' : 'Sign out'}</button>
        <p class="k-body small">Signs you out of konnect in this browser, and stops its notifications.</p>
        {#if leaveProblem}<p class="k-problem" role="alert">{leaveProblem}</p>{/if}
        <a class="k-text-button delete" href="/delete-account" data-testid="delete-account-link" onclick={() => { open = false; }}>Delete account…</a>
      </div>
    {/if}
  </div>
</dialog>
<NewTeam bind:open={making} />

<style>
  .sheet { box-sizing: border-box; width: min(440px, 100vw); max-height: min(720px, calc(100dvh - 32px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .sheet.pop { position: fixed; inset: 64px auto auto 12px; width: 340px; max-height: calc(100dvh - 88px); margin: 0; border-radius: var(--r-md); box-shadow: 0 12px 36px rgba(0, 0, 0, 0.3); }
  .sheet.pop::backdrop { background: transparent; }
  .pop .inner { gap: 14px; padding: 14px; }
  .pop h2 { font-size: var(--fs-xl); }
  .inner { display: flex; flex-direction: column; gap: 18px; padding: 16px; }
  .head { display: flex; }
  .head.hidden { display: none; }
  .done { min-height: var(--tap); padding: 0 4px; border: 0; background: none; color: var(--accent); font-weight: 600; font-size: var(--fs-md); cursor: pointer; }
  .current { display: flex; align-items: center; gap: 14px; }
  h2 { font-family: var(--font-display); font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -0.01em; }
  .who { margin: 0; color: var(--ink-muted); font-size: var(--fs-sm); }
  .tile { position: relative; display: inline-flex; align-items: center; justify-content: center; flex: none; width: 36px; height: 36px; border-radius: var(--r-md); background: var(--surface-sunken); color: var(--ink); font-weight: 700; font-size: var(--fs-sm); }
  .tile.here, .tile.big { background: var(--accent); color: var(--on-accent); }
  .tile.big { width: 52px; height: 52px; font-size: var(--fs-xl); }
  .dot { position: absolute; right: -3px; top: -3px; width: 12px; height: 12px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface-raised); background: var(--ink); }
  .bold { font-weight: 700; }
  .count { min-width: 22px; height: 22px; padding: 0 6px; box-sizing: border-box; border-radius: var(--r-full); background: var(--boundary); color: var(--on-accent); font-size: var(--fs-xs); font-weight: 700; display: inline-flex; align-items: center; justify-content: center; }
  .tick { color: var(--accent); }
  .leave { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
  .small { margin: 0; font-size: var(--fs-sm); }
  .delete { align-self: center; text-decoration: none; }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; max-height: 92dvh; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>

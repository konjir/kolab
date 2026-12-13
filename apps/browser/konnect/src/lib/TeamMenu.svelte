<!--
  The team menu, opened from the team at the top of Home, as Slack's workspace menu (the Expo app's
  TeamSwitcher.tsx): the team shown and who you are in it, what notifies you from it and its
  settings (Kolab's pages); then the person's teams (konjir_list_my_teams), each with its unread and
  mentions, the one shown ticked; and their invitations, which Kolab's sign-in page accepts.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import type { MyTeam } from '@konjir/types';
  import { myTeamsQuery } from './queries.svelte.ts';
  import { teamHome, teamHref } from './routes.ts';
  import { kolab } from './session.svelte.ts';

  interface Props { team: string; actor?: string; role?: string; open: boolean }
  let { team, actor, role, open = $bindable() }: Props = $props();
  const mine = myTeamsQuery();
  let dialog = $state<HTMLDialogElement>();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
  const order = (teams: readonly MyTeam[]) => [...teams].sort((a, b) => Number(b.kolab === team) - Number(a.kolab === team) || b.mentions - a.mentions || b.unread - a.unread || a.kolab.localeCompare(b.kolab));
  const tile = (name: string) => name.slice(0, 2).toUpperCase();
</script>

<dialog bind:this={dialog} class="sheet" data-testid="team-switcher-sheet" aria-label="Teams" onclose={() => { open = false; }}
  onclick={(e) => { if (e.target === dialog) open = false; }}>
  <div class="inner">
    <div class="head">
      <button type="button" class="done" data-testid="team-menu-done" onclick={() => { open = false; }}>Done</button>
    </div>
    <div class="current">
      <span class="tile big">{tile(team)}</span>
      <div>
        <h2>{team}</h2>
        {#if actor}<p class="role">You're {actor}{role ? `, ${role}` : ''}</p>{/if}
      </div>
    </div>
    <section class="k-section">
      <h3 class="k-section-title">{team}</h3>
      <div class="k-card">
        <a class="k-row" href={teamHref(team, 'notifications')} data-testid="notification-settings" onclick={() => { open = false; }}>
          <Icon name="notifications" /><span class="k-row-label">Notifications</span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
        {#if kolab}
          <a class="k-row" href="{kolab}/" data-testid="team-settings" data-sveltekit-reload>
            <Icon name="settings" /><span class="k-row-label">People, invitations and access</span><span class="k-row-detail">in Kolab</span><span class="chev"><Icon name="open" size={16} /></span>
          </a>
        {/if}
      </div>
    </section>
    <section class="k-section">
      <h3 class="k-section-title">Switch teams</h3>
      <div class="k-card">
        {#if mine.isPending}<p class="k-hint">Reading…</p>{/if}
        {#if mine.error}<p class="k-hint">{mine.error.message}</p>{/if}
        {#each order(mine.data?.teams ?? []) as t (t.kolab)}
          {@const here = t.kolab === team}
          <a class="k-row team" href={teamHome(t.kolab)} data-testid="team-{t.kolab}" aria-current={here ? 'true' : undefined} onclick={() => { open = false; }}
            aria-label="{t.kolab}{here ? ', current' : ''}{t.unread ? `, ${t.unread}${t.unread_more ? '+' : ''} unread` : ''}{t.mentions ? `, ${t.mentions} mentions` : ''}">
            <span class="tile" class:here>{tile(t.kolab)}{#if !here && t.unread > 0 && !t.mentions}<span class="dot"></span>{/if}</span>
            <span class="k-row-label" class:bold={t.unread > 0}>{t.kolab}</span>
            {#if t.mentions > 0 && !here}<span class="count">{t.mentions}{t.mentions_more ? '+' : ''}</span>{/if}
            {#if here}<span class="tick"><Icon name="check" /></span>{/if}
          </a>
        {/each}
      </div>
    </section>
    {#if mine.data?.invitations.length}
      <section class="k-section">
        <h3 class="k-section-title">Invitations</h3>
        <div class="k-card">
          {#each mine.data.invitations as i (i.kolab)}
            <a class="k-row" href="{kolab}/" data-sveltekit-reload data-testid="invitation-{i.kolab}">
              <Icon name="invite" /><span class="k-row-label">{i.kolab} <span class="from">from {i.invited_by}</span></span><span class="k-row-detail">Answer in Kolab</span>
            </a>
          {/each}
        </div>
      </section>
    {/if}
  </div>
</dialog>

<style>
  .sheet { box-sizing: border-box; width: min(440px, 100vw); max-height: min(720px, calc(100dvh - 32px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .inner { display: flex; flex-direction: column; gap: 18px; padding: 16px; }
  .head { display: flex; }
  .done { padding: 4px 0; border: 0; background: none; color: var(--accent); font-weight: 600; font-size: 16px; cursor: pointer; }
  .current { display: flex; align-items: center; gap: 14px; }
  h2 { font-size: 28px; font-weight: 700; }
  .role { margin: 0; color: var(--ink-muted); font-size: 14px; }
  .tile { position: relative; display: inline-flex; align-items: center; justify-content: center; flex: none; width: 36px; height: 36px; border-radius: var(--r-md); background: var(--surface-sunken); color: var(--ink); font-weight: 700; font-size: 13px; }
  .tile.here, .tile.big { background: var(--accent); color: var(--on-accent); }
  .tile.big { width: 52px; height: 52px; font-size: 20px; }
  .dot { position: absolute; right: -3px; top: -3px; width: 12px; height: 12px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface-raised); background: var(--ink); }
  .bold { font-weight: 700; }
  .count { min-width: 22px; height: 22px; padding: 0 6px; box-sizing: border-box; border-radius: 11px; background: var(--boundary); color: var(--on-accent); font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; }
  .tick { color: var(--accent); }
  .from { color: var(--ink-muted); font-weight: 400; }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; max-height: 92dvh; margin: auto 0 0; border-radius: 14px 14px 0 0; border-bottom: 0; }
  }
</style>

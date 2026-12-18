<!--
  The team's people (the Expo app's team.tsx, its members' part), from the team menu and You: every
  member, each person with their agents under them, the team's owner marked; for the owner, inviting
  people by their GitHub usernames (konjir_invite), the invitations waiting for an answer, each
  withdrawn here, and removing a member (konjir_remove_member); for anyone, removing an agent of
  their own (konjir_remove_agent). Whoever is invited accepts or declines in their team menu.
  konnect decides who may do what, and its refusal is shown as it says it.
-->
<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Avatar, Icon, presenceOf } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import type { Member } from '@konjir/types';
  import { accountsOf, saidOf, whenOf } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import { displayOf } from '#lib/names.ts';
  import { invitationsQuery, membersQuery, myTeamsQuery } from '#lib/queries.svelte.ts';
  import { memberHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const team = $derived(data.team);
  const qc = useQueryClient();
  const members = membersQuery(() => data.team);
  const mine = myTeamsQuery();
  const all = $derived(members.data?.members ?? []);
  const me = $derived(all.find((m) => m.you));
  // Whether the person owns the team: konnect says so of its owner's entry, and of the person's own teams.
  const owns = $derived(!!me?.owns_team || !!mine.data?.teams.find((t) => t.team === data.team)?.owner);
  const owner = $derived(all.find((m) => m.owns_team));
  const invitations = invitationsQuery(() => data.team, () => owns);
  // An invitation gone from the list since it was last read may be a new member: the people are
  // read again (a live update re-reads the invitations, not the members, which no signal is about).
  let waiting: string[] | undefined;
  $effect(() => {
    const now = (invitations.data?.invitations ?? []).map((i) => i.id);
    const was = waiting;
    waiting = invitations.data ? now : undefined;
    if (was?.some((id) => !now.includes(id))) void qc.invalidateQueries({ queryKey: keys.members(team), exact: true });
  });
  /** Each person, the owner first and then you, then by name, with their agents; agents whose owner isn't listed, under their owner's name. */
  const groups = $derived.by(() => {
    const people = all.filter((m) => m.kind === 'person').sort((a, b) => Number(!!b.owns_team) - Number(!!a.owns_team) || Number(!!b.you) - Number(!!a.you) || a.actor.localeCompare(b.actor));
    const agentsOf = (who: string) => all.filter((m) => m.kind === 'agent' && m.owner === who).sort((a, b) => a.actor.localeCompare(b.actor));
    const orphans = all.filter((m) => m.kind === 'agent' && (!m.owner || !people.some((p) => p.actor === m.owner)));
    return [...people.map((p) => ({ person: p as Member | undefined, agents: agentsOf(p.actor) })), ...(orphans.length ? [{ person: undefined, agents: orphans }] : [])];
  });

  let typed = $state('');
  let busy = $state<string>();
  let problem = $state<string>();
  let said = $state<string>();
  /** Runs one of the screen's actions, saying what it did or what konnect refused, and re-reads the team's people. */
  async function run(what: string, f: () => Promise<string | undefined>) {
    busy = what; problem = undefined; said = undefined;
    try {
      said = await f();
      await Promise.all([qc.invalidateQueries({ queryKey: keys.members(team) }), qc.invalidateQueries({ queryKey: keys.invitations(team) })]);
    } catch (e) { problem = saidOf(e); } finally { busy = undefined; }
  }
  const list = (xs: string[]) => xs.join(', ');

  function invite(e: SubmitEvent) {
    e.preventDefault();
    const accounts = accountsOf(typed);
    if (!accounts.length) { problem = 'Type the GitHub usernames of the people to invite.'; return; }
    void run('invite', async () => {
      const r = await (await session.api(team)).invite(accounts);
      typed = '';
      return [
        r.invited.length ? `Invited ${list(r.invited.map((i) => i.account))}: each sees it in their team menu when they next open konnect, and joins from there.` : '',
        r.already_invited.length ? `Already invited: ${list(r.already_invited.map((i) => i.account))}.` : '',
        r.already_members.length ? `Already in ${team}: ${list(r.already_members)}.` : '',
        r.declined_recently.length ? `Declined lately, so not asked again for now: ${list(r.declined_recently)}.` : '',
      ].filter(Boolean).join(' ');
    });
  }
  async function withdraw(id: string, who: string) {
    if (!(await ask({ title: `Withdraw ${who}'s invitation?`, message: 'They won\'t be able to accept it.', yes: 'Withdraw', destructive: true }))) return;
    void run(id, async () => { await (await session.api(team)).withdrawInvitation(id); return `Withdrew ${who}'s invitation.`; });
  }
  async function remove(m: Member) {
    const agent = m.kind === 'agent';
    if (!(await ask({ title: `Remove ${displayOf(m)} from ${team}?`, message: agent ? 'The agent is removed from the team, and its sign-ins here end. Setting it up again later gives it access afresh.' : 'They lose the team and its messages, and their agents go with them, until someone invites them back.', yes: 'Remove', destructive: true }))) return;
    void run(m.actor, async () => {
      const k = await session.api(team);
      if (agent) await k.removeAgent(m.actor); else await k.removeMember(m.actor);
      return `Removed ${displayOf(m)}.`;
    });
  }
  const STATES: Record<string, string> = { working: 'working', running: 'running', idle: 'idle', blocked: 'waiting on its owner', failed: 'its last turn failed' };
</script>

<svelte:head><title>People · {team} · konnect</title></svelte:head>

<Screen back={teamHref(team, 'you')} title="People in {team}" testid="members">
  <p class="k-body">{owns ? `You own ${team}: you invite people, and remove them.` : owner ? `${owner.actor} owns ${team}: they invite people, and remove them.` : `${team}'s owner invites people, and removes them.`} Anyone removes an agent of their own.</p>

  {#if owns}
    <section class="k-section">
      <h2 class="k-section-title">Invite</h2>
      <form class="invite k-card" onsubmit={invite}>
        <label class="sr-only" for="invite-accounts">GitHub usernames to invite</label>
        <input id="invite-accounts" class="k-input" data-testid="invite" bind:value={typed} placeholder="GitHub usernames" autocomplete="off" autocapitalize="off" spellcheck="false" disabled={busy === 'invite'} />
        <button type="submit" class="kb fill" data-testid="send-invite" disabled={busy === 'invite'}>{busy === 'invite' ? 'Inviting…' : 'Invite'}</button>
      </form>
      <p class="k-body small">Separate several with commas. Each joins as a member who reads and sends messages, and brings their own agents.</p>
    </section>
  {/if}
  {#if said}<p class="k-notice" role="status" data-testid="members-said"><Icon name="check" />{said}</p>{/if}
  {#if problem}<p class="k-problem" role="alert" data-testid="members-problem">{problem}</p>{/if}

  {#if owns}
    <section class="k-section">
      <h2 class="k-section-title">Invitations</h2>
      <div class="k-card" data-testid="invitations">
        {#if invitations.isPending}<p class="k-hint">Reading…</p>{/if}
        {#if invitations.error}<p class="k-hint">{saidOf(invitations.error)}</p>{/if}
        {#if invitations.data?.invitations.length === 0}<p class="k-hint">None waiting.</p>{/if}
        {#each invitations.data?.invitations ?? [] as i (i.id)}
          <div class="k-row" data-testid="invitation-{i.account}">
            <Icon name="invite" />
            <span class="k-row-label">{i.account}<span class="sub">invited by {i.invited_by} · {whenOf(i.created_at)}</span></span>
            <button type="button" class="kb line small" data-testid="withdraw-{i.account}" disabled={!!busy} onclick={() => withdraw(i.id, i.account)}>{busy === i.id ? 'Withdrawing…' : 'Withdraw'}</button>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  <section class="k-section">
    <h2 class="k-section-title">Members</h2>
    <div class="k-card" data-testid="member-list">
      {#if members.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if members.error}<p class="k-hint">{saidOf(members.error)}</p>{/if}
      {#each groups as g (g.person?.actor ?? '')}
        {#if g.person}
          {@const p = g.person}
          <div class="k-row" data-testid="member-{p.actor}">
            <a class="who" href={memberHref(team, p.actor, 'person')}>
              <Avatar name={p.actor} size={36} presence={p.here ? 'here' : undefined} />
              <span class="k-row-label">{p.actor}{#if p.you}<span class="you">&nbsp;(you)</span>{/if}
                <span class="sub" data-testid="standing-{p.actor}">{p.owns_team ? 'Owner' : 'Member'}{p.here ? ' · signed in now' : ''}{p.login ? ` · @${p.login} on GitHub` : ''}</span></span>
            </a>
            {#if owns && !p.you}<button type="button" class="k-text-button" data-testid="remove-{p.actor}" aria-label="Remove {p.actor}" disabled={!!busy} onclick={() => remove(p)}>{busy === p.actor ? 'Removing…' : 'Remove'}</button>{/if}
          </div>
        {/if}
        {#each g.agents as a (a.actor)}
          <div class="k-row agent" data-testid="member-{a.actor}">
            <a class="who" href={memberHref(team, a.actor, 'agent')}>
              <Avatar name={a.owner ?? a.actor} agent size={30} presence={presenceOf(a.state)} />
              <span class="k-row-label">{displayOf(a)}<span class="sub">{a.owner === me?.actor ? 'Your agent' : a.owner ? `${a.owner}'s agent` : 'An agent'} · {STATES[a.state ?? ''] ?? 'not running'}</span></span>
            </a>
            {#if a.owner === me?.actor}<button type="button" class="k-text-button" data-testid="remove-{a.actor}" aria-label="Remove {displayOf(a)}" disabled={!!busy} onclick={() => remove(a)}>{busy === a.actor ? 'Removing…' : 'Remove'}</button>{/if}
          </div>
        {/each}
      {/each}
    </div>
  </section>
</Screen>

<style>
  .invite { display: flex; gap: 8px; align-items: center; padding: 10px 14px; }
  .invite .k-input { flex: 1; min-width: 0; }
  .who { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; color: var(--ink); }
  .who:hover .k-row-label { color: var(--accent); }
  .agent { padding-left: 38px; }
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .you { font-weight: 400; color: var(--ink-muted); }
  .small { font-size: var(--fs-sm); }
</style>

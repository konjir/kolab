<!--
  Delete account (konjir_delete_my_account; "remove me, keep my words", Lee, 2026-11-23), reached
  from the team menu, under Sign out. It belongs to no team, so its address is one of the root's
  own (KONNECT_ROOT_ADDRESSES). The screen says what deleting does, and deletes once the person has
  typed their own name. Refused while something of theirs must be dealt with first, it lists each
  (a team of theirs with other people in it leads to its people); any other refusal is shown in
  konnect's words, as a person reads them (refusalOf). Deleted, nobody is signed in here (session.deleteAccount), and the screen says
  what went (session.deleted: the root layout draws its screens afresh when the cache changes
  hands, so nothing kept in this component would outlive the deletion). Once asked, the deletion
  can't be called back, so there is no leaving by Cancel while it is; someone who leaves another way
  is brought back here to read what happened (the root layout). A request that got no answer may
  have deleted the account all the same: the screen says so, and says so still once konnect ends
  the session (session.deletionUnsure), which is what a deletion does.
-->
<script lang="ts">
  import { AccountDeletionBlocked, KonnectRefused } from '@konjir/konnect-client';
  import { DELETED_ACCOUNT, type AccountDeletionBlocker } from '@konjir/types';
  import { blockerLine, deletedSummary, refusalOf } from '#lib/account.ts';
  import { goBack } from '#lib/back.ts';
  import { myTeamsQuery } from '#lib/queries.svelte.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';
  import Welcome from '#lib/Welcome.svelte';

  const mine = myTeamsQuery();
  const actor = $derived(session.me?.actor);
  const done = $derived(session.deleted);
  const teams = $derived(mine.data?.teams.map((t) => t.team) ?? []);
  let typed = $state('');
  let busy = $state(false);
  let problem = $state<string>();
  let blockers = $state<AccountDeletionBlocker[]>([]);
  const ready = $derived(!!actor && typed.trim().replace(/^@/, '') === actor && !busy);
  // The deleted screen replaces the button that held the focus: its heading takes it, so it is read out.
  let gone = $state<HTMLHeadingElement>();
  $effect(() => { if (gone) { gone.focus(); session.deletedSeen = true; } });

  async function remove(e: SubmitEvent) {
    e.preventDefault();
    if (!ready || !actor) return;
    busy = true; problem = undefined; blockers = [];
    try {
      await session.deleteAccount(typed.trim());
    } catch (err) {
      if (err instanceof AccountDeletionBlocked) blockers = err.blockers;
      else if (err instanceof KonnectRefused) problem = refusalOf(err);
      // No answer came: konnect may have deleted the account all the same, and then the next thing it says is that the session ended.
      else problem = `konnect didn't answer (${err instanceof Error ? err.message : String(err)}), so this may or may not have gone through. If konnect asks you to sign in again, your account was deleted.`;
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Delete account · konnect</title></svelte:head>

{#if done}
  <Welcome testid="account-deleted">
    <h1 class="gone" tabindex="-1" bind:this={gone}>Your account, {done.was}, is deleted.</h1>
    {#if deletedSummary(done)}<p class="small" data-testid="account-deleted-summary">{deletedSummary(done)}</p>{/if}
    <p class="small">What you wrote stays where you sent it, shown as from {DELETED_ACCOUNT}. Your GitHub account is no longer known to konnect: to come back you would be invited again, as someone new.</p>
    <a class="kb line" href="/" data-testid="account-deleted-done">Done</a>
  </Welcome>
{:else if session.me === null}
  <Welcome testid="delete-account-signed-out">
    {#if session.deletionUnsure}
      <p class="small" role="alert" data-testid="delete-account-unsure">konnect didn't answer when you asked it to delete your account, and nobody is signed in here now, which is what deleting does: your account was most likely deleted. Signing in would tell: konnect no longer knows a deleted account.</p>
      <a class="kb line" href="/sign-in?next=%2Fdelete-account">Sign in</a>
    {:else}
      <p class="small">Sign in to delete your konnect account.</p>
      <a class="kb fill" href="/sign-in?next=%2Fdelete-account">Sign in</a>
    {/if}
  </Welcome>
{:else if session.me}
  <div class="alone">
  <Screen back="/" title="Delete account" testid="delete-account">
    <p class="lead">This deletes your konnect account, <strong>{actor}</strong>, for good. It can't be undone.</p>
    <section class="k-section">
      <h2 class="k-section-title">What happens</h2>
      <ul class="what">
        <li>You leave every team you're in{teams.length ? `: ${teams.join(', ')}` : ''}. A team only you are in is erased, with everything in it, and an organization only you own is archived.</li>
        <li>Your agents are removed, and your instructions, agent profiles and memory go with them.</li>
        <li>You and your agents are signed out everywhere.</li>
        <li>What you and your agents wrote stays where it was sent, shown as from {DELETED_ACCOUNT}. Your name is never given to anyone else.</li>
      </ul>
    </section>
    {#if blockers.length}
      <section class="k-section" data-testid="delete-account-blockers">
        <h2 class="k-section-title">Before you can</h2>
        <div class="k-card" role="alert">
          {#each blockers.map(blockerLine) as b (b.text)}
            <div class="k-row blocker">
              <span class="k-row-label">{b.text}</span>
              {#if b.link}<a class="kb line small" href={b.link.href}>{b.link.label}</a>{/if}
            </div>
          {/each}
        </div>
        <p class="k-body">Nothing was deleted. Come back here once that's done.</p>
      </section>
    {/if}
    <form class="confirm" onsubmit={remove}>
      <label class="type">
        <span>Type <strong>{actor}</strong> to delete your account</span>
        <input class="k-input" bind:value={typed} data-testid="delete-account-name" autocomplete="off" autocapitalize="off" spellcheck="false" />
      </label>
      {#if problem}<p class="k-problem" role="alert" data-testid="delete-account-problem">{problem}</p>{/if}
      <div class="actions">
        <button type="submit" class="kb small danger" disabled={!ready} data-testid="delete-account-confirm">{busy ? 'Deleting…' : 'Delete my account'}</button>
        <button type="button" class="kb line small" disabled={busy} onclick={() => goBack('/')}>Cancel</button>
      </div>
    </form>
  </Screen>
  </div>
{:else if session.error}
  <Welcome><p class="k-problem" role="alert">konnect couldn't be asked: {session.error}</p></Welcome>
{/if}

<style>
  /* No team's shell is around this screen, so it keeps clear of the horizon and a phone's safe areas itself, as the shell does. */
  .alone { box-sizing: border-box; height: 100%; padding-bottom: calc(var(--kj-horizon-h, 11px) + env(safe-area-inset-bottom, 0px)); padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px); }
  .lead { margin: 0; font-size: var(--fs-lg); line-height: 1.4; }
  .what { display: flex; flex-direction: column; gap: 8px; margin: 0; padding-left: 20px; color: var(--ink); line-height: 1.45; }
  .blocker { flex-wrap: wrap; }
  .blocker .k-row-label { flex: 1 1 240px; font-weight: 400; }
  .blocker .kb { text-decoration: none; }
  .confirm { display: flex; flex-direction: column; gap: 14px; max-width: 440px; }
  .type { display: flex; flex-direction: column; gap: 6px; font-size: var(--fs-sm); color: var(--ink-muted); }
  .type strong { color: var(--ink); font-family: var(--font-mono); }
  .type .k-input { font-family: var(--font-mono); }
  .actions { display: flex; gap: 8px; }
  .kb.danger { --kb-fill: var(--boundary); --kb-line: var(--boundary); color: var(--on-accent); }
  .kb.danger:disabled { --kb-fill: var(--surface-sunken); --kb-line: var(--line-strong); color: var(--ink-muted); opacity: 1; }
  .gone:focus { outline: none; }
  .gone { margin: 0; font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; line-height: 1.3; text-wrap: balance; }
</style>

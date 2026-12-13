<script lang="ts">
  import type { InviteView, WebInviteMade, WebInvitesView, WebOverview } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { LEVELS, accessWords, inviteLink } from '#lib/onboarding.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import { ago } from '#lib/util.ts';
  import AccessList from './AccessList.svelte';
  import Command from './Command.svelte';
  import More from './More.svelte';
  import Pill from './Pill.svelte';

  let { overview }: { overview: WebOverview } = $props();
  const me = $derived(app.me!);
  let choice = $state('write-technical');
  let made = $state<{ link: string; invite: InviteView }>();
  const read = paged<WebInvitesView>(() => 'invites');
  const invites = $derived(read.pages?.flatMap((p) => p.invites) ?? []);

  async function make(e: SubmitEvent) {
    e.preventDefault();
    const c = LEVELS.find((l) => l.value === choice)!;
    let out: WebInviteMade | undefined;
    if (await app.act.run(async () => { out = await api<WebInviteMade>('invites', { level: c.level, ...(c.layers ? { layers: c.layers } : {}) }); }, 'Invite made: copy its link now')) {
      made = { link: inviteLink(out!.token), invite: out!.invite };
    }
  }
</script>

<section class="summary" aria-label="People">
  <h1>Invite people to {overview.kolab.title || me.kolab}</h1>
  <span class="fact">An invite is a link. Whoever signs in with it, as a person, joins {me.kolab} with the access it names, once, within 7 days. It never grants Admin.</span>
</section>
<section class="newk" aria-labelledby="p-new">
  <h2 class="section-title" id="p-new">New invite</h2>
  <form onsubmit={make}>
    <div class="field"><label for="iLevel">Access</label>
      <select id="iLevel" bind:value={choice}>{#each LEVELS as l (l.value)}<option value={l.value}>{l.label}</option>{/each}</select>
      <span class="hint">An engineer needs Write on the technical layer; a product owner, the functional one.</span></div>
    <div class="edit-row"><button type="submit" class="btn primary">Make an invite link</button></div>
  </form>
  {#if made}
    <div class="notice" role="status">
      <h2>Send this link to your teammate</h2>
      <p>It is shown only now. Anyone who holds it can join {me.kolab} with {accessWords(made.invite)} until {new Date(made.invite.expires_at).toLocaleDateString()}, or until it is used or you revoke it.</p>
      <Command label="The invite link" text={made.link} />
    </div>
  {/if}
</section>
<AccessList />
<p class="why-not">How far agents act without a person is in <a href={app.href('settings')}>Settings</a>.</p>
<section aria-labelledby="p-list"><h2 class="section-title" id="p-list">Invites</h2>
  {#if read.error}<p class="empty" role="alert">{read.error}</p>{/if}
  {#if invites.length}
    <ul class="qlist">{#each invites as i (i.id)}
      <li class="qitem"><div class="row">
        <Pill tone={i.state === 'open' ? 'question' : i.state === 'accepted' ? 'clean' : 'boundary'}>{i.state}</Pill>
        <span>{accessWords(i)} · by {i.invited_by} · {ago(i.created_at)}{i.accepted_by ? ` · joined by ${i.accepted_by}` : ''}</span>
        {#if i.state === 'open'}<button type="button" class="btn quiet" onclick={() => app.act.run(() => api(`invites/${encodeURIComponent(i.id)}/revoke`, {}), 'Invite revoked')}>Revoke</button>{/if}
      </div></li>
    {/each}</ul>
  {:else}<p class="empty">No invites yet.</p>{/if}
  <More more={read.more} busy={read.busy} what="invites" />
</section>

<script lang="ts">
  import type { AccessHolder, KolabAccessView, WebAccessChanged, WebPaged } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { accessWords, grantAccess, grantChoices, levelValue, sourceWords, whereToChange } from '#lib/onboarding.ts';
  import { paged } from '#lib/reads.svelte.ts';
  import More from './More.svelte';
  import Pill from './Pill.svelte';

  /**
   * Who holds access to the session's kolab (W3.6), for those with Admin there: each person and agent
   * with what they hold and every source of it, and for a direct grant, changing its level or removing
   * it, each confirmed first. Kolab decides each change, under its own rules.
   */
  type Pending = { holder: AccessHolder; remove: true } | { holder: AccessHolder; remove?: false; value: string };
  const me = $derived(app.me!);
  let chosen = $state<Record<string, string>>({});
  let pending = $state<Pending>();
  // A page of holders at a time (W2.21); the kolab and its teams come with each page.
  const read = paged<KolabAccessView & WebPaged>(() => 'access');
  const data = $derived(read.pages && { ...read.pages[0], holders: read.pages.flatMap((p) => p.holders) });
  const kolab = $derived(data?.kolab.id ?? me.kolab);

  async function confirm() {
    const p = pending!;
    const path = `access/${encodeURIComponent(p.holder.actor)}`;
    if (p.remove) await app.act.run(() => api<WebAccessChanged>(`${path}/remove`, {}), `${p.holder.actor}'s access removed`);
    else {
      const value = p.value;
      await app.act.run(() => {
        const g = grantAccess(value);
        return api<WebAccessChanged>(path, { level: g.level, ...(g.level === 'write' ? { layers: g.layers } : {}) });
      }, `${p.holder.actor}'s access changed`);
    }
    pending = undefined;
  }
  const consequence = (h: AccessHolder) => (h.kind === 'person'
    ? `Their agents hold no more than they do, and any session, theirs or their agents', that can no longer reach ${kolab} ends.`
    : `Its sessions end if it can no longer reach ${kolab}.`);
</script>

<section aria-labelledby="p-access"><h2 class="section-title" id="p-access">Who holds access</h2>
  <p class="why-not">Here you change or remove a direct grant. Access from owning {kolab}, its organization, a base permission or a team is shown, and changed where it is kept: by the organization's owners, through Konjir's admin for now.{data?.kolab.visibility === 'public' ? ` ${kolab} is public: anyone may read it, so its readers aren't listed.` : ''}</p>
  {#if read.error}<p class="empty" role="alert">{read.error}</p>{/if}
  {#if pending}
    <div class="notice" role="alertdialog" aria-labelledby="p-confirm">
      <h2 id="p-confirm">{pending.remove ? `Remove ${pending.holder.actor}'s access?` : `Change ${pending.holder.actor}'s access?`}</h2>
      <p>{pending.remove
        ? `Their direct grant on ${kolab}, ${accessWords(pending.holder.grant!)}, goes. They keep only what reaches them by other routes. `
        : `From ${accessWords(pending.holder.grant!)} to ${accessWords(grantAccess(pending.value))}. `}{consequence(pending.holder)}{pending.holder.actor === me.actor ? ' This is your own access: you may lose Admin here.' : ''}</p>
      <div class="edit-row">
        <button type="button" class="btn primary" onclick={() => void confirm()}>{pending.remove ? 'Remove access' : 'Change access'}</button>
        <button type="button" class="btn quiet" onclick={() => { pending = undefined; }}>Cancel</button>
      </div>
    </div>
  {/if}
  {#if !data && !read.error}<p class="empty">Reading who holds access…</p>{/if}
  {#if data}
    {#if data.holders.length}
      <ul class="qlist" aria-label="People and agents">{#each data.holders as h (h.actor)}
        {@const grant = h.grant}
        {@const value = chosen[h.actor] ?? (grant ? levelValue(grant) : '')}
        {@const elsewhere = h.sources.map((s) => whereToChange(s, kolab)).filter((w): w is string => !!w)}
        <li class="qitem" aria-label={h.actor}>
          <div class="row">
            <Pill tone={h.access.level ? (h.capped ? 'stale' : 'clean') : 'boundary'}>{accessWords(h.access)}</Pill>
            <span class="mono">{h.actor}</span>
            {#if h.actor === me.actor}<span>you</span>{/if}
            {#if h.kind === 'agent'}<span>{h.owner ? `agent of ${h.owner}` : 'an agent whose owner holds nothing here'}{h.owner && h.cap && h.capped ? `, capped at ${accessWords(h.cap)} by what its owner holds` : ''}</span>{/if}
            <span>{h.sources.map((s) => sourceWords(s, kolab, h.outside)).join(' · ')}</span>
          </div>
          {#if elsewhere.length > 0}<p class="why-not">{elsewhere.join(' ')}</p>{/if}
          {#if grant}
            <div class="edit-row">
              <div class="field"><label for="g-{h.actor}">Grant for {h.actor}</label>
                <select id="g-{h.actor}" {value} onchange={(e) => { chosen = { ...chosen, [h.actor]: e.currentTarget.value }; }}>
                  {#each grantChoices(h) as l (l.value)}<option value={l.value}>{l.label}</option>{/each}
                </select></div>
              <button type="button" class="btn" disabled={value === levelValue(grant)} onclick={() => { pending = { holder: h, value }; }}>Change</button>
              <button type="button" class="btn quiet" onclick={() => { pending = { holder: h, remove: true }; }}>Remove access</button>
            </div>
          {/if}
        </li>
      {/each}</ul>
    {:else}<p class="empty">Nobody holds access yet.</p>{/if}
  {/if}
  <More more={read.more} busy={read.busy} what="people and agents" />
  {#if data && data.teams.length > 0}
    <h3 id="p-teams">Teams granted access</h3>
    <ul class="qlist" aria-labelledby="p-teams">{#each data.teams as t (t.team)}
      <li class="qitem"><div class="row">
        <span class="kind">{accessWords(t)}</span><span class="mono">{t.team}</span>
        <span>{t.members === 1 ? '1 person' : `${t.members} people`}, its sub-teams' members included</span>
        <span class="why-not">Change it in team {t.team}'s grant or members.</span>
      </div></li>
    {/each}</ul>
  {/if}
</section>

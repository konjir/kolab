<script lang="ts">
  import type { KolabPolicy, PolicySet, PolicyView } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { POLICY_CHOICES } from '#lib/onboarding.ts';
  import { read } from '#lib/reads.svelte.ts';
  import { ago } from '#lib/util.ts';

  /**
   * The kolab's autonomy policy (W6.2; AUT1, POL2): for those with Admin there, from their own
   * session. Each setting with its value, and changing any of them at once. Kolab decides each change,
   * which takes effect at once and is recorded with who made it; rulings and registering a repository
   * stay a person's whatever it says (AUT5).
   */
  const me = $derived(app.me!);
  let chosen = $state<Partial<Record<keyof KolabPolicy, string>>>({});
  const policy = read<PolicyView>(() => 'policy');
  // Only a policy as Kolab gives it is shown.
  const data = $derived(policy.data?.policy ? policy.data : undefined);
  const valueOf = (k: keyof KolabPolicy) => chosen[k] ?? (data ? String(data.policy[k]) : '');
  const changes = $derived(data ? POLICY_CHOICES.filter((c) => chosen[c.key] !== undefined && chosen[c.key] !== String(data.policy[c.key])) : []);

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    for (const c of changes) {
      const v = chosen[c.key]!;
      body[c.key] = c.cap ? Number(v) : c.key === 'product_review_of_bindings' ? v === 'true' : v;
    }
    if (await app.act.run(() => api<PolicySet>('policy', body), 'Policy changed: it takes effect at once')) chosen = {};
  }
  const pick = (k: keyof KolabPolicy) => (e: Event & { currentTarget: HTMLSelectElement | HTMLInputElement }) => { chosen = { ...chosen, [k]: e.currentTarget.value }; };
</script>

<section aria-labelledby="p-policy"><h2 class="section-title" id="p-policy">Kolab settings: how far agents act without a person</h2>
  <p class="why-not">The policy of {me.kolab} (AUT1). Kolab enforces it where each act happens; anything it keeps for a person waits for one. Rulings and registering a repository are always a person's.</p>
  {#if policy.error}<p class="empty" role="alert">{policy.error}</p>{/if}
  {#if !data && !policy.error}<p class="empty">Reading the policy…</p>{/if}
  {#if data}
    <form onsubmit={save} aria-label="Policy">
      {#each POLICY_CHOICES as c (c.key)}
        <div class="field">
          <label for="pol-{c.key}">{c.label}</label>
          {#if c.options}
            <select id="pol-{c.key}" value={valueOf(c.key)} onchange={pick(c.key)}>
              {#each c.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
            </select>
          {:else}
            <input id="pol-{c.key}" type="number" min={1} max={data.limits[c.cap!]} value={valueOf(c.key)} oninput={pick(c.key)} />
          {/if}
          <span class="hint">{c.hint}{c.cap ? ` At most ${data.limits[c.cap]}.` : ''}{data.changed_from_default.includes(c.key) ? ' Changed from the default.' : ''}</span>
        </div>
      {/each}
      <div class="edit-row">
        <button type="submit" class="btn primary" disabled={!changes.length}>Change {changes.length === 1 ? 'this setting' : 'these settings'}</button>
        {#if changes.length > 0}<button type="button" class="btn quiet" onclick={() => { chosen = {}; }}>Cancel</button>{/if}
        <span class="why-not">{data.updated_by ? `Last changed by ${data.updated_by} ${ago(data.updated_at!)}.` : 'Every setting has its default.'}</span>
      </div>
    </form>
  {/if}
</section>

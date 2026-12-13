<script lang="ts">
  import type { OwnSession, WebSessionRevoked, WebSessionsView } from '@konjir/types';
  import { api } from '#lib/api.ts';
  import { app } from '#lib/app.svelte.ts';
  import { read } from '#lib/reads.svelte.ts';
  import { ago } from '#lib/util.ts';

  /**
   * Your sessions (W6.1, D103): one on each machine you sign in through as yourself, each kolab
   * install, browser and harness entry. Revoking one ends it at once and closes its streams (D41).
   * This browser's own is marked, and signing out ends it instead.
   */
  const VIA_WORDS: Record<OwnSession['via'], string> = { web: 'web page', app: 'app', token: 'token' };
  const sessions = read<WebSessionsView>(() => 'sessions');
  let pending = $state<OwnSession>();
  const list = $derived(sessions.data?.sessions ?? []);

  async function revoke(s: OwnSession) {
    pending = undefined;
    await app.act.run(() => api<WebSessionRevoked>(`sessions/${encodeURIComponent(s.session)}/revoke`, {}), `Revoked: ${s.where} is signed out`);
  }
</script>

<section class="summary" aria-label="Your sessions">
  <h1>Your sessions</h1>
  <span class="fact">You stay signed in on each machine you use: each kolab install, browser and harness. Signing in again on one replaces only that one. Revoke any you no longer use.</span>
</section>
<section aria-labelledby="s-list"><h2 class="section-title" id="s-list">Signed in now</h2>
  {#if sessions.error}<p class="empty" role="alert">{sessions.error}</p>{/if}
  {#if pending}
    {@const p = pending}
    <div class="notice" role="alertdialog" aria-labelledby="s-confirm">
      <h2 id="s-confirm">Revoke {p.where}?</h2>
      <p>It is signed out at once, wherever it is, and anything it runs stops. Signing in there again opens a new session.</p>
      <div class="edit-row">
        <button type="button" class="btn primary" onclick={() => void revoke(p)}>Revoke</button>
        <button type="button" class="btn quiet" onclick={() => { pending = undefined; }}>Keep it</button>
      </div>
    </div>
  {/if}
  {#if list.length}
    <ul class="qlist">{#each list as s (s.session)}
      <li class="qitem" aria-label="{s.where}, {s.session.slice(0, 8)}"><div class="row">
        <span class="kind">{s.current ? 'this browser' : VIA_WORDS[s.via]}</span>
        <span><b>{s.where}</b> · {s.kolab} as {s.role} · last used {ago(s.last_used)} · opened {ago(s.started_at)}{s.expires_at ? ` · expires ${new Date(s.expires_at).toLocaleDateString()}` : ''} · <span class="mono" title={s.session}>{s.session.slice(0, 8)}</span></span>
        {#if !s.current}<button type="button" class="btn quiet" onclick={() => { pending = s; }}>Revoke</button>{/if}
      </div></li>
    {/each}</ul>
  {:else if !sessions.error && sessions.data}<p class="empty">No open sessions.</p>{/if}
</section>

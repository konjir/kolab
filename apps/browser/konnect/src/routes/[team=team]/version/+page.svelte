<!--
  One version of a profile, of the person's instructions or of a note (the Expo app's
  config-version.tsx): who wrote it, whether an agent did, when, and what it held. The person puts it
  back (Revert), or undoes it by putting back the one before; either is written as a new version. Where Changes' rows lead, and Back leads to Changes for what it is a version of.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import type { ConfigTarget } from '@konjir/konnect-client';
  import { keys } from '@konjir/konnect-client/query';
  import { HARNESS_NAMES, HARNESSES } from '@konjir/types';
  import { ACT_FOR_CHOICES, actForShown, doneOf, LEVEL_CHOICES, mcpWhat, saidOf, SETTINGS, whatOf, whenOf } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import Changed from '#lib/config/Changed.svelte';
  import { changesBetween } from '#lib/config/diff.ts';
  import { whenSaid } from '#lib/config/schedules.ts';
  import { versionQuery } from '#lib/queries.svelte.ts';
  import { changesHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const team = $derived(data.team);
  const q = $derived(page.url.searchParams);
  const target = $derived<ConfigTarget>({ profile: q.get('profile') ?? '', ...(q.get('note') ? { note: q.get('note')! } : {}) });
  const version = $derived(Number(q.get('version')) || 0);
  const qc = useQueryClient();
  const v = versionQuery(() => team, () => target, () => version);
  // The version before, for what this one changed: none before the first, or once it is no longer kept.
  const was = versionQuery(() => team, () => target, () => version - 1);
  const changed = $derived(v.data?.content && !v.data.removed && was.data?.content && !was.data.removed ? changesBetween(was.data.content, v.data.content) : undefined);
  let busy = $state(false);
  let problem = $state<string>();
  let done = $state<string>();
  const what = $derived(whatOf(target));
  const back = $derived(changesHref(team, target));
  const c = $derived(v.data?.content);

  async function putBack(n: number) {
    const yes = await ask({ title: `Put version ${n} back?`, message: `What version ${n} of ${what} held is written again, as a new version; nothing is lost, and this can be put back too.`, yes: 'Put it back' });
    if (!yes) return;
    busy = true; problem = undefined; done = undefined;
    try {
      const r = await (await session.api(team)).revert(target, n);
      done = `Version ${n} of ${what} is back, as version ${(r.note ?? r.profile)?.version}.`;
      void qc.invalidateQueries({ queryKey: keys.config(team) });
    } catch (e) { problem = saidOf(e); } finally { busy = false; }
  }
</script>

<svelte:head><title>Version {version} · {team} · konnect</title></svelte:head>

<Screen {back} title="Version {version}" testid="config-version">
  {#if v.error}<p class="k-problem" role="alert">{saidOf(v.error)}</p>{/if}
  {#if v.isPending}<p class="k-hint">Reading…</p>{/if}
  {#if v.data}
    {@const x = v.data}
    <p class="k-body" data-testid="version-said">{what.replace(/^./, (ch) => ch.toUpperCase())}: {doneOf(x)} by {x.written_by}{x.by_agent ? ' (an agent)' : ''}, {whenOf(x.written_at)}.</p>
    {#if x.removed}
      <p class="k-notice"><Icon name="info" />This version is the removal: there is nothing in it to put back. Put back the one before it.</p>
    {/if}
    {#if changed}
      <section class="k-section" data-testid="version-changed">
        <h2 class="k-section-title">What changed from version {version - 1}</h2>
        {#if changed.length}<Changed changes={changed} />{:else}<p class="k-body">Nothing: it holds what version {version - 1} held.</p>{/if}
      </section>
    {/if}
    {#if x.removed}<!-- the removal holds nothing to show -->
    {:else if c && 'text' in c}
      <section class="k-section"><h2 class="k-section-title">In one line</h2><div class="k-card"><p class="k-hint held">{c.summary || 'Nothing.'}</p></div></section>
      <section class="k-section"><h2 class="k-section-title">The note</h2><div class="k-card"><p class="k-hint held" data-testid="held-text">{c.text || 'Nothing.'}</p></div></section>
    {:else if c}
      {#if x.profile !== ''}<section class="k-section"><h2 class="k-section-title">{SETTINGS.purpose.name}</h2><div class="k-card"><p class="k-hint held">{c.purpose || 'Nothing.'}</p></div></section>{/if}
      <section class="k-section"><h2 class="k-section-title">Instructions</h2><div class="k-card"><p class="k-hint held" data-testid="held-text">{c.instructions || 'Nothing.'}</p></div></section>
      {#if x.profile !== '' && c.reminder}<section class="k-section"><h2 class="k-section-title">{SETTINGS.reminder.name}</h2><div class="k-card"><p class="k-hint held">{c.reminder}</p></div></section>{/if}
      {#if x.profile !== ''}
        <section class="k-section">
          <h2 class="k-section-title">How its agent behaves</h2>
          <div class="k-card">
            <div class="k-row"><Icon name="person" /><span class="k-row-label">{SETTINGS.act_for.name}</span><span class="k-row-detail">{[ACT_FOR_CHOICES.find((a) => a.value === actForShown(c.act_for))?.label, ...c.directed_by].join(', ')}</span></div>
            <div class="k-row"><Icon name="channel" /><span class="k-row-label">{SETTINGS.wake_on.name}</span><span class="k-row-detail">{['Mentions', 'direct messages', ...c.wake_on.map((n) => `#${n}`)].join(', ')}</span></div>
            <div class="k-row"><Icon name="settings" /><span class="k-row-label">{SETTINGS.permissions.name}</span><span class="k-row-detail">{LEVEL_CHOICES.find((l) => l.value === (c.permissions?.level ?? 'ask'))?.label}</span></div>
          </div>
        </section>
        <section class="k-section">
          <h2 class="k-section-title">Schedules</h2>
          <div class="k-card" data-testid="held-schedules">
            {#each c.schedules ?? [] as s (s.name)}
              <div class="k-row"><span class="k-row-label">{s.name}<span class="sub plain">{whenSaid(s)}: {s.words}</span></span></div>
            {:else}<p class="k-hint">None.</p>{/each}
          </div>
        </section>
        <section class="k-section">
          <h2 class="k-section-title">MCP servers</h2>
          <div class="k-card" data-testid="held-mcp">
            {#each c.mcp ?? [] as s (s.name)}
              <div class="k-row"><span class="k-row-label">{s.name}<span class="sub">{mcpWhat(s)}{s.unasked ? ', its tools used without asking' : ''}</span></span></div>
            {:else}<p class="k-hint">None.</p>{/each}
          </div>
        </section>
        <section class="k-section">
          <h2 class="k-section-title">Model</h2>
          <div class="k-card" data-testid="held-models">
            {#each HARNESSES as h (h)}<div class="k-row"><span class="k-row-label">{HARNESS_NAMES[h]}</span><span class="k-row-detail">{c.models?.[h] || 'Its default'}</span></div>{/each}
          </div>
        </section>
      {/if}
    {/if}
    <div class="actions">
      {#if !x.removed}<button type="button" class="kb fill" data-testid="revert" disabled={busy} onclick={() => putBack(version)}>Revert to this version</button>{/if}
      {#if version > 1}<button type="button" class="kb line" data-testid="undo" disabled={busy} onclick={() => putBack(version - 1)}>Undo it: put back version {version - 1}</button>{/if}
    </div>
  {:else if v.data === null}
    <p class="k-hint">There is no version {version} of {what}.</p>
  {/if}
  {#if done}<p class="k-notice" role="status" data-testid="version-done"><Icon name="check" />{done}</p>{/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</Screen>

<style>
  .held { white-space: pre-wrap; color: var(--ink); }
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow-wrap: anywhere; font-family: var(--font-mono); }
  .sub.plain { font-family: inherit; }
  .actions { display: flex; gap: 12px; flex-wrap: wrap; }
</style>

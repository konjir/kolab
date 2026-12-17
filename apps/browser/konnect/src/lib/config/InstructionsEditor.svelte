<!--
  One layer's instructions (the Expo app's instructions.tsx InstructionsEditor), read and edited: a
  save names the version it read, and one refused because an agent (or the person, elsewhere) wrote
  meanwhile says so and offers to reload.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { keys } from '@konjir/konnect-client/query';
  import type { AgentConfig, ConfigLayer } from '@konjir/types';
  import { isOver, isStale, LIMITS, saidOf } from '../agent-config.ts';
  import { session } from '../session.svelte.ts';
  import { Draft } from './draft.svelte.ts';
  import Field from './Field.svelte';
  import Moved from './Moved.svelte';

  interface Props {
    team: string; layer: ConfigLayer; title: string;
    /** What changed under a draft, as Moved says it. */
    what: string; hint: string; testid: string; placeholder: string;
    read: { text: string; version: number } | undefined;
    /** Reads them again: what is there now. */
    refetch: () => Promise<AgentConfig | undefined>;
  }
  let { team, layer, title, what, hint, testid, placeholder, read, refetch }: Props = $props();
  const key = $derived(layer === 'base' ? 'instructions' as const : 'team_instructions' as const);
  const qc = useQueryClient();
  const d = new Draft<string>((a, b) => a === b);
  $effect(() => { const r = read ? { version: read.version, value: read.text } : undefined; untrack(() => d.read(r)); });
  let busy = $state(false);
  let problem = $state<string>();
  let stale = $state(false);
  let saved = $state(false);

  async function save() {
    if (!d.base || !d.dirty) return;
    const text = d.draft ?? '';
    if (isOver(text, LIMITS.instructions)) { problem = `Instructions are at most ${LIMITS.instructions.toLocaleString('en-US')} characters.`; return; }
    busy = true; problem = undefined; saved = false;
    try {
      const { profile } = await (await session.api(team)).setProfile('', { instructions: text }, d.base.version, layer);
      d.adopt({ version: profile.version, value: profile.instructions });
      qc.setQueryData<AgentConfig>(keys.config(team, 'read', '', ''), (was) => was && { ...was, [key]: { text: profile.instructions, version: profile.version } });
      saved = true;
      void qc.invalidateQueries({ queryKey: keys.config(team) });
    } catch (e) {
      if (isStale(e)) stale = true; else problem = saidOf(e);
    } finally { busy = false; }
  }
  async function reload() {
    problem = undefined;
    const r = (await refetch())?.[key];
    if (r) { d.adopt({ version: r.version, value: r.text }); stale = false; }
  }
</script>

<section class="k-section" data-testid={testid}>
  <h2 class="k-section-title">{title}</h2>
  <p class="k-body">{hint}</p>
  {#if d.draft !== undefined}
    <div class="k-card">
      <Field testid="{testid}-text" label={title} bind:value={() => d.draft ?? "", (v) => { d.draft = v; }} oninput={() => { saved = false; }} {placeholder} max={LIMITS.instructions} lines={layer === 'team' ? 6 : 10} />
    </div>
    {#if stale || d.moved}<Moved {what} onreload={reload} />{/if}
    <div class="actions">
      <button type="button" class="kb fill" data-testid="{testid}-save" disabled={busy || !d.dirty} onclick={save}>{busy ? 'Saving…' : saved && !d.dirty ? 'Saved' : 'Save'}</button>
      {#if d.base?.version}<span class="k-body small">Version {d.base.version}</span>{/if}
    </div>
  {:else}
    <p class="k-hint">Reading…</p>
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</section>

<style>
  .actions { display: flex; align-items: center; gap: 12px; }
  .small { font-size: var(--fs-sm); }
</style>

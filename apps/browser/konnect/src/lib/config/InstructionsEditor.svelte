<!--
  The person's instructions in a team (the Expo app's instructions.tsx InstructionsEditor), read and edited: a
  save names the version it read, and one refused because an agent (or the person, elsewhere) wrote
  meanwhile says so and offers to reload. Given `save`, it edits another text kept the same way (a
  team's guidance), written by that in place of the person's own instructions, and `who` says who
  can have written that one meanwhile.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { keys } from '@konjir/konnect-client/query';
  import type { AgentConfig } from '@konjir/types';
  import { isOver, isStale, LIMITS, saidOf } from '../agent-config.ts';
  import { session } from '../session.svelte.ts';
  import { Draft } from './draft.svelte.ts';
  import Field from './Field.svelte';
  import Moved from './Moved.svelte';
  import { guardUnsaved, isSave } from './unsaved.svelte.ts';

  interface Props {
    team: string; title: string;
    /** What changed under a draft, as Moved says it. */
    what: string; hint: string; testid: string; placeholder: string;
    /** How it can have changed meanwhile, as Moved says it. Left out: an agent of the person's wrote to it, or they did somewhere else. */
    who?: string;
    read: { text: string; version: number } | undefined;
    /** Reads them again: what is there now. Throws when they can't be. */
    refetch: () => Promise<{ instructions: { text: string; version: number } } | undefined>;
    /** Writes `text` over the version read, and gives what is kept then. Left out: the person's own instructions in `team`. */
    save?: (text: string, version: number) => Promise<{ text: string; version: number }>;
  }
  let { team, title, what, who, hint, testid, placeholder, read, refetch, save: write }: Props = $props();
  const qc = useQueryClient();
  const d = new Draft<string>((a, b) => a === b);
  $effect(() => { const r = read ? { version: read.version, value: read.text } : undefined; untrack(() => d.read(r)); });
  guardUnsaved(() => d.dirty, () => what);
  let busy = $state(false);
  let problem = $state<string>();
  let stale = $state(false);
  let saved = $state(false);

  /** The person's own instructions in the team, written and kept in what the app has read. */
  async function own(text: string, version: number) {
    // Held: by the time it is written, the page may be another team's.
    const of = team;
    const { profile } = await (await session.api(of)).setProfile('', { instructions: text }, version);
    qc.setQueryData<AgentConfig>(keys.config(of, 'read', ''), (was) => was && { ...was, instructions: { text: profile.instructions, version: profile.version } });
    void qc.invalidateQueries({ queryKey: keys.config(of) });
    return { text: profile.instructions, version: profile.version };
  }
  async function save() {
    if (!d.base || !d.dirty) return;
    const text = d.draft ?? '';
    if (isOver(text, LIMITS.instructions)) { problem = `${write ? 'This is' : 'Instructions are'} at most ${LIMITS.instructions.toLocaleString('en-US')} characters.`; return; }
    busy = true; problem = undefined; saved = false;
    try {
      const kept = await (write ?? own)(text, d.base.version);
      d.wrote({ version: kept.version, value: kept.text }, text);
      saved = true;
    } catch (e) {
      if (isStale(e)) stale = true; else problem = saidOf(e);
    } finally { busy = false; }
  }
  async function reload() {
    problem = undefined;
    // Ones that can't be read leave what was typed as it is.
    let r: { text: string; version: number } | undefined;
    try { r = (await refetch())?.instructions; } catch (e) { problem = saidOf(e); }
    if (r) { d.adopt({ version: r.version, value: r.text }); stale = false; }
  }
</script>

<svelte:window onkeydown={(e) => { if (isSave(e)) { e.preventDefault(); if (!busy) void save(); } }} />

<section class="k-section" data-testid={testid}>
  <h2 class="k-section-title">{title}</h2>
  <p class="k-body">{hint}</p>
  {#if d.draft !== undefined}
    <div class="k-card">
      <Field testid="{testid}-text" label={title} bind:value={() => d.draft ?? "", (v) => { d.draft = v; }} oninput={() => { saved = false; }} {placeholder} max={LIMITS.instructions} lines={10} />
    </div>
    {#if stale || d.moved}<Moved {what} {who} onreload={reload} />{/if}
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

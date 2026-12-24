<!--
  A note of a memory, the person's own or a profile's (`?profile=`), as the Expo app's note.tsx: its
  one line and its text, read, edited and removed, and a row to Changes for it. `fresh` is one being
  written for the first time. A save names the version read, and one refused because the note was
  written meanwhile offers to reload. A note is kept in this team; each team has its own.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { CONFIG_REMOVED_KEPT_DAYS, type AgentNote } from '@konjir/types';
  import { isOver, isStale, LIMITS, saidOf } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import { goBack } from '#lib/back.ts';
  import { Draft, type Read } from '#lib/config/draft.svelte.ts';
  import Field from '#lib/config/Field.svelte';
  import Moved from '#lib/config/Moved.svelte';
  import { guardUnsaved, isSave } from '#lib/config/unsaved.svelte.ts';
  import { noteQuery } from '#lib/queries.svelte.ts';
  import { changesHref, noteHref, profileHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  interface NoteDraft { summary: string; text: string }
  const EMPTY: NoteDraft = { summary: '', text: '' };

  // Made afresh for each note (its page keys it), so no draft of one is ever another's.
  interface Props { team: string; profile: string; name: string; fresh: boolean }
  let { team, profile, name, fresh }: Props = $props();
  const qc = useQueryClient();
  let made = $state(false);
  const isNew = $derived(fresh && !made);
  const note = noteQuery(() => team, () => profile, () => name, () => !isNew && !!name);
  const d = new Draft<NoteDraft>((a, b) => a.summary.trim() === b.summary.trim() && a.text === b.text);
  $effect(() => {
    const r: Read<NoteDraft> | undefined = isNew ? { version: 0, value: EMPTY } : note.data ? { version: note.data.version, value: { summary: note.data.summary, text: note.data.text } } : undefined;
    untrack(() => d.read(r));
  });
  let removed = $state(false);
  guardUnsaved(() => d.dirty && !removed, () => `Note ${name}`);
  let busy = $state(false);
  let problem = $state<string>();
  let stale = $state(false);
  let saved = $state(false);
  const where = $derived(profile ? `${profile}'s memory` : 'your memory');
  const back = $derived(profile ? profileHref(team, profile) : teamHref(team, 'instructions'));
  const refresh = (of: string) => void qc.invalidateQueries({ queryKey: keys.config(of) });

  /** The note was left while it was being saved or removed: what comes after goes nowhere. */
  let left = false;
  $effect(() => () => { left = true; });

  async function save() {
    // Held as it was when Save was pressed: by the time it is written, the page may be another note's.
    const of = { team, profile, name };
    const draft = d.draft && ($state.snapshot(d.draft) as NoteDraft);
    if (!d.base || !draft || !d.dirty) return;
    const summary = draft.summary.trim();
    if (!summary) { problem = 'Say in one line what the note holds: your agents are shown that line as they start.'; return; }
    if (isOver(summary, LIMITS.summary)) { problem = `The line is at most ${LIMITS.summary} characters.`; return; }
    if (isOver(draft.text, LIMITS.note)) { problem = `A note is at most ${LIMITS.note.toLocaleString('en-US')} characters.`; return; }
    busy = true; problem = undefined; saved = false;
    try {
      const r = await (await session.api(of.team)).writeNote(of.profile, of.name, summary, draft.text, d.base.version);
      d.wrote({ version: r.note.version, value: { summary: r.note.summary, text: draft.text } }, draft);
      const kept: AgentNote = { ...r.note, text: draft.text };
      qc.setQueryData(keys.config(of.team, 'note', of.profile, of.name), kept);
      saved = true;
      refresh(of.team);
      if (isNew && !left) {
        made = true;
        // The same page: whoever is still typing keeps their place in it.
        await goto(noteHref(team, profile, name), { replace: true, reset: false });
      }
    } catch (e) {
      if (isStale(e)) stale = true; else problem = saidOf(e);
    } finally { busy = false; }
  }
  async function reload() {
    problem = undefined;
    // A note first written here that someone wrote meanwhile: there is one to read now.
    try {
      const took = await d.reload(async () => {
        const n = isNew ? await (await session.api(team)).note(profile, name) : (await note.refetch({ throwOnError: true })).data;
        return n && !left ? { version: n.version, value: { summary: n.summary, text: n.text } } : undefined;
      });
      if (!took || left) return;
      stale = false;
      if (isNew) { made = true; await goto(noteHref(team, profile, name), { replace: true, reset: false }); }
    } catch (e) { problem = saidOf(e); }
  }
  async function remove() {
    const of = { team, profile, name };
    const yes = await ask({ title: `Remove note ${name}?`, message: `It leaves ${where} in ${team}, and no agent is shown it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: Changes puts it back.`, yes: 'Remove', destructive: true });
    if (!yes) return;
    busy = true; problem = undefined;
    try {
      await (await session.api(of.team)).removeNote(of.profile, of.name);
      removed = true;
      refresh(of.team);
      if (!left) goBack(back);
    } catch (e) { problem = saidOf(e); busy = false; }
  }
</script>

<svelte:window onkeydown={(e) => { if (isSave(e)) { e.preventDefault(); if (!busy) void save(); } }} />

<svelte:head><title>{name} · {where} · {team} · konnect</title></svelte:head>

<Screen {back} title={name} testid="note">
  <p class="k-body" data-testid="note-where">A note in {where}, in {team}{isNew ? ', not saved yet' : ''}.</p>
  {#if note.error}<p class="k-problem" role="alert">{saidOf(note.error)}</p>{/if}
  {#if !isNew && note.isPending}<p class="k-hint">Reading…</p>{/if}
  {#if d.base && d.draft}
    {@const draft = d.draft}
    <section class="k-section">
      <h2 class="k-section-title">In one line</h2>
      <p class="k-body small">What it holds, in a line: your agents are shown this as they start, and read the rest when they need it.</p>
      <div class="k-card"><Field testid="note-summary" label="In one line" bind:value={draft.summary} oninput={() => { saved = false; }} placeholder="How we deploy, say." max={LIMITS.summary} /></div>
    </section>
    <section class="k-section">
      <h2 class="k-section-title">The note</h2>
      <div class="k-card"><Field testid="note-text" label="The note" bind:value={draft.text} oninput={() => { saved = false; }} placeholder="Markdown." max={LIMITS.note} lines={10} /></div>
    </section>
    {#if stale || d.moved}<Moved what="Note {name}" onreload={reload} />{/if}
    <div><button type="button" class="kb fill" data-testid="note-save" disabled={busy || !d.dirty} onclick={save}>{busy ? 'Saving…' : saved && !d.dirty ? 'Saved' : 'Save'}</button></div>
  {/if}
  {#if problem}<p class="k-problem" role="alert" data-testid="note-problem">{problem}</p>{/if}
  {#if !isNew}
    <div class="k-card">
      <a class="k-row" href={changesHref(team, { profile, note: name })} data-testid="history"><Icon name="history" /><span class="k-row-label">History</span><span class="k-row-detail">every version</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
      {#if note.data}<button type="button" class="k-row destructive" data-testid="note-remove" disabled={busy} onclick={remove}><Icon name="delete" /><span class="k-row-label">Remove note</span></button>{/if}
    </div>
  {/if}
</Screen>

<style>
  .small { font-size: var(--fs-sm); }
</style>

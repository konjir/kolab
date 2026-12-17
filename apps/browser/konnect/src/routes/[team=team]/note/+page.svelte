<!--
  A note of a memory, the person's own or a profile's (`?profile=`), as the Expo app's note.tsx: its
  one line and its text, read, edited and removed, with its history. `?fresh=1` is one being written
  for the first time. A save names the version read, and one refused because the note was written
  meanwhile offers to reload.

  A note is every team's or this team's alone, and says which. Without `?layer=` it is the one agents
  here read, a team's hiding every team's of its name, which it says, and leads to; with it, that
  layer's (every team's, hidden here, say). A fresh one goes to the layer chosen. Moving a note to the
  other layer writes it there and then removes it here.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { CONFIG_REMOVED_KEPT_DAYS, type AgentNote, type ConfigLayer } from '@konjir/types';
  import { isNoNote, isNoProfile, isOver, isStale, layerOf, layerParam, layerWords, LIMITS, otherLayer, saidOf } from '#lib/agent-config.ts';
  import { ask } from '#lib/ask.svelte.ts';
  import { goBack } from '#lib/back.ts';
  import { Draft, type Read } from '#lib/config/draft.svelte.ts';
  import Field from '#lib/config/Field.svelte';
  import HistorySection from '#lib/config/HistorySection.svelte';
  import LayerSwitch from '#lib/config/LayerSwitch.svelte';
  import Moved from '#lib/config/Moved.svelte';
  import { configQuery, noteQuery, versionsQuery } from '#lib/queries.svelte.ts';
  import { noteHref, profileHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  interface NoteDraft { summary: string; text: string }
  const EMPTY: NoteDraft = { summary: '', text: '' };

  let { data } = $props();
  const team = $derived(data.team);
  const name = $derived(page.url.searchParams.get('name') ?? '');
  const profile = $derived(page.url.searchParams.get('profile') ?? '');
  const fresh = $derived(page.url.searchParams.get('fresh') === '1');
  const qc = useQueryClient();
  let made = $state(false);
  const isNew = $derived(fresh && !made);
  // The layer this screen reads: the one asked for, or once a fresh note is saved, the one it was written in.
  const pinned = $derived(layerParam(page.url.searchParams.get('layer')));
  const note = noteQuery(() => team, () => profile, () => name, () => pinned, () => !isNew && !!name);
  let chosen = $state<ConfigLayer>(untrack(() => pinned) ?? 'base');
  // The layers this scope's notes may be in here: the person's own memory, both; a profile's, the base while the base has it, and the team's unless its layer removed it.
  const owner = configQuery(() => team, () => profile, () => undefined, () => !!profile);
  const p = $derived(owner.data?.profile ?? undefined);
  const teamHistory = versionsQuery(() => team, () => ({ profile, layer: 'team' }), () => !!p && !(p.team_version ?? 0));
  const scopeLayers = $derived<ConfigLayer[]>(!profile ? ['base', 'team'] : !p ? [] : [
    ...(p.version > 0 ? ['base' as const] : []),
    ...(!(p.team_version ?? 0) && teamHistory.data?.[0]?.removed ? [] : ['team' as const]),
  ]);
  const at = $derived<ConfigLayer | undefined>(isNew ? (scopeLayers.length && !scopeLayers.includes(chosen) ? scopeLayers[0] : chosen) : layerOf(note.data?.from) ?? pinned);
  // Every team's of its name, which a team's note hides; and, opening every team's, the team's that hides it.
  const base = noteQuery(() => team, () => profile, () => name, () => 'base', () => !isNew && at === 'team');
  const shown = noteQuery(() => team, () => profile, () => name, () => undefined, () => !isNew && pinned === 'base');
  const hides = $derived(at === 'team' && !!base.data);
  const hidden = $derived(pinned === 'base' && layerOf(shown.data?.from) === 'team');
  const d = new Draft<NoteDraft>((a, b) => a.summary.trim() === b.summary.trim() && a.text === b.text);
  $effect(() => {
    const r: Read<NoteDraft> | undefined = isNew ? { version: 0, value: EMPTY } : note.data ? { version: note.data.version, value: { summary: note.data.summary, text: note.data.text } } : undefined;
    untrack(() => d.read(r));
  });
  let busy = $state(false);
  let problem = $state<string>();
  let stale = $state(false);
  let saved = $state(false);
  const where = $derived(profile ? `${profile}'s memory` : 'your memory');
  const back = $derived(profile ? profileHref(team, profile) : teamHref(team, 'instructions'));
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.config(team) });
  /** A refusal in words; a profile's note refused in the team's layer because the person removed the profile there says that. */
  const refusal = (e: unknown, l: ConfigLayer | undefined) => (l === 'team' && isNoProfile(e, profile)
    ? `${profile} was removed from ${team}'s settings, so its notes here are every team's alone: keep this one for every team, or put ${profile} back for ${team} from its history.`
    : saidOf(e));

  async function save() {
    const draft = d.draft && ($state.snapshot(d.draft) as NoteDraft);
    if (!d.base || !draft || !d.dirty) return;
    const summary = draft.summary.trim();
    if (!summary) { problem = 'Say in one line what the note holds: your agents are shown that line as they start.'; return; }
    if (isOver(summary, LIMITS.summary)) { problem = `The line is at most ${LIMITS.summary} characters.`; return; }
    if (isOver(draft.text, LIMITS.note)) { problem = `A note is at most ${LIMITS.note.toLocaleString('en-US')} characters.`; return; }
    busy = true; problem = undefined; saved = false;
    try {
      const into = at;
      const r = await (await session.api(team)).writeNote(profile, name, summary, draft.text, d.base.version, into);
      d.adopt({ version: r.note.version, value: { summary: r.note.summary, text: draft.text } });
      const kept: AgentNote = { ...r.note, text: draft.text };
      qc.setQueryData(keys.config(team, 'note', profile, name, into ?? ''), kept);
      saved = true;
      refresh();
      if (isNew) {
        made = true;
        // Its address now: the note, in the layer it was written in.
        await goto(noteHref(team, profile, name, { layer: into }), { replace: true });
      }
    } catch (e) {
      if (isStale(e)) stale = true; else problem = refusal(e, at);
    } finally { busy = false; }
  }
  async function reload() {
    problem = undefined;
    // A note first written here that someone wrote meanwhile: there is one to read now.
    const n = isNew ? await (await session.api(team)).note(profile, name, at).catch(() => undefined) : (await note.refetch()).data;
    if (n) { d.adopt({ version: n.version, value: { summary: n.summary, text: n.text } }); stale = false; if (isNew) { made = true; await goto(noteHref(team, profile, name, { layer: at }), { replace: true }); } }
  }
  async function remove() {
    const yes = await ask({ title: `Remove note ${name}?`, message: `It leaves ${where}${at ? ` ${layerWords(at, team)}` : ''}, and no agent is shown it${hides ? `: agents in ${team} read every team's ${name} again` : ''}. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: its history puts it back.`, yes: 'Remove', destructive: true });
    if (!yes) return;
    busy = true; problem = undefined;
    try {
      await (await session.api(team)).removeNote(profile, name, at);
      refresh();
      goBack(back);
    } catch (e) { problem = saidOf(e); busy = false; }
  }
  // Moving is a copy to the other layer, then a removal here: what the other layer had of its name is replaced.
  const to = $derived(at && scopeLayers.includes(otherLayer(at)) ? otherLayer(at) : undefined);
  const replaces = $derived(at === 'team' ? hides : hidden);
  async function move() {
    const n = note.data;
    if (!to || !n || !at) return;
    const yes = await ask({ title: `Move note ${name} ${layerWords(to, team)}?`,
      message: `It is written ${layerWords(to, team)}, and then removed ${layerWords(at, team)}.${replaces ? ` It replaces the note ${name} ${layerWords(to, team)}, whose history keeps what it held.` : ''}${to === 'base' ? ' Your agents in every team are shown it.' : ` Only your agents in ${team} are shown it.`}`, yes: 'Move' });
    if (!yes) return;
    busy = true; problem = undefined;
    try {
      const k = await session.api(team);
      // What the other layer has of its name, whose version the write names: none only when the server says there is none.
      const there = await k.note(profile, name, to).catch((e: unknown) => { if (isNoNote(e)) return undefined; throw e; });
      await k.writeNote(profile, name, n.summary, n.text, there?.version, to);
      try {
        await k.removeNote(profile, name, at);
      } catch (e) {
        refresh();
        problem = `Note ${name} is now ${layerWords(to, team)} and still ${layerWords(at, team)}: removing it here failed (${saidOf(e)}). Remove one of them.`;
        return;
      }
      refresh();
      await goto(noteHref(team, profile, name, { layer: to }), { replace: true });
    } catch (e) { problem = refusal(e, to); } finally { busy = false; }
  }
</script>

<svelte:head><title>{name} · {where} · {team} · konnect</title></svelte:head>

<Screen {back} title={name} testid="note">
  <p class="k-body" data-testid="note-where">A note in {where}{at ? `, ${layerWords(at, team)}` : ''}{isNew ? ', not saved yet' : ''}.</p>
  {#if hides}
    <p class="k-notice"><Icon name="team" />It hides your note {name} for every team: agents in {team} read this one.</p>
    <div class="k-card"><a class="k-row" href={noteHref(team, profile, name, { layer: 'base' })} data-testid="open-hidden"><Icon name="note" /><span class="k-row-label">Every team's {name}</span><span class="chev"><Icon name="chevron" size={16} /></span></a></div>
  {/if}
  {#if hidden}
    <p class="k-notice"><Icon name="team" />Hidden in {team}: your note {name} for {team} only is the one agents here read.</p>
    <div class="k-card"><a class="k-row" href={noteHref(team, profile, name, { layer: 'team' })} data-testid="open-hiding"><Icon name="note" /><span class="k-row-label">{team}'s {name}</span><span class="chev"><Icon name="chevron" size={16} /></span></a></div>
  {/if}
  {#if isNew && scopeLayers.length > 1 && at}
    <section class="k-section">
      <h2 class="k-section-title">Kept for</h2>
      <div class="k-card"><LayerSwitch {team} testid="note-layer" value={at} onchange={(l) => { chosen = l; }} layers={scopeLayers} label="Kept for" /></div>
      <p class="k-body small">{at === 'base' ? 'Your agents in every team are shown it.' : `Only your agents in ${team} are shown it; one of its name for every team is hidden here.`}</p>
    </section>
  {/if}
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
  {#if !isNew && at}
    {#key `${profile}/${name}/${at}`}<HistorySection {team} target={{ profile, note: name, layer: at }} />{/key}
  {/if}
  {#if !isNew && note.data}
    <section class="k-section">
      <h2 class="k-section-title">{to ? 'Move or remove' : 'Remove'}</h2>
      <div class="k-card">
        {#if to && !d.dirty}<button type="button" class="k-row" data-testid="note-move" disabled={busy} onclick={move}><Icon name="team" /><span class="k-row-label">Move it {layerWords(to, team)}</span></button>{/if}
        <button type="button" class="k-row destructive" data-testid="note-remove" disabled={busy} onclick={remove}><Icon name="delete" /><span class="k-row-label">Remove note</span></button>
      </div>
    </section>
  {/if}
</Screen>

<style>
  .small { font-size: var(--fs-sm); }
</style>

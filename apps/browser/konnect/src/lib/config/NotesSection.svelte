<!--
  A memory's notes (the Expo app's config-ui NotesSection), each opening its own screen, and a name
  for a new one. `profile` '' is the person's own. `layers` are those its notes are read in here: the
  index is both merged, each note saying it is the team's, a team's note hiding every team's of its
  name, which is listed under it and opens; a new note goes to the layer chosen.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import type { ConfigLayer } from '@konjir/types';
  import { asName, layerOf, noteNameProblem, saidOf } from '../agent-config.ts';
  import { notesQuery } from '../queries.svelte.ts';
  import { noteHref } from '../routes.ts';
  import Field from './Field.svelte';
  import LayerSwitch from './LayerSwitch.svelte';

  interface Props { team: string; profile: string; title: string; layers: readonly ConfigLayer[] }
  let { team, profile, title, layers }: Props = $props();

  const notes = notesQuery(() => team, () => profile);
  const ours = $derived((notes.data ?? []).filter((n) => layerOf(n.from) === 'team'));
  const base = notesQuery(() => team, () => profile, () => 'base', () => ours.length > 0 && layers.includes('base'));
  const hidden = $derived(new Set((base.data ?? []).map((n) => n.name).filter((n) => ours.some((o) => o.name === n))));
  let name = $state('');
  let chosen = $state<ConfigLayer>();
  let problem = $state<string>();
  const to = $derived(chosen && layers.includes(chosen) ? chosen : layers[0]);

  function add(e: SubmitEvent) {
    e.preventDefault();
    if (!to) return;
    // The same name in the other layer is no clash: a team's note hides every team's.
    problem = noteNameProblem(name, (notes.data ?? []).filter((n) => layerOf(n.from) === to || (to === 'base' && hidden.has(n.name))).map((n) => n.name));
    if (problem) return;
    const href = noteHref(team, profile, name, { fresh: true, layer: to });
    name = '';
    void goto(href);
  }
</script>

<section class="k-section" data-testid="notes{profile ? `-${profile}` : ''}">
  <h2 class="k-section-title">{title}</h2>
  <p class="k-body">{profile ? `What agents that run with ${profile} keep between runs.` : 'What every agent of yours keeps between runs.'} Each note has one line your agents are shown as they start; they read the rest when they need it. A note is kept for every team, or for {team} only; one for {team} hides every team's of its name here.</p>
  <div class="k-card">
    {#if notes.error}<p class="k-hint k-problem">{saidOf(notes.error)}</p>{/if}
    {#if notes.isPending}<p class="k-hint">Reading…</p>{/if}
    {#if notes.data?.length === 0}<p class="k-hint">No notes yet.</p>{/if}
    {#each notes.data ?? [] as n (n.name)}
      {@const mine = layerOf(n.from) === 'team'}
      <a class="k-row" href={noteHref(team, profile, n.name)} data-testid="note-{n.name}">
        <Icon name="note" /><span class="k-row-label">{n.name}<span class="sub">{mine ? `${team} only: ` : ''}{n.summary}</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
      {#if hidden.has(n.name)}
        <a class="k-row" href={noteHref(team, profile, n.name, { layer: 'base' })} data-testid="hidden-note-{n.name}">
          <Icon name="history" /><span class="k-row-label">Every team's {n.name}<span class="sub">hidden here by {team}'s</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      {/if}
    {/each}
  </div>
  {#if layers.length}
    <form class="k-card" onsubmit={add}>
      <Field testid="new-note" label="A new note's name" bind:value={name} oninput={(v) => { name = asName(v); }} placeholder="A new note's name" plain />
      {#if layers.length > 1}<LayerSwitch {team} testid="new-note-layer" value={to!} onchange={(l) => { chosen = l; }} {layers} label="Where the new note is kept" />{/if}
      <button type="submit" class="k-row" data-testid="new-note-add"><Icon name="add" /><span class="k-row-label">Write a new note for {to === 'base' ? 'every team' : `${team} only`}</span></button>
    </form>
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</section>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .k-row-label { min-width: 0; }
</style>

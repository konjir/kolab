<!--
  A memory's notes (the Expo app's config-ui NotesSection), each opening its own screen, and a name
  for a new one. `profile` '' is the person's own. `writable` is false where no new note is made (a
  profile not yet saved).
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { asName, noteNameProblem, saidOf } from '../agent-config.ts';
  import { notesQuery } from '../queries.svelte.ts';
  import { noteHref } from '../routes.ts';
  import Field from './Field.svelte';

  interface Props { team: string; profile: string; title: string; writable?: boolean }
  let { team, profile, title, writable = true }: Props = $props();

  const notes = notesQuery(() => team, () => profile);
  let name = $state('');
  let problem = $state<string>();

  function add(e: SubmitEvent) {
    e.preventDefault();
    problem = noteNameProblem(name, (notes.data ?? []).map((n) => n.name));
    if (problem) return;
    const href = noteHref(team, profile, name, { fresh: true });
    name = '';
    void goto(href);
  }
</script>

<section class="k-section" data-testid="notes{profile ? `-${profile}` : ''}">
  <h2 class="k-section-title">{title}</h2>
  <p class="k-body">{profile ? `What agents that run with ${profile} keep between runs.` : 'What every agent of yours keeps between runs.'} Each note has one line your agents are shown as they start; they read the rest when they need it. These notes are kept in {team}.</p>
  <div class="k-card">
    {#if notes.error}<p class="k-hint k-problem">{saidOf(notes.error)}</p>{/if}
    {#if notes.isPending}<p class="k-hint">Reading…</p>{/if}
    {#if notes.data?.length === 0}<p class="k-hint">No notes yet.</p>{/if}
    {#each notes.data ?? [] as n (n.name)}
      <a class="k-row" href={noteHref(team, profile, n.name)} data-testid="note-{n.name}">
        <Icon name="note" /><span class="k-row-label">{n.name}<span class="sub">{n.summary}</span></span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
    {/each}
  </div>
  {#if writable}
    <form class="k-card" onsubmit={add}>
      <Field testid="new-note" label="A new note's name" bind:value={name} oninput={(v) => { name = asName(v); }} placeholder="A new note's name" plain />
      <button type="submit" class="k-row" data-testid="new-note-add"><Icon name="add" /><span class="k-row-label">Write a new note</span></button>
    </form>
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</section>

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .k-row-label { min-width: 0; }
</style>

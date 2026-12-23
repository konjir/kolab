<!--
  A memory's notes, as a disclosure (docs/plans/konnect-control-board.md, step 3): closed at first,
  and the notes are read when it opens, not with the page. Each note opens its own screen, and a
  name makes a new one. `profile` '' is the person's own.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { asName, noteNameProblem, saidOf } from '../agent-config.ts';
  import { notesQuery } from '../queries.svelte.ts';
  import { noteHref } from '../routes.ts';
  import Field from './Field.svelte';

  interface Props { team: string; profile: string; title: string }
  let { team, profile, title }: Props = $props();

  let open = $state(false);
  const notes = notesQuery(() => team, () => profile, () => open);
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

<details bind:open data-testid="notes{profile ? `-${profile}` : ''}">
  <summary data-testid="memory"><Icon name="note" /><span class="k-row-label">{title}</span><span class="k-row-detail">notes kept between runs</span><span class="chev"><Icon name="chevron" size={16} /></span></summary>
  {#if open}
    <div class="k-section body">
      <p class="k-body">{profile ? `What agents that run with ${profile} keep between runs.` : 'What every agent of yours keeps between runs.'} Each note has one line your agents are shown as they start; they read the rest when they need it. These notes are kept in {team}.</p>
      <p class="k-body">Your agents write notes here themselves, except one that carries out your whole team's messages. Never keep a password or a token in one.</p>
      <p class="k-body" data-testid="notes-when"><strong>Takes effect</strong> as soon as a note is saved, for any agent that reads it. A running agent isn't told of a new note: it sees it when it next looks at its memory, or at its next start.</p>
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
      <form class="k-card" onsubmit={add}>
        <Field testid="new-note" label="A new note's name" bind:value={name} oninput={(v) => { name = asName(v); }} placeholder="A new note's name" plain />
        <button type="submit" class="k-row" data-testid="new-note-add"><Icon name="add" /><span class="k-row-label">Write a new note</span></button>
      </form>
      {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
    </div>
  {/if}
</details>

<style>
  /* The summary is a card of one row (a card and a row can't be one element: the row's own border wins). */
  summary { display: flex; align-items: center; gap: 12px; box-sizing: border-box; min-height: 48px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { background: var(--accent-soft); }
  summary > :global(.kj-icon:first-child) { color: var(--accent); }
  /* The chevron turns down while it is open. */
  .chev { display: inline-flex; color: var(--ink-muted); }
  details[open] > summary .chev { transform: rotate(90deg); }
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .k-row-label { min-width: 0; }
  .body { margin-top: 8px; }
  .body strong { color: var(--ink); }
</style>

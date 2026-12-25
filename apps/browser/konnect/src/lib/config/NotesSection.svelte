<!--
  A memory's notes: each opens its own screen, and a name makes a new one. `profile` '' is the
  person's own memory, which every agent of theirs in the team keeps; a profile's is kept by the
  agents that run with it. Two ways:

  - on a profile's page, a disclosure (docs/plans/konnect-control-board.md, step 3): closed at
    first, and the notes are read when it opens, not with the page;
  - `page`: the whole of a screen that is the memory's own (Memory), read as it opens.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { asName, noteNameProblem, saidOf } from '../agent-config.ts';
  import { notesQuery } from '../queries.svelte.ts';
  import { noteHref } from '../routes.ts';
  import Field from './Field.svelte';

  interface Props { team: string; profile: string; title: string; page?: boolean }
  let { team, profile, title, page = false }: Props = $props();

  let open = $state(untrack(() => page));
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

{#snippet body()}
  <p class="k-body">{profile ? `What your agents that run with ${profile} keep between runs, on top of your own memory.` : `What every agent of yours in ${team} keeps between runs.`} They see each note's one-line summary as they start, and open the note when they need it.</p>
  <p class="k-body">You and your agents can both write notes. Never keep a password or a token in one.</p>
  <p class="k-body" data-testid="notes-when">A note is kept as soon as you save it. A running agent isn't told: it finds the note when it next looks at its memory, or when it next starts.</p>
  <div class="k-card" data-testid="notes-list">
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
{/snippet}

{#if page}
  <section class="k-section" aria-label={title} data-testid="notes{profile ? `-${profile}` : ''}">{@render body()}</section>
{:else}
  <details bind:open data-testid="notes{profile ? `-${profile}` : ''}">
    <summary data-testid="memory"><Icon name="note" /><span class="k-row-label">{title}</span><span class="k-row-detail">notes its agents keep between runs</span><span class="chev"><Icon name="chevron" size={16} /></span></summary>
    {#if open}<div class="k-section body">{@render body()}</div>{/if}
  </details>
{/if}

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
</style>

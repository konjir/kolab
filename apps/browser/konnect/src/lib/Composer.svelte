<!--
  The composer (the Expo app's src/Composer.tsx): `@` completes people and agents, after `groups`,
  a channel's group mentions (`@agents`, `@humans`, each with what it means and how many); `#` opens the
  picker of things in the team (docs/plans/konnect-references.md: channels, artifacts and files,
  @konjir/browser-items' ItemPicker, searched in `to`, the conversation written in), and where the
  app has no references, completes channels. A count shows near the 32,000-character limit; Send is
  off when there is nothing to send or too much. A reply shows what it answers, with a way to drop
  it. With a keyboard of the machine's own, Enter sends and Shift+Enter breaks the line; while
  names are offered, the arrow keys move through them, Enter or Tab takes the one marked and Escape
  puts them away. In the `#` picker Tab takes the row marked, but Enter only one the arrow keys
  marked, or a channel whose name starts with what is typed (enterPicks): otherwise it sends, so
  `fixed in #1` goes as written. A phone's keyboard has no Enter to spare: its Enter breaks the line.

  A channel picked goes in as `#name`; an artifact or a file as its markdown link, `[title](link)`,
  which Backspace just after deletes whole, and whose address the caret never rests in. `linkTo()`
  opens the same picker as a sheet with a search field of its own (the attach menu's Link to…, for
  a phone), and what is picked goes in where the caret was.
  `attach`, before the field: the conversation's attach button (uploads, artifacts). `tray`, above
  the field: the files attached to the message (uploads), and `files`, how they stand: a message
  with files ready goes without words, and none goes while a file is still going up. A paste goes
  to `onPaste` first, which may take its files. `room`: the most characters the words may have
  beside the files' lines (each file's two lines count against the message's limit); without
  files, the limit itself. `text`, bound, is kept by the parent (Activity's reply, whose words
  outlive it).
-->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import { ItemPicker, caretOutside, deleteRefBefore, insertRef, isCreateRow, maybeItems, type Item } from '@konjir/browser-items';
  import { toast } from './toast.svelte.ts';
  import { MAX_MESSAGE_TEXT, textLength } from '@konjir/types';
  import { complete, completing, enterPicks, nameOptions, suggestions, type GroupOption } from './names.ts';
  import { quoteOf } from './thread.ts';

  interface Props {
    people: string[];
    /** A channel's group mentions, offered first for `@`; none in a direct conversation. */
    groups?: GroupOption[];
    channels: string[];
    placeholder: string;
    /** What is being answered; `id`, the message's, has the field take the focus as it is answered (without, the parent calls `focus`); `mentions`: sending mentions its sender (a channel's reply to an agent), and the strip says so. */
    replyTo?: { id?: string; from: string; message: string; mentions?: boolean };
    onCancelReply: () => void;
    onSend: (text: string) => void;
    attach?: Snippet;
    tray?: Snippet;
    files?: 'none' | 'ready' | 'busy';
    room?: number;
    onPaste?: (e: ClipboardEvent) => void;
    /** The conversation written in, as sending names it (`#general`, or a member): the picker's items there come first. */
    to?: string;
    /** The words written, for a parent that keeps them. */
    text?: string;
  }
  let { people, groups = [], channels, placeholder, replyTo, onCancelReply, onSend, attach, tray, files = 'none', onPaste, room = MAX_MESSAGE_TEXT, to, text = $bindable('') }: Props = $props();
  const items = maybeItems();

  /** The count shows once the message is within this many characters of the limit. */
  const NEAR = 2_000;
  let cursor = $state(0);
  let dismissed = $state(false);
  let field = $state<HTMLTextAreaElement>();
  const hardKeyboard = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

  const at = $derived(completing(text, cursor));
  // `#` with references: the picker; else names, `@` people or `#` channels.
  const picking = $derived(!!at && !dismissed && at.kind === '#' && !!items);
  const options = $derived(at && !dismissed && !picking ? (at.kind === '@' ? nameOptions(at.query, people, groups) : suggestions(at.query, channels)) : []);
  const groupOf = (name: string) => (at?.kind === '@' ? groups.find((g) => g.name === name) : undefined);
  let found = $state<Item[]>([]);
  let fresh = $state(false);
  let active = $state(0);
  /** Whether the arrow keys have moved the picker's mark since this word was typed. */
  let moved = $state(false);
  $effect(() => { void at?.kind; void at?.query; active = 0; moved = false; });
  // New results: the mark starts again at the first, as the rows under it have changed.
  $effect(() => { void found; untrack(() => { active = 0; moved = false; }); });
  const length = $derived(textLength(text));
  const limit = $derived(Math.max(0, Math.min(room, MAX_MESSAGE_TEXT)));
  const over = $derived(length > limit);
  /** Files take some of the message's room. */
  const shared = $derived(limit < MAX_MESSAGE_TEXT);
  const canSend = $derived((text.trim().length > 0 || files === 'ready') && files !== 'busy' && !over);

  // The field grows with what is written, up to its maximum, then scrolls.
  $effect(() => {
    void text;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 180)}px`;
  });
  // Once for each message answered: what is said of it may change (its sender's name) while the person is elsewhere.
  const answering = $derived(replyTo?.id);
  $effect(() => { if (answering) field?.focus(); });
  export function focus() { field?.focus(); }

  const write = (next: string) => { text = next; dismissed = false; };
  function send() {
    if (!canSend) return;
    onSend(text);
    write('');
    cursor = 0;
    field?.focus();
  }
  function caretAt(c: number) {
    cursor = c;
    const f = field;
    if (f) queueMicrotask(() => { f.focus(); f.setSelectionRange(c, c); });
  }
  function take(name: string) {
    if (!at || !field) return;
    const next = complete(text, at, cursor, name);
    write(next.text);
    caretAt(next.cursor);
  }
  /** What a picked item puts in the message: a channel's `#name`, anything else its markdown link. */
  const refOf = (item: Item) => (item.kind === 'channel' ? `#${item.id}` : item.ref);
  /** The picker's Create #name: the channel made (and followed) first; refused, the toast says why and nothing goes in. */
  async function made(item: Item) {
    if (!isCreateRow(item)) return true;
    try { await items?.host.makeChannel?.(item.id); return true; } catch (e) { toast.show(e instanceof Error ? e.message : String(e), { testid: 'create-channel-problem' }); return false; }
  }
  /** A Create #name under way: another pick waits for it, so a second Enter never makes it twice. */
  let creating = false;
  async function pick(item: Item) {
    if (creating || !at || !field) return;
    // Where the reference goes, as it was when picked: what is typed while the channel is made stays.
    const start = at.start;
    const end = cursor;
    const was = text;
    creating = isCreateRow(item);
    try {
      if (!(await made(item))) return;
    } finally { creating = false; }
    if (!field || text.slice(0, end) !== was.slice(0, end)) return;
    const next = insertRef(text, start, end, refOf(item));
    write(next.text);
    caretAt(next.cursor);
  }
  function onkeydown(e: KeyboardEvent) {
    // A word still being composed: an input method's Enter is its own (Safari's ends one with key code 229).
    if (e.isComposing || e.keyCode === 229) return;
    const offered = picking ? found.length : options.length;
    if (offered > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + offered) % offered;
      moved = true;
      return;
    }
    if (picking && at && e.key === 'Tab' && !e.shiftKey && offered > 0) {
      e.preventDefault();
      if (fresh) void pick(found[Math.min(active, offered - 1)]!);
      return;
    }
    if (picking && at && e.key === 'Enter' && !e.shiftKey) {
      const got = enterPicks({ query: at.query, moved, fresh, found, active, channels });
      if (got) { e.preventDefault(); if ('item' in got) void pick(got.item); else take(got.channel); return; }
      // A row marked among results for what was typed before: neither taken nor sent; Enter again once they're in.
      if (moved && !fresh) { e.preventDefault(); return; }
    }
    if (!picking && offered > 0 && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
      e.preventDefault();
      take(options[Math.min(active, offered - 1)]!);
      return;
    }
    if ((picking || offered > 0) && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissed = true; return; }
    if (e.key === 'Backspace' && field && field.selectionStart === field.selectionEnd) {
      const gone = deleteRefBefore(text, field.selectionStart);
      if (gone) { e.preventDefault(); write(gone.text); caretAt(gone.cursor); return; }
    }
    if (!hardKeyboard || e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    send();
  }
  // Where the caret is; one that would rest inside a reference's address goes on past it (back, with the left arrow).
  let lastKey = '';
  const track = (e?: Event) => {
    if (e instanceof KeyboardEvent) lastKey = e.key;
    else if (e?.type === 'click') lastKey = '';
    if (!field) return;
    const c = field.selectionStart ?? text.length;
    if (field.selectionStart === field.selectionEnd) {
      const out = caretOutside(text, c, lastKey === 'ArrowLeft' || lastKey === 'ArrowUp' || lastKey === 'Home' ? 'start' : 'end');
      if (out !== c) field.setSelectionRange(out, out);
      cursor = out;
    } else cursor = c;
  };

  // Link to…: the picker as a sheet, putting what is picked where the caret was.
  let sheet = $state<HTMLDialogElement>();
  let sheetOpen = $state(false);
  let sheetQuery = $state('');
  let sheetFound = $state<Item[]>([]);
  let sheetFresh = $state(false);
  let sheetActive = $state(0);
  let sheetAt = { start: 0, end: 0 };
  export function linkTo() {
    sheetAt = { start: field?.selectionStart ?? text.length, end: field?.selectionEnd ?? text.length };
    sheetQuery = '';
    sheetActive = 0;
    sheetOpen = true;
  }
  $effect(() => {
    if (!sheet) return;
    if (sheetOpen && !sheet.open) { sheet.showModal(); sheet.querySelector<HTMLInputElement>('input')?.focus(); }
    if (!sheetOpen && sheet.open) sheet.close();
  });
  $effect(() => { void sheetQuery; sheetActive = 0; });
  async function sheetPick(item: Item) {
    if (!(await made(item))) return;
    const { start, end } = sheetAt;
    // A word before it keeps a space between.
    const lead = start > 0 && !/\s/.test(text[start - 1]!) ? ' ' : '';
    const next = insertRef(text, start, end, `${lead}${refOf(item)}`);
    sheetOpen = false;
    write(next.text);
    caretAt(next.cursor);
  }
  function sheetKey(e: KeyboardEvent) {
    const n = sheetFound.length;
    if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); sheetActive = (sheetActive + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; }
    else if (e.key === 'Enter') { e.preventDefault(); if (n && sheetFresh) void sheetPick(sheetFound[Math.min(sheetActive, n - 1)]!); }
  }
  /** Puts words in the field, to be sent as they are or changed first (an empty DM's starters). */
  export function fill(words: string) {
    write(words);
    cursor = words.length;
    queueMicrotask(() => { field?.focus(); field?.setSelectionRange(words.length, words.length); });
  }
</script>

<div class="composer">
  {#if picking && at}
    <div class="suggestions picker"><ItemPicker query={at.query} {to} bind:active bind:options={found} bind:fresh onpick={pick} id="composer-picker" /></div>
  {:else if options.length > 0 && at}
    <div class="suggestions" id="composer-names" data-testid="suggestions" role="listbox" aria-label="Names">
      {#each options as name, i (name)}
        <button type="button" role="option" id="composer-names-{i}" data-name="{at.kind}{name}" aria-selected={i === active} class:first={i === active} onpointerdown={(e) => e.preventDefault()} onclick={() => take(name)}>{at.kind}{name}{#if groupOf(name)}{@const g = groupOf(name)!}<span class="group" data-testid="group-{name}"> {g.note} · {g.count}</span>{/if}</button>
      {/each}
    </div>
  {/if}
  {#if replyTo}
    <div class="reply" data-testid="replying">
      <Icon name="reply" size={14} />
      <span>{replyTo.mentions ? 'Replying to and mentioning' : 'Replying to'} {replyTo.from}: {quoteOf(replyTo.message, 60)}</span>
      <button type="button" aria-label="Don't reply" onclick={onCancelReply}><Icon name="close" size={14} /></button>
    </div>
  {/if}
  {@render tray?.()}
  <form class="box" class:attaching={!!attach} onsubmit={(e) => { e.preventDefault(); send(); }}>
    {@render attach?.()}
    <textarea
      bind:this={field}
      bind:value={() => text, (v) => write(v)}
      data-testid="composer"
      rows="1"
      {placeholder}
      aria-label={placeholder}
      enterkeyhint={hardKeyboard ? 'send' : 'enter'}
      {onkeydown}
      aria-autocomplete="list"
      aria-controls={picking ? 'composer-picker' : options.length ? 'composer-names' : undefined}
      aria-activedescendant={picking && found.length ? `composer-picker-${active}` : options.length ? `composer-names-${active}` : undefined}
      oninput={track}
      onkeyup={track}
      onclick={track}
      onpaste={onPaste}
    ></textarea>
    <button type="submit" class="send" data-testid="send" aria-label={files === 'busy' ? 'Send, once the files are up' : 'Send'} disabled={!canSend}><Icon name="send" size={20} weight={2} /></button>
  </form>
  <dialog bind:this={sheet} class="link-sheet" aria-label="Link to…" data-testid="link-sheet" onclose={() => { sheetOpen = false; }}
    onclick={(e) => { if (e.target === sheet) sheetOpen = false; }}>
    {#if sheetOpen}
      <header class="sheet-head">
        <h2>Link to…</h2>
        <button type="button" class="sheet-close" aria-label="Close" onclick={() => { sheetOpen = false; }}><Icon name="close" size={18} /></button>
      </header>
      <input class="k-input" bind:value={sheetQuery} placeholder="Channels, artifacts and files" aria-label="Search channels, artifacts and files"
        autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" onkeydown={sheetKey} data-testid="link-search"
        aria-controls="link-sheet-picker" aria-activedescendant={sheetFound.length ? `link-sheet-picker-${sheetActive}` : undefined} />
      <ItemPicker query={sheetQuery} {to} bind:active={sheetActive} bind:options={sheetFound} bind:fresh={sheetFresh} onpick={sheetPick} id="link-sheet-picker" />
    {/if}
  </dialog>
  {#if over && shared}
    <p class="count over" role="status" data-testid="count">Too long for the files attached: with them, the words may have {limit.toLocaleString()} characters, and these have {length.toLocaleString()}.</p>
  {:else if length > limit - NEAR}
    <p class="count" class:over data-testid="count">{length.toLocaleString()} / {limit.toLocaleString()}</p>
  {/if}
</div>

<style>
  /* The field's line is 22px, padded to the buttons' height (--tap), so one line of words sits on their centre. */
  .composer { position: relative; flex: none; display: flex; flex-direction: column; gap: 6px; padding: 10px 16px 12px; border-top: 1px solid var(--line); background: var(--surface); }
  .box { display: flex; align-items: flex-end; gap: 4px; padding: 4px 4px 4px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface-raised); }
  .box:focus-within { border-color: var(--focus); outline: 2px solid var(--focus); outline-offset: 0; }
  .box.attaching { padding-left: 4px; }
  textarea { box-sizing: border-box; flex: 1; min-width: 0; min-height: var(--tap); max-height: 180px; padding: calc((var(--tap) - 22px) / 2) 4px; border: 0; outline: none; resize: none; background: none; color: var(--ink); font-size: var(--fs-md); line-height: 22px; }
  textarea:focus-visible { outline: none; }
  .send { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--tap); height: var(--tap); padding: 0; border: 0; border-radius: var(--r-md); background: var(--accent); color: var(--on-accent); cursor: pointer; }
  .send:disabled { background: var(--surface-sunken); color: var(--ink-muted); cursor: default; }
  .suggestions { position: absolute; left: 16px; right: 16px; bottom: calc(100% - 4px); display: flex; flex-direction: column; padding: 4px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25); z-index: 5; }
  .suggestions button { min-height: var(--tap); padding: 6px 10px; border: 0; border-radius: var(--r-sm); background: none; text-align: left; font-family: var(--font-mono); font-size: var(--fs-sm); cursor: pointer; }
  .suggestions button:hover { background: color-mix(in srgb, var(--accent-soft) 55%, transparent); }
  .suggestions button.first { background: var(--accent-soft); }
  .suggestions .group { margin-left: 10px; font-family: var(--font-sans); font-size: var(--fs-xs); color: var(--ink-muted); }
  /* A picker's rows read best at a list's width, not the field's on a wide desk. */
  .suggestions.picker { right: auto; width: min(560px, calc(100% - 32px)); padding: 0; }
  /* Link to…: the picker as a sheet at the foot of the window, as a message's actions are. */
  .link-sheet { box-sizing: border-box; width: 100vw; max-width: 560px; max-height: 80dvh; margin: auto auto 0; padding: 8px 8px calc(8px + env(safe-area-inset-bottom, 0px)); border: 1px solid var(--line-strong); border-bottom: 0; border-radius: var(--r-xl) var(--r-xl) 0 0; background: var(--surface-raised); color: var(--ink); }
  .link-sheet[open] { display: flex; flex-direction: column; gap: 8px; }
  .link-sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .sheet-head { display: flex; align-items: center; justify-content: space-between; padding: 0 4px 0 8px; }
  .sheet-head h2 { margin: 0; font-size: var(--fs-lg); font-weight: 700; }
  .sheet-close { display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--ink-muted); cursor: pointer; }
  .sheet-close:hover { background: var(--accent-soft); color: var(--ink); }
  .link-sheet .k-input { margin: 0 4px; }
  .link-sheet :global(.ki-picker) { max-height: none; flex: 1; min-height: 120px; }
  @media (prefers-reduced-motion: no-preference) { .link-sheet[open] { animation: k-sheet 180ms var(--ease); } }
  @keyframes k-sheet { from { transform: translateY(24px); opacity: 0; } }
  .reply { display: flex; align-items: center; gap: 6px; padding: 0 4px; color: var(--ink-muted); font-size: var(--fs-sm); }
  .reply span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .reply button { display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); margin: calc((var(--tap) - 22px) / -2) 0; padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--accent); cursor: pointer; }
  .reply button:hover { background: var(--accent-soft); }
  .count { align-self: flex-end; margin: 0; font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--ink-muted); }
  .count.over { color: var(--boundary); }
  @media (pointer: coarse) { textarea { font-size: 16px; } }
  @media (prefers-reduced-motion: no-preference) { .suggestions { animation: k-rise 120ms var(--ease); } }
</style>

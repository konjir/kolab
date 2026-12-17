<!--
  The composer (the Expo app's src/Composer.tsx): `@` completes people and agents, `#` channels; a
  count shows near the 32,000-character limit; Send is off when there is nothing to send or too
  much. A reply shows what it answers, with a way to drop it. With a keyboard of the machine's own,
  Enter sends and Shift+Enter breaks the line; while names are offered, Enter or Tab takes the first
  and Escape puts them away. A phone's keyboard has no Enter to spare: its Enter breaks the line.
  `attach`, before the field: the conversation's attach button (uploads, artifacts). `tray`, above
  the field: the files attached to the message (uploads), and `files`, how they stand: a message
  with files ready goes without words, and none goes while a file is still going up. A paste goes
  to `onPaste` first, which may take its files. `room`: the most characters the words may have
  beside the files' lines (each file's two lines count against the message's limit); without
  files, the limit itself.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import { MAX_MESSAGE_TEXT, textLength } from '@konjir/types';
  import { complete, completing, suggestions } from './names.ts';
  import { quoteOf } from './thread.ts';

  interface Props {
    people: string[];
    channels: string[];
    placeholder: string;
    replyTo?: { from: string; message: string };
    onCancelReply: () => void;
    onSend: (text: string) => void;
    attach?: Snippet;
    tray?: Snippet;
    files?: 'none' | 'ready' | 'busy';
    room?: number;
    onPaste?: (e: ClipboardEvent) => void;
  }
  let { people, channels, placeholder, replyTo, onCancelReply, onSend, attach, tray, files = 'none', onPaste, room = MAX_MESSAGE_TEXT }: Props = $props();

  /** The count shows once the message is within this many characters of the limit. */
  const NEAR = 2_000;
  let text = $state('');
  let cursor = $state(0);
  let dismissed = $state(false);
  let field = $state<HTMLTextAreaElement>();
  const hardKeyboard = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

  const at = $derived(completing(text, cursor));
  const options = $derived(at && !dismissed ? suggestions(at.query, at.kind === '@' ? people : channels) : []);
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
  $effect(() => { if (replyTo) field?.focus(); });

  const write = (next: string) => { text = next; dismissed = false; };
  function send() {
    if (!canSend) return;
    onSend(text);
    write('');
    cursor = 0;
    field?.focus();
  }
  function take(name: string) {
    if (!at || !field) return;
    const next = complete(text, at, cursor, name);
    write(next.text);
    cursor = next.cursor;
    const f = field;
    queueMicrotask(() => { f.focus(); f.setSelectionRange(next.cursor, next.cursor); });
  }
  function onkeydown(e: KeyboardEvent) {
    // A word still being composed: an input method's Enter is its own (Safari's ends one with key code 229).
    if (e.isComposing || e.keyCode === 229) return;
    if (options.length > 0 && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { e.preventDefault(); take(options[0]!); return; }
    if (options.length > 0 && e.key === 'Escape') { e.preventDefault(); dismissed = true; return; }
    if (!hardKeyboard || e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    send();
  }
  const track = () => { cursor = field?.selectionStart ?? text.length; };
  /** Puts words in the field, to be sent as they are or changed first (an empty DM's starters). */
  export function fill(words: string) {
    write(words);
    cursor = words.length;
    queueMicrotask(() => { field?.focus(); field?.setSelectionRange(words.length, words.length); });
  }
</script>

<div class="composer">
  {#if options.length > 0 && at}
    <div class="suggestions" data-testid="suggestions" role="listbox" aria-label="Names">
      {#each options as name, i (name)}
        <button type="button" role="option" aria-selected={i === 0} class:first={i === 0} onclick={() => take(name)}>{at.kind}{name}</button>
      {/each}
    </div>
  {/if}
  {#if replyTo}
    <div class="reply" data-testid="replying">
      <Icon name="reply" size={14} />
      <span>Replying to {replyTo.from}: {quoteOf(replyTo.message, 60)}</span>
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
      oninput={track}
      onkeyup={track}
      onclick={track}
      onpaste={onPaste}
    ></textarea>
    <button type="submit" class="send" data-testid="send" aria-label={files === 'busy' ? 'Send, once the files are up' : 'Send'} disabled={!canSend}><Icon name="send" size={20} weight={2} /></button>
  </form>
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
  .suggestions button:hover, .suggestions button.first { background: var(--accent-soft); }
  .reply { display: flex; align-items: center; gap: 6px; padding: 0 4px; color: var(--ink-muted); font-size: var(--fs-sm); }
  .reply span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .reply button { display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); margin: calc((var(--tap) - 22px) / -2) 0; padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--accent); cursor: pointer; }
  .reply button:hover { background: var(--accent-soft); }
  .count { align-self: flex-end; margin: 0; font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--ink-muted); }
  .count.over { color: var(--boundary); }
  @media (pointer: coarse) { textarea { font-size: 16px; } }
  @media (prefers-reduced-motion: no-preference) { .suggestions { animation: k-rise 120ms var(--ease); } }
</style>

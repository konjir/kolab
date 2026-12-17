<!--
  The popover that pins a message, or changes a pin (docs/plans/konnect-pins.md, "On the message
  itself"): a label and an end date, both optional, and Enter in the label pins at once. On a desk
  it opens by what opened it (a message's Pin, a pin's Edit), on a phone as a sheet at the foot of
  the window. The app places it once, in its team layout; the module's pieces open it (PinsUi.edit).
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { pinsUi } from './context.svelte.ts';
  import { changed } from './queries.svelte.ts';
  import { LABEL_MAX, UNTIL_CHOICES, dateValue, untilOf, untilShort, type UntilChoice } from './words.ts';

  const ui = pinsUi();
  const qc = useQueryClient();
  let dialog = $state<HTMLDialogElement>();
  let labelField = $state<HTMLInputElement>();
  let label = $state('');
  let choice = $state<UntilChoice | 'keep'>('never');
  let date = $state('');
  let busy = $state(false);
  let problem = $state<string>();
  let place = $state<{ top: number; left: number }>();
  const editing = $derived(ui.editing);
  const pin = $derived(editing?.pin);
  const today = $derived(dateValue(ui.now));
  const yearOn = $derived(dateValue(ui.now + 365 * 86_400_000));

  // Opened: its fields as the pin has them (a new one's empty), placed by what opened it.
  $effect(() => {
    const e = editing;
    if (!dialog) return;
    if (!e) { if (dialog.open) dialog.close(); return; }
    label = e.pin?.label ?? '';
    choice = e.pin?.until ? 'keep' : 'never';
    date = '';
    problem = undefined;
    busy = false;
    place = undefined;
    const r = e.anchor?.isConnected ? e.anchor.getBoundingClientRect() : undefined;
    if (r && matchMedia('(min-width: 601px)').matches) {
      const w = 340, h = 300;
      const left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12));
      const top = r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(12, r.top - h - 8);
      place = { top, left };
    }
    if (!dialog.open) dialog.showModal();
    void tick().then(() => {
      if (e.focus === 'until') dialog?.querySelector<HTMLElement>('[name="until"]:checked')?.focus();
      else { labelField?.focus(); labelField?.select(); }
    });
  });

  const close = () => {
    const back = ui.editing?.anchor;
    ui.editing = undefined;
    if (back?.isConnected) back.focus();
  };
  const until = $derived(choice === 'keep' ? undefined : untilOf(choice, date, ui.now));
  const ready = $derived(choice !== 'date' || until !== undefined);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const at = editing;
    if (!at || busy) return;
    if (!ready) { problem = 'Choose a date after today, up to a year from now.'; return; }
    busy = true; problem = undefined;
    const words = { label: label.trim() || null, ...(choice === 'keep' ? {} : { until }) };
    try {
      if (at.pin) await ui.host.api.change(at.message, words);
      else await ui.host.api.pin(at.message, { to: at.to, label: words.label ?? undefined, until: words.until ?? undefined });
      void changed(qc, ui.host.team);
      close();
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally { busy = false; }
  }
</script>

<dialog bind:this={dialog} class="kp-editor" class:placed={!!place} style:top={place ? `${place.top}px` : undefined} style:left={place ? `${place.left}px` : undefined}
  aria-labelledby="kp-editor-title" data-testid="pin-editor"
  onclose={() => { if (ui.editing) ui.editing = undefined; }}
  onclick={(e) => { if (e.target === dialog) close(); }}>
  {#if editing}
    <form onsubmit={submit}>
      <h2 id="kp-editor-title">{pin ? 'Change pin' : 'Pin message'}</h2>
      <label class="field">
        <span>Label <span class="optional">(optional)</span></span>
        <input bind:this={labelField} bind:value={label} maxlength={LABEL_MAX} autocomplete="off" enterkeyhint="done"
          placeholder="What it is, in a few words" data-testid="pin-label" />
      </label>
      <fieldset>
        <legend>Unpin</legend>
        <div class="choices">
          {#if pin?.until}
            <label class="choice"><input type="radio" name="until" value="keep" bind:group={choice} /><span>{untilShort(pin.until, ui.now)}</span></label>
          {/if}
          {#each UNTIL_CHOICES as c (c.key)}
            <label class="choice"><input type="radio" name="until" value={c.key} bind:group={choice} data-testid="pin-until-{c.key}" /><span>{c.label}</span></label>
          {/each}
        </div>
        {#if choice === 'date'}
          <input type="date" class="date" bind:value={date} min={today} max={yearOn} aria-label="Unpin on" data-testid="pin-until-date" />
        {/if}
      </fieldset>
      {#if problem}<p class="problem" role="alert" data-testid="pin-problem">{problem}</p>{/if}
      <div class="buttons">
        <button type="button" class="kb line" onclick={close}>Cancel</button>
        <button type="submit" class="kb fill" disabled={busy} data-testid="pin-save">{pin ? 'Save' : 'Pin'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  .kp-editor { box-sizing: border-box; width: min(340px, calc(100vw - 24px)); padding: 16px; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface-raised); color: var(--ink); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25); }
  .kp-editor.placed { position: fixed; margin: 0; }
  .kp-editor::backdrop { background: rgba(10, 9, 6, 0.25); }
  form { display: flex; flex-direction: column; gap: 14px; }
  h2 { margin: 0; font-size: var(--fs-lg); font-weight: 700; }
  .field { display: flex; flex-direction: column; gap: 4px; }
  .field > span, legend { font-size: var(--fs-sm); font-weight: 600; color: var(--ink-muted); }
  .optional { font-weight: 400; }
  .field input, .date { box-sizing: border-box; width: 100%; min-height: var(--tap); padding: 0 10px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface); color: var(--ink); font: inherit; font-size: var(--fs-md); }
  fieldset { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; border: 0; }
  legend { padding: 0; margin-bottom: 6px; }
  .choices { display: flex; flex-wrap: wrap; gap: 6px; }
  .choice { position: relative; display: inline-flex; }
  .choice input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
  .choice span { display: inline-flex; align-items: center; min-height: 32px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: var(--r-full); font-size: var(--fs-sm); color: var(--ink); white-space: nowrap; }
  .choice:hover span { background: var(--accent-soft); }
  .choice input:checked + span { border-color: var(--accent); background: var(--accent-soft-strong); font-weight: 600; }
  .choice input:focus-visible + span { outline: 2px solid var(--focus); outline-offset: 2px; }
  .problem { margin: 0; font-size: var(--fs-sm); color: var(--boundary); }
  .buttons { display: flex; justify-content: flex-end; gap: 8px; }
  /* A phone: a sheet at the foot of the window, its fields at a size that doesn't zoom the page. */
  @media (max-width: 600px) {
    .kp-editor { width: 100vw; max-width: 100vw; margin: auto 0 0; padding: 16px 16px calc(16px + env(safe-area-inset-bottom, 0px)); border-bottom: 0; border-radius: var(--r-xl) var(--r-xl) 0 0; }
    .kp-editor::backdrop { background: rgba(10, 9, 6, 0.55); }
    .field input, .date { font-size: 16px; }
    .choice span { min-height: var(--tap); }
    .buttons > * { flex: 1; }
  }
  @keyframes rise { from { opacity: 0; transform: translateY(4px); } }
  @media (prefers-reduced-motion: no-preference) { .kp-editor[open] { animation: rise 120ms cubic-bezier(0.2, 0, 0, 1); } }
</style>

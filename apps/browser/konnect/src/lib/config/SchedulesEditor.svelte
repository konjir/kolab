<!--
  A profile's schedules: each by its name, when it runs in words, its next time (for one that has
  one: `every` counts from when its agent last ran it) and its last, with add, edit and remove, as
  McpServers has them. The form offers the times most people want, and a cron line for the rest,
  and says the next times it would run as it is filled in. It is checked as the service checks it;
  what it makes goes in the draft, which the page saves with the rest.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { MAX_SCHEDULES, MAX_SCHEDULE_WORDS, type ProfileSchedule } from '@konjir/types';
  import { whenOf } from '../agent-config.ts';
  import Field from './Field.svelte';
  import { clockSaid, DAYS, emptySchedule, formOf, nextRuns, REPEAT_NAMES, REPEATS, scheduleOf, scheduleProblem, whenSaid, type Schedule, type ScheduleForm } from './schedules.ts';

  interface Props {
    value: Schedule[];
    /** The profile's as last read, for when each last ran. */
    kept: readonly ProfileSchedule[];
    testid: string;
    onchange: (next: Schedule[]) => void;
    /** Whether the form is open with something typed that isn't in the list yet. */
    writing?: boolean;
  }
  let { value, kept, testid, onchange, writing = $bindable(false) }: Props = $props();
  const id = $props.id();

  /** The schedule being written: `editing`, its name before, or undefined for a new one. */
  let open = $state<{ form: ScheduleForm; editing?: string }>();
  let problem = $state<string>();
  /** The form as it opened, to tell whether anything was typed. */
  let opened = '';
  $effect(() => { writing = !!open && JSON.stringify(open.form) !== opened; });
  const others = $derived(value.map((s) => s.name).filter((n) => n !== open?.editing));
  const lastOf = (name: string) => kept.find((s) => s.name === name)?.last_run;
  const next = $derived(open ? nextRuns(scheduleOf(open.form), 3) : []);
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();

  function begin(form: ScheduleForm, editing?: string) { opened = JSON.stringify(form); open = { form, editing }; problem = undefined; }
  const add = () => begin(emptySchedule());
  const edit = (s: Schedule) => open?.editing === s.name ? undefined : begin(formOf(s), s.name);
  function cancel() { open = undefined; problem = undefined; }
  function done() {
    if (!open) return;
    const form = $state.snapshot(open.form) as ScheduleForm;
    problem = scheduleProblem(form, others);
    if (problem) return;
    const s = scheduleOf(form);
    const at = open.editing === undefined ? -1 : value.findIndex((x) => x.name === open!.editing);
    onchange(at < 0 ? [...value, s] : value.map((x, i) => (i === at ? s : x)));
    open = undefined;
  }
  function remove(name: string) {
    onchange(value.filter((s) => s.name !== name));
    if (open?.editing === name) cancel();
  }
</script>

<div class="k-card" data-testid={testid}>
  {#if value.length === 0}<p class="k-hint">None. It works only when a message wakes it.</p>{/if}
  {#each value as s (s.name)}
    {@const at = nextRuns(s)[0]}
    {@const last = lastOf(s.name)}
    <div class="k-row" data-testid="profile-schedule-{s.name}">
      <Icon name="history" />
      <button type="button" class="label-button" data-testid="{testid}-{s.name}-edit" disabled={writing && open?.editing !== s.name} onclick={() => edit(s)}>
        <span class="k-row-label">{s.name}<span class="sub when">{whenSaid(s)}</span><span class="sub words">{s.words}</span>
          {#if at || last}<span class="sub">{[at ? `Next ${clockSaid(at)}` : '', last ? `last ran ${whenOf(last)}` : ''].filter(Boolean).join(' · ')}</span>{/if}</span>
      </button>
      <button type="button" class="icon-button" aria-label="Remove {s.name}" data-testid="{testid}-{s.name}-remove" onclick={() => remove(s.name)}><Icon name="delete" /></button>
    </div>
  {/each}
  {#if !open && value.length < MAX_SCHEDULES}
    <button type="button" class="k-row" data-testid="{testid}-add" onclick={add}><Icon name="add" /><span class="k-row-label">Add a schedule</span></button>
  {/if}
</div>

{#if open}
  {@const f = open.form}
  <div class="k-card form" data-testid="{testid}-form">
    <p class="k-section-title inner">{open.editing === undefined ? 'A new schedule' : `Schedule ${open.editing}`}</p>
    <Field testid="schedule-name" label="Name" bind:value={f.name} placeholder="Its name: morning-ci, say" plain />
    <div class="when-row">
      <div class="segments" role="radiogroup" aria-label="How often it runs">
        {#each REPEATS as r (r)}<button type="button" role="radio" aria-checked={f.repeat === r} data-testid="schedule-{r}" onclick={() => { f.repeat = r; problem = undefined; }}>{REPEAT_NAMES[r]}</button>{/each}
      </div>
      <div class="fields">
        {#if f.repeat === 'weekly'}
          <label>On <select class="k-input" data-testid="schedule-day" bind:value={f.day}>{#each DAYS as d, i (d)}<option value={i}>{d}</option>{/each}</select></label>
        {/if}
        {#if f.repeat === 'every'}
          <label>Every <input class="k-input short" data-testid="schedule-every" bind:value={f.every} placeholder="30m, 2h or 1d" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
          <label class="check"><input type="checkbox" data-testid="schedule-while-idle" bind:checked={f.while_idle} /> Only after it has been idle that long</label>
        {:else}
          {#if f.repeat === 'cron'}
            <label>Cron <input class="k-input mono" data-testid="schedule-cron" bind:value={f.cron} placeholder="0 9 * * 1-5" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
          {:else}
            <label>At <input class="k-input" type="time" data-testid="schedule-time" bind:value={f.time} /></label>
          {/if}
          <label>In <input class="k-input" list="{id}-zones" data-testid="schedule-tz" bind:value={f.tz} placeholder="Europe/Paris" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
        {/if}
      </div>
      <p class="sub" data-testid="schedule-next">{#if f.repeat === 'every'}Counted from when it last ran, while the agent is running.{:else if next.length}Next, by your clock: {next.map(clockSaid).join('; ')}.{:else}No next time: check the time and the zone.{/if}</p>
    </div>
    <Field testid="schedule-words" label="What to do" bind:value={f.words} placeholder="Check the main branch's CI. If something is red, find the commit that broke it and tell me." max={MAX_SCHEDULE_WORDS} lines={3} />
    {#if problem}<p class="k-problem pad" role="alert" data-testid="schedule-problem">{problem}</p>{/if}
    <div class="actions">
      <button type="button" class="kb fill" data-testid="schedule-done" onclick={done}>{open.editing === undefined ? 'Add it' : 'Keep the change'}</button>
      <button type="button" class="kb line" data-testid="schedule-cancel" onclick={cancel}>Cancel</button>
    </div>
    <datalist id="{id}-zones">{#each zones as z (z)}<option value={z}></option>{/each}</datalist>
  </div>
{/if}

<style>
  .sub { display: block; margin: 0; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow-wrap: anywhere; }
  .when { color: var(--ink); }
  .words { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .label-button { flex: 1; min-width: 0; display: flex; background: none; border: 0; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .icon-button { display: inline-flex; align-items: center; justify-content: center; min-width: var(--tap); min-height: var(--tap); background: none; border: 0; padding: 6px; color: var(--ink-muted); cursor: pointer; }
  .icon-button:hover { color: var(--boundary); }
  .form { margin-top: 4px; }
  .inner { padding: 12px 14px 0; }
  .when-row { display: flex; flex-direction: column; gap: 10px; padding: 10px 14px; }
  .segments { display: flex; flex-wrap: wrap; gap: 6px; }
  .segments button { min-height: var(--tap); padding: 0 12px; border: 1px solid var(--line-strong); border-radius: var(--r-full); background: none; font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
  .segments button:hover { background: var(--accent-soft); }
  .segments button[aria-checked='true'] { border-color: var(--accent); background: var(--accent); color: var(--on-accent); font-weight: 600; }
  .fields { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; }
  .fields label { display: inline-flex; align-items: center; gap: 8px; font-size: var(--fs-sm); }
  .fields .short { width: 9em; }
  .fields [type='time'] { min-width: 9em; }
  .fields .mono { font-family: var(--font-mono); font-size: var(--fs-sm); }
  .check input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); }
  .pad { padding: 0 14px; }
  .actions { display: flex; gap: 12px; padding: 12px 14px; }
</style>

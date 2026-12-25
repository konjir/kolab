<!--
  Get start command (docs/plans/konnect-control-board.md, step 1): it starts nothing itself, and says so. A dialog that opens as it is
  mounted, so the person's profiles and teams are read when it opens, not with the page. In it, the
  command to run on a machine (docs/plans/konnect-agent-config.md, 13): an agent (one of the
  person's in the team that has stopped, or a new name: one that is running has nothing to start,
  and is left out and said to be), a profile (the agent's own first, any other of theirs, or
  none) and a harness, and the line they make, with a Copy button. Running it makes the profile the
  agent's own. `agent` fixes the agent (its page); `profile` starts with that profile chosen (the
  profile's page). On a desk it is a popover under `anchor`, the button that opened it (Escape or a
  click outside closes it); narrower, a sheet with Done, as the team menu is.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import { HARNESS_NAMES, HARNESSES, type Harness } from '@konjir/types';
  import { OPENCODE2_SAID, asName, harnessCannot, panelLine, runProfiles } from '../agent-config.ts';
  import { desk } from '../desk.svelte.ts';
  import { myAgentsQuery, myTeamsQuery, profilesQuery } from '../queries.svelte.ts';
  import Choice from './Choice.svelte';
  import Field from './Field.svelte';
  import { needsOnMachine } from './harness-fit.ts';

  interface Props { team: string; agent?: string; profile?: string; anchor?: HTMLElement; onclose: () => void }
  let { team, agent: fixedAgent, profile: startProfile, anchor, onclose }: Props = $props();

  let dialog = $state<HTMLDialogElement>();
  /** Where the popover goes at a desk: under its button, from its left edge or else to its right one, and as far up as keeps it on screen. */
  let at = $state<{ top: number; left: number }>();
  $effect(() => {
    if (!dialog || dialog.open) return;
    const r = anchor?.getBoundingClientRect();
    if (r) at = { top: Math.max(12, Math.min(r.bottom + 6, window.innerHeight - 560)), left: r.left + 392 <= window.innerWidth ? r.left : Math.max(12, r.right - 380) };
    dialog.showModal();
  });

  const agents = myAgentsQuery(() => team);
  const profiles = profilesQuery(() => team);
  const teams = myTeamsQuery();
  const all = $derived((agents.data?.agents ?? []).flatMap((a) => (a.label ? [{ label: a.label, profile: a.profile ?? null, running: !!a.state }] : [])).sort((a, b) => a.label.localeCompare(b.label)));
  /** The ones offered: those that have stopped (Lee, 2026-12-25: a running agent isn't offered its start command). */
  const labels = $derived(all.filter((l) => !l.running));
  const running = $derived(all.filter((l) => l.running).map((l) => l.label));

  /** The agent typed or chosen: undefined until the person picks one, when the first of theirs is offered. */
  let picked = $state<string>();
  let typed = $state('');
  const agent = $derived(fixedAgent ?? (typed || picked || labels[0]?.label || ''));
  const kept = $derived(all.find((l) => l.label === agent)?.profile);
  /** The profile chosen: undefined follows what the agent keeps; null is none. */
  let chosenProfile = $state<string | null | undefined>(untrack(() => startProfile));
  const profile = $derived(chosenProfile !== undefined ? chosenProfile : (kept ?? null));
  /** The harness last chosen in this browser, else Claude Code. */
  const KEPT = 'konnect.harness';
  const keptHarness = (): Harness => { try { return HARNESSES.find((h) => h === localStorage.getItem(KEPT)) ?? 'claude'; } catch { return 'claude'; } };
  let harness = $state<Harness>(keptHarness());
  function choose(h: Harness) { harness = h; try { localStorage.setItem(KEPT, h); } catch { /* kept for this dialog alone */ } }

  const offered = $derived(runProfiles(profiles.data ?? [], kept));
  const made = $derived(panelLine({ agent, harness, profile, kept, team, teams: teams.data?.teams.length ?? 1 }));
  const chosenNow = $derived(profile ? profiles.data?.find((p) => p.name === profile) : undefined);
  const cannot = $derived(harnessCannot(harness, chosenNow));
  const needs = $derived(needsOnMachine(chosenNow?.mcp ?? []).map((n) => n.name));

  /**
   * A click on the backdrop closes it, when the press began there too: a selection of the command
   * dragged out past the dialog's edge ends in a click on the dialog as well, and closes nothing.
   */
  let pressed: EventTarget | null = null;
  const press = (e: PointerEvent) => { pressed = e.target; };
  const outside = (e: MouseEvent) => { if (e.target === dialog && pressed === dialog) dialog?.close(); };

  let copied = $state(false);
  async function copy() {
    if (!('line' in made)) return;
    try { await navigator.clipboard.writeText(made.line); copied = true; setTimeout(() => { copied = false; }, 2000); } catch { /* no clipboard here: the command is on the page to select */ }
  }
</script>

<dialog bind:this={dialog} class="sheet" class:pop={desk.current && !!at} style:--top="{at?.top ?? 0}px" style:--left="{at?.left ?? 0}px" aria-labelledby="run-title" data-testid="run-command"
  {onclose} onpointerdown={press} onclick={outside}>
  <div class="run">
    <div class="head">
      <h2 id="run-title">{fixedAgent !== undefined ? `Command to start ${fixedAgent}` : startProfile ? `Command to start an agent with ${startProfile}` : 'Command to start an agent'}</h2>
      <button type="button" class="done" class:hidden={desk.current} data-testid="run-command-done" onclick={() => dialog?.close()}>Done</button>
    </div>
    <p class="small" data-testid="run-command-how">This doesn't start the agent. Choose how it should run, copy the command, and run it in a terminal on the machine where the agent will work. That machine needs konnect's command line.</p>
    {#if fixedAgent === undefined}
      <h3 class="k-section-title">Agent</h3>
      <div class="k-card" role="radiogroup" aria-label="Agent" data-testid="run-agent">
        {#each labels as l (l.label)}
          <Choice testid="run-agent-{l.label}" label={l.label} detail={l.profile ? `Runs with ${l.profile}` : undefined} chosen={!typed && agent === l.label} onchoose={() => { picked = l.label; typed = ''; chosenProfile = startProfile; }} />
        {/each}
        <Field testid="run-agent-new" label="A new agent's name" bind:value={typed} oninput={(v) => { typed = asName(v); chosenProfile = startProfile; }} placeholder={labels.length ? 'Or a new agent: researcher-2' : 'Its name: researcher'} plain />
      </div>
      {#if running.length}<p class="small" data-testid="run-agent-running">Not listed, since {running.length === 1 ? 'it is' : 'they are'} running already: {running.join(', ')}.</p>{/if}
    {/if}
    <h3 class="k-section-title">Profile</h3>
    <div class="k-card" role="radiogroup" aria-label="Profile" data-testid="run-profile">
      {#each offered as p (p.name)}
        <Choice testid="run-profile-{p.name}" label={p.name} detail={p.kept ? `${agent} runs with it now` : p.purpose} chosen={profile === p.name} onchoose={() => { chosenProfile = p.name; }} />
      {/each}
      <Choice testid="run-profile-none" label="None" detail="Only your own instructions and memory. It asks before it changes anything." chosen={profile === null} onchoose={() => { chosenProfile = null; }} />
    </div>
    <h3 class="k-section-title">Run it in</h3>
    <div class="k-card harness" role="radiogroup" aria-label="Run it in" data-testid="run-harness">
      {#each HARNESSES as h (h)}
        <button type="button" role="radio" aria-checked={harness === h} data-testid="run-harness-{h}" onclick={() => choose(h)}>{HARNESS_NAMES[h]}</button>
      {/each}
    </div>
    {#each cannot as line, i (i)}<p class="k-notice" data-testid="run-cannot"><Icon name="info" />{line}</p>{/each}
    {#if needs.length}<p class="small" data-testid="run-needs">Its MCP servers need {#each needs as n, i (n)}{i ? ', ' : ''}<code>{n}</code>{/each} set on that machine.</p>{/if}
    {#if harness === 'opencode'}<p class="small" data-testid="run-opencode2">{OPENCODE2_SAID}</p>{/if}
    <div class="foot">
    {#if 'line' in made}
      <h3 class="k-section-title">Command</h3>
      <div class="cmd">
        <code data-testid="run-command-line">{made.line}</code>
        <button type="button" class="k-text-button" onclick={copy} aria-label="Copy the command" data-testid="run-command-copy"><Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy'}</button>
      </div>
      {#if profile !== null || kept}<p class="small">Running it also saves {profile === null ? 'no profile' : `profile ${profile}`} as {agent}'s choice for later starts.</p>{/if}
    {:else}
      <p class="k-hint" data-testid="run-command-problem">{made.problem}</p>
    {/if}
    </div>
  </div>
</dialog>

<style>
  .sheet { box-sizing: border-box; width: min(440px, 100vw); max-height: min(720px, calc(100dvh - 32px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .sheet.pop { position: fixed; inset: var(--top) auto auto var(--left); width: 380px; max-height: calc(100dvh - var(--top) - 12px); margin: 0; border-radius: var(--r-md); box-shadow: 0 12px 36px rgba(0, 0, 0, 0.3); }
  .sheet.pop::backdrop { background: transparent; }
  .run { display: flex; flex-direction: column; gap: 8px; padding: 16px; }
  .pop .run { padding: 14px; }
  .head { display: flex; align-items: center; gap: 12px; }
  h2 { flex: 1; min-width: 0; font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .done { min-height: var(--tap); padding: 0 4px; border: 0; background: none; color: var(--accent); font-weight: 600; font-size: var(--fs-md); cursor: pointer; }
  .hidden { display: none; }
  .k-section-title { margin-top: 6px; }
  /* The harnesses, side by side: the chosen one in the accent. */
  .harness { display: flex; flex: none; }
  .harness button { flex: 1; min-height: 44px; padding: 0 6px; border: 0; background: none; font-weight: 500; cursor: pointer; }
  .harness button + button { border-top: 0; border-left: 1px solid var(--line); }
  .harness button:hover { background: var(--accent-soft); }
  .harness button[aria-checked='true'] { background: var(--accent-soft); color: var(--accent); font-weight: 700; }
  .cmd { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); }
  /* Copying isn't destructive: the accent on hover, not the app's text buttons' boundary red. */
  .cmd .k-text-button:hover { color: var(--accent); }
  .cmd code { flex: 1; min-width: 0; padding: 6px 0; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: var(--fs-sm); }
  /* The command stays in sight, at the dialog's foot, while the choices that make it scroll by. */
  .foot { position: sticky; bottom: 0; display: flex; flex-direction: column; gap: 8px; margin: 0 -16px -16px; padding: 10px 16px 14px; border-top: 1px solid var(--line); background: var(--surface); }
  .pop .foot { margin: 0 -14px -14px; padding: 10px 14px 12px; }
  .foot .k-section-title { margin-top: 0; }
  .small code { font-family: var(--font-mono); }
  .small { margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; max-height: 92dvh; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>

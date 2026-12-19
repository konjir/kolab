<!--
  The command to run on a machine to start an agent (docs/plans/konnect-agent-config.md, 13): an
  agent (one of the person's in the team, or a new name), a profile (the agent's own first, any
  other of theirs, or none) and a harness, and the line they make, with a Copy button. Running it
  makes the profile the agent's own. Nothing is asked of the server for the line: the person's
  agents, profiles and teams are lists the pages read already. `agent` fixes the agent (its page);
  `profile` starts with that profile chosen (the profile's page).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import { HARNESS_NAMES, HARNESSES, type Harness } from '@konjir/types';
  import { OPENCODE2_SAID, asName, harnessCannot, panelLine, runProfiles } from '../agent-config.ts';
  import { myAgentsQuery, myTeamsQuery, profilesQuery } from '../queries.svelte.ts';
  import Choice from './Choice.svelte';
  import Field from './Field.svelte';

  interface Props { team: string; agent?: string; profile?: string }
  let { team, agent: fixedAgent, profile: startProfile }: Props = $props();

  const agents = myAgentsQuery(() => team);
  const profiles = profilesQuery(() => team);
  const teams = myTeamsQuery();
  const labels = $derived((agents.data?.agents ?? []).flatMap((a) => (a.label ? [{ label: a.label, profile: a.profile ?? null }] : [])).sort((a, b) => a.label.localeCompare(b.label)));

  /** The agent typed or chosen: undefined until the person picks one, when the first of theirs is offered. */
  let picked = $state<string>();
  let typed = $state('');
  const agent = $derived(fixedAgent ?? (typed || picked || labels[0]?.label || ''));
  const kept = $derived(labels.find((l) => l.label === agent)?.profile);
  /** The profile chosen: undefined follows what the agent keeps; null is none. */
  let chosenProfile = $state<string | null | undefined>(untrack(() => startProfile));
  const profile = $derived(chosenProfile !== undefined ? chosenProfile : (kept ?? null));
  let harness = $state<Harness>('claude');

  const offered = $derived(runProfiles(profiles.data ?? [], kept));
  const made = $derived(panelLine({ agent, harness, profile, kept, team, teams: teams.data?.teams.length ?? 1 }));
  const cannot = $derived(harnessCannot(harness, profile ? profiles.data?.find((p) => p.name === profile) : undefined));

  let copied = $state(false);
  async function copy() {
    if (!('line' in made)) return;
    try { await navigator.clipboard.writeText(made.line); copied = true; setTimeout(() => { copied = false; }, 2000); } catch { /* no clipboard here: the command is on the page to select */ }
  }
</script>

<div class="run" data-testid="run-command">
  {#if fixedAgent === undefined}
    <h3 class="k-section-title">Agent</h3>
    <div class="k-card" role="radiogroup" aria-label="Agent" data-testid="run-agent">
      {#each labels as l (l.label)}
        <Choice testid="run-agent-{l.label}" label={l.label} detail={l.profile ? `Runs with ${l.profile}` : undefined} chosen={!typed && agent === l.label} onchoose={() => { picked = l.label; typed = ''; chosenProfile = startProfile; }} />
      {/each}
      <Field testid="run-agent-new" label="A new agent's name" bind:value={typed} oninput={(v) => { typed = asName(v); chosenProfile = startProfile; }} placeholder={labels.length ? 'Or a new agent: researcher-2' : 'Its name: researcher'} plain />
    </div>
  {/if}
  <h3 class="k-section-title">Profile</h3>
  <div class="k-card" role="radiogroup" aria-label="Profile" data-testid="run-profile">
    {#each offered as p (p.name)}
      <Choice testid="run-profile-{p.name}" label={p.name} detail={p.kept ? `${agent} runs with it now` : p.purpose} chosen={profile === p.name} onchoose={() => { chosenProfile = p.name; }} />
    {/each}
    <Choice testid="run-profile-none" label="None" detail="Your instructions and memory alone, at ask." chosen={profile === null} onchoose={() => { chosenProfile = null; }} />
  </div>
  <h3 class="k-section-title">Harness</h3>
  <div class="k-card" role="radiogroup" aria-label="Harness" data-testid="run-harness">
    {#each HARNESSES as h (h)}
      <Choice testid="run-harness-{h}" label={HARNESS_NAMES[h]} chosen={harness === h} onchoose={() => { harness = h; }} />
    {/each}
  </div>
  {#each cannot as line, i (i)}<p class="k-notice" data-testid="run-cannot"><Icon name="info" />{line}</p>{/each}
  {#if 'line' in made}
    <div class="cmd">
      <code data-testid="run-command-line">{made.line}</code>
      <button type="button" class="k-text-button" onclick={copy} aria-label="Copy the command" data-testid="run-command-copy"><Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy'}</button>
    </div>
    <p class="small">Run it on the machine the agent works on, with konnect's command line.{profile !== null || kept ? ` It runs with ${profile ?? 'no profile'} from then on, wherever it starts.` : ''}</p>
  {:else}
    <p class="k-hint" data-testid="run-command-problem">{made.problem}</p>
  {/if}
  {#if harness === 'opencode'}<p class="small" data-testid="run-opencode2">{OPENCODE2_SAID}</p>{/if}
</div>

<style>
  .run { display: flex; flex-direction: column; gap: 8px; }
  .cmd { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface); }
  /* Copying isn't destructive: the accent on hover, not the app's text buttons' boundary red. */
  .cmd .k-text-button:hover { color: var(--accent); }
  .cmd code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; font-family: var(--font-mono); font-size: var(--fs-sm); }
  .small { margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
</style>

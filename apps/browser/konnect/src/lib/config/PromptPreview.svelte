<!--
  "What it is told" (docs/plans/konnect-control-board.md, step 6): the whole prompt an agent is
  given, as `konnect agent run` gives it with no options typed, under its parts' names: konnect's
  own, the team's guidance, the person's instructions, the profile's, and the memory index. A
  disclosure, closed at first: nothing is read or built until it opens. Each part but konnect's own
  links to where it is changed, and Copy gives the whole as the agent reads it. Read-only. The
  words are `@konjir/types`'s (system-prompt.ts), through prompt-preview.ts.

  Props:
    team      the team, as the address names it
    agent     the agent's own name (its label: `kj`, not `ann-kj`)
    owner     its owner, by name; left out, the config says whose it is
    profile   an agent's page: the profile kept for the agent, null for none. Its config is read
              here, once this is opened (configQuery, the read a profile's page shares).
    config    a profile's page: the config the page already holds (konjir_read_agent_config's
              answer, whole). Given, nothing is read here but the team's channels.
    draft     a profile's page: the profile's draft, shown in place of what is saved, so the
              preview follows what is typed before Save
    channels  the team's channels by name, when the page holds them; left out, they are read here
              once this is opened. A channel the team no longer has wakes nothing.

  On an agent's page (routes/[team=team]/agent/[actor]):
    <PromptPreview team={data.team} agent={label} owner={m?.owner} profile={chosen} />

  On a profile's page (routes/[team=team]/profiles/[name]), where `profile && d.draft` hold:
    <PromptPreview {team} agent={agentForProfile(agents.data?.agents, name, me.data?.actor)} config={config.data} draft={d.draft} channels={channelNames} />
  with `agentForProfile` from '#lib/config/prompt-preview.ts': the first of the person's agents
  that runs with the profile, else the profile's name.
-->
<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import type { PromptConfig } from '@konjir/types';
  import { saidOf } from '../agent-config.ts';
  import { configQuery } from '../queries.svelte.ts';
  import { session } from '../session.svelte.ts';
  import { PREVIEW_SAID, previewOf, withDraft, type PreviewDraft } from './prompt-preview.ts';

  interface Props {
    team: string;
    agent: string;
    owner?: string | null;
    profile?: string | null;
    config?: PromptConfig;
    draft?: PreviewDraft;
    channels?: readonly string[];
  }
  let { team, agent, owner, profile, config, draft, channels }: Props = $props();

  let open = $state(false);
  // An agent's page: what its profile's config holds, read once this is opened.
  const read = configQuery(() => team, () => profile ?? '', () => open && config === undefined);
  const held = $derived(config ? withDraft(config, draft) : read.data);
  /** Only a profile that names channels to wake on needs the team's, as where the CLI reads them. */
  const wakes = $derived(!!held?.profile?.wake_on?.length);
  // The team's channels, where the page gave none: the same read as the team's own list (channelsQuery), once this is opened.
  const listed = createQuery(() => ({
    queryKey: keys.channels(team),
    queryFn: async () => (await session.api(team)).channels(),
    enabled: !!session.cache.person && open && wakes && channels === undefined,
  }));
  /** The team's channels by name; undefined while they are read, and when they can't be, which leaves a profile's as it says them (as the CLI does). */
  const here = $derived(channels ?? listed.data?.channels.map((c) => c.channel));
  const waiting = $derived(!held || (wakes && !here && !listed.error));
  /** The profile kept for the agent, when the person has none of that name now. */
  const gone = $derived(config === undefined && !!profile && !!read.data && !read.data.profile ? profile : undefined);
  const preview = $derived(open && held && !waiting
    ? previewOf({ team, agent, ...(owner ? { owner } : {}), config: held, ...(here ? { channels: here } : {}), ...(draft ? { on: held.profile?.name } : {}) })
    : undefined);
  /** The line under it, its `code` set apart: the odd pieces are what was between backticks. */
  const said = PREVIEW_SAID.split('`');

  let copied = $state(false);
  async function copy() {
    if (!preview) return;
    try { await navigator.clipboard.writeText(preview.whole); copied = true; setTimeout(() => { copied = false; }, 2000); } catch { /* no clipboard here: the words are on the page to select */ }
  }
</script>

<details class="k-card told" bind:open data-testid="prompt-preview">
  <summary class="k-row" data-testid="prompt-preview-toggle"><Icon name="instructions" /><span class="k-row-label">What it is told</span><span class="chev"><Icon name="chevron" size={16} /></span></summary>
  {#if open}
    {#if read.error && !held}<p class="k-hint k-problem" role="alert" data-testid="prompt-problem">{saidOf(read.error)}</p>
    {:else if !preview}<p class="k-hint">Reading…</p>
    {:else}
      <div class="head">
        <p class="k-body small">What {agent} is given as it starts, in the order it reads it.</p>
        <button type="button" class="k-text-button" onclick={copy} aria-label="Copy what it is told" data-testid="prompt-copy"><Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy'}</button>
      </div>
      {#if gone}<p class="k-hint small" data-testid="prompt-profile-gone">Profile {gone} is gone, so this is without it.</p>{/if}
      {#each preview.sections as s (s.part)}
        <section class="part" data-testid="prompt-part-{s.part}">
          <header>
            <h3>{s.title}</h3>
            {#if s.note}<span class="note">{s.note}</span>{/if}
            {#if s.href}<a href={s.href} data-testid="prompt-part-{s.part}-link">{s.link}<Icon name="chevron" size={14} /></a>{/if}
          </header>
          <p class="words">{s.text}</p>
        </section>
      {/each}
      <p class="k-hint small" data-testid="prompt-said">{#each said as piece, i (i)}{#if i % 2}<code>{piece}</code>{:else}{piece}{/if}{/each}</p>
    {/if}
  {/if}
</details>

<style>
  summary { cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { background: var(--accent-soft); }
  summary .chev { display: inline-flex; transition: transform 0.15s; }
  .told[open] summary .chev { transform: rotate(90deg); }
  .small { font-size: var(--fs-sm); }
  .head { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 14px; }
  .head p { flex: 1; min-width: 0; }
  /* Copying isn't destructive: the accent on hover, not the app's text buttons' boundary red. */
  .head .k-text-button:hover { color: var(--accent); }
  .part { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; }
  .part header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
  .part h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; }
  .note { flex: 1; min-width: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  .part a { display: inline-flex; align-items: center; gap: 2px; margin-left: auto; font-size: var(--fs-sm); font-weight: 600; color: var(--accent); text-decoration: none; }
  .part a:hover { text-decoration: underline; }
  .words { margin: 0; font-size: var(--fs-sm); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  code { font-family: var(--font-mono); }
  @media (prefers-reduced-motion: reduce) { summary .chev { transition: none; } }
</style>

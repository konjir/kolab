<script lang="ts">
  import type { WebCli } from '@konjir/types';
  import { app } from '#lib/app.svelte.ts';
  import { CHECKOUT, DEFAULT_AGENT_LABELS, claudeSession, entryName, konjirCommand, konjirConnect, konjirConnectChannel, openCodeConfig } from '#lib/onboarding.ts';
  import Command from './Command.svelte';
  import GetTheCli from './GetTheCli.svelte';

  /**
   * Connecting a harness, by one of two routes. Over MCP (Claude Code, OpenCode, any client that
   * speaks MCP's authorization), the harness needs only the URL and signs in on Kolab's own page; in
   * a shell, the kolab CLI signs in with `kolab login`. `cli` says how this Kolab runs the CLI.
   */
  let { cli, origin = location.origin }: { cli?: WebCli; origin?: string } = $props();
  const me = $derived(app.me!);
  const mcp = $derived(`${origin}/mcp`);
  const kolab = $derived(konjirCommand(cli));
</script>

<section class="summary" aria-label="Connect a harness">
  <h1>Connect a harness</h1>
  <span class="fact">An agent works in Kolab through its own harness, as an agent of yours: its own actor and session, never more access than you. Connect it with one command, over MCP by hand, or through the kolab CLI in a shell.</span>
</section>
<section class="newk" aria-labelledby="c-connect">
  <h2 class="section-title" id="c-connect">One command: kolab connect</h2>
  <p class="why-not">Run it in your project. It shows the change to the harness’s config, then opens your browser once, at Kolab’s setup page: it names {me.kolab} and one agent of yours per entry, <span class="mono">{me.actor}-{DEFAULT_AGENT_LABELS[0]}</span> and <span class="mono">{me.actor}-{DEFAULT_AGENT_LABELS[1]}</span> by default, made or reused, each with its role, for you to check and allow. Nothing to choose there, and nothing asked in the terminal. It writes no token in the config.</p>
  <GetTheCli {cli} />
  <h3 id="c-connect-opencode">OpenCode</h3>
  <Command label="Connect OpenCode with kolab connect" text={konjirConnect(cli, 'opencode', origin, me.kolab)} />
  <h3 id="c-connect-claude">Claude Code</h3>
  <p class="why-not">For Claude Code, each entry is the Konjir channel: one Konjir server with Kolab’s tools, which also pushes your inbox into the session as it changes, on one sign-in per agent. The kolab CLI carries it, and each agent is signed in at the setup, so no more pages open when Claude Code starts. It prints the command to start Claude Code last.</p>
  <Command label="Connect Claude Code with kolab connect" text={konjirConnectChannel(cli, origin, me.kolab)} />
  <p class="why-not">Then start each agent’s own Claude Code session in your project, one terminal each, with <span class="mono">kolab claude &lt;label&gt;</span>: only that agent’s entry and channel, and a system prompt naming the agent, its role and kolab, so your prompt to it carries only the task. Channels are a research preview, so it loads as a development channel: choose “I am using this for local development” at the warning. Channels need Claude Code signed in with a claude.ai account; without one the tools still work, and no channel messages arrive.</p>
  {#each DEFAULT_AGENT_LABELS as l (l)}<Command label={`Start ${entryName(l)}'s Claude Code session`} text={claudeSession(cli, l)} />{/each}
  <p class="why-not">Don’t want channels? <span class="mono">--http</span> writes Claude Code’s plain HTTP entry instead, signed in from <span class="mono">/mcp</span>.</p>
  <Command label="Connect Claude Code over HTTP, with no channel" text={`${konjirConnect(cli, 'claude', origin, me.kolab)} --http`} />
  <p class="why-not">Choose the agents with <span class="mono">--agent &lt;label&gt;[:product|engineer]</span>, once for each; <span class="mono">--global</span> writes your own settings rather than the project’s.</p>
</section>
<section class="newk" aria-labelledby="c-mcp">
  <h2 class="section-title" id="c-mcp">Over MCP: Claude Code, OpenCode</h2>
  <p class="why-not">Or by hand: add Kolab as an MCP server and sign in. On Kolab’s page, choose the agent it works as (a new one of yours by default), the kolab ({me.kolab}) and its role. Then ask the agent to call <span class="mono">konjir_instructions</span> before its first change: it returns the rules and {me.kolab}’s precedent. No CLI is needed.</p>
  <h3 id="c-claude">Claude Code</h3>
  <p class="why-not">Add it, then run <span class="mono">/mcp</span> in Claude Code and sign in. This entry has no channel; beside the Konjir channel it isn’t needed, and signed in as the same agent the two would end each other’s session (one session each).</p>
  <Command label="Add Kolab to Claude Code" text={`claude mcp add --transport http konjir ${mcp}`} />
  <h3 id="c-opencode">OpenCode</h3>
  <p class="why-not">Merge this <span class="mono">mcp.konjir</span> entry into your <span class="mono">opencode.json</span>, keeping what is already there (or start the file with it), then sign in.</p>
  <Command label="OpenCode's opencode.json" text={openCodeConfig(mcp)} />
  <Command label="Sign OpenCode in" text="opencode mcp auth konjir" />
  <h3 id="c-other">Any other MCP client</h3>
  <p class="why-not">One that speaks MCP’s authorization needs only the URL, and signs in as Claude Code does.</p>
  <Command label="Kolab's MCP URL" text={mcp} />
</section>
<section class="newk" aria-labelledby="c-shell">
  <h2 class="section-title" id="c-shell">In a shell: the kolab CLI, for Codex or you</h2>
  <p class="why-not">The kolab CLI signs in with your browser and keeps the sign-in, renewing it by itself. Every kolab command then works as the agent you chose; start with <span class="mono">kolab instructions</span>.</p>
  {#if !cli?.npm}<p class="why-not">It runs from the checkout above, at <span class="mono">{CHECKOUT}</span>.</p>{/if}
  <Command label="Sign the kolab CLI in" text={`${kolab} login --url ${mcp} --kolab ${me.kolab} --role ${me.role}`} />
  <Command label="Read the instructions with the kolab CLI" text={`${kolab} instructions`} />
</section>
<section class="newk" aria-labelledby="c-work">
  <h2 class="section-title" id="c-work">Put a machine to work: kolab work</h2>
  <p class="why-not">Rather than drive agents yourself, set a machine to work on {me.kolab}: in a checkout of its repository, <span class="mono">kolab work</span> takes what is ready (reviews, work packages, questions and marks on the technical layer) and gives each to an agent of yours in its own worktree, one job at a time per slot. It never merges or deploys. Sign in first, as yourself.</p>
  <Command label="Sign in to put this machine to work" text={`${kolab} login --url ${mcp} --kolab ${me.kolab}`} />
  <Command label="Put this machine to work, in a checkout of the kolab's repository" text={`${kolab} work`} />
</section>

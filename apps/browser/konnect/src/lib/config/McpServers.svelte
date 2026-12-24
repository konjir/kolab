<!--
  A profile's MCP servers (docs/plans/konnect-agent-config.md, 10.1): each by its name, where it is or
  what is run, and whether its tools are used unasked, with add, edit and remove. Add and edit open a
  short form below the list: a URL with its headers, or a command with its arguments and variables,
  and the switch. A secret is named, never kept: each value field says to name a variable, and says
  it louder when what is typed looks like a token. The form is checked as the service checks it;
  what it makes goes in the draft, which the page saves with the rest.

  Most servers aren't typed: Paste a configuration reads what a server's README gives, for whichever
  program (mcp-paste.ts), shows what it found and adds it; and under the list are the servers the
  person's other profiles have, then a few common ones, each added by a click.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import { MAX_MCP_ENTRIES, MAX_PROFILE_MCP, type ProfileMcp } from '@konjir/types';
  import {
    emptyMcpForm, formOf, looksSecret, mcpFormProblem, mcpSettings, mcpWhat, NAME_A_VARIABLE, serverOf, UNASKED_EXPLAINED, urlLooksSecret, type McpForm, type Pair,
  } from '../agent-config.ts';
  import Choice from './Choice.svelte';
  import Field from './Field.svelte';
  import { COMMON_SERVERS, readMcp, reusable } from './mcp-paste.ts';

  interface Props {
    value: ProfileMcp[]; testid: string; onchange: (next: ProfileMcp[]) => void;
    /** Whether a form is open with something typed or pasted that isn't in the list yet. */
    writing?: boolean;
    /** The person's profiles and this one's name, for the servers the others have. */
    profiles?: readonly { name: string; mcp?: ProfileMcp[] }[]; here?: string;
  }
  let { value, testid, onchange, profiles = [], here = '', writing = $bindable(false) }: Props = $props();

  /** The server being written: `editing`, its name before, or undefined for a new one. */
  let open = $state<{ form: McpForm; editing?: string }>();
  let problem = $state<string>();

  const others = $derived(open ? value.filter((s) => s.name !== open!.editing) : value);
  const secretTyped = $derived(!!open && (open.form.kind === 'url'
    ? urlLooksSecret(open.form.url) || open.form.headers.some((p) => looksSecret(p.key, p.value))
    : open.form.env.some((p) => looksSecret(p.key, p.value))));

  /** The form as it opened, to tell whether anything was typed. */
  let opened = '';
  $effect(() => { writing = !!pasted?.trim() || (!!open && JSON.stringify(open.form) !== opened); });
  function begin(form: McpForm, editing?: string) { pasted = undefined; opened = JSON.stringify(form); open = { form, editing }; problem = undefined; }

  /** What was pasted, while the box for it is open. */
  let pasted = $state<string>();
  const found = $derived(readMcp(pasted ?? ''));
  const room = $derived(MAX_PROFILE_MCP - value.length);
  const fresh = $derived(found.servers.filter((s) => !value.some((v) => v.name === s.name)).length);
  const offered = $derived([
    ...reusable(profiles, here, value).map((x) => ({ server: x.server, says: `As ${x.from} has it: ${mcpWhat(x.server)}`, from: x.from })),
    ...COMMON_SERVERS.map((c) => ({ ...c, from: undefined })),
  ].filter((o, i, all) => !value.some((v) => v.name === o.server.name) && all.findIndex((x) => x.server.name === o.server.name) === i));

  /** Adds servers, each in the place of one of its name. */
  function put(servers: readonly ProfileMcp[]) {
    onchange([...value.map((v) => servers.find((s) => s.name === v.name) ?? v), ...servers.filter((s) => !value.some((v) => v.name === s.name))]);
  }
  /** Opens the box for it, with the focus in it. */
  async function paste() { pasted = ''; await tick(); (document.querySelector('[data-testid=mcp-pasted]') as HTMLElement | null)?.focus(); }
  function putPasted() { put($state.snapshot(found.servers) as ProfileMcp[]); pasted = undefined; }

  const add = () => begin(emptyMcpForm());
  const edit = (s: ProfileMcp) => open?.editing === s.name ? undefined : begin(formOf(s), s.name);
  function cancel() { open = undefined; problem = undefined; }
  function done() {
    if (!open) return;
    const form = $state.snapshot(open.form) as McpForm;
    problem = mcpFormProblem(form, others);
    if (problem) return;
    const s = serverOf(form);
    const at = open.editing === undefined ? -1 : value.findIndex((x) => x.name === open!.editing);
    onchange(at < 0 ? [...value, s] : value.map((x, i) => (i === at ? s : x)));
    open = undefined;
  }
  function remove(name: string) {
    onchange(value.filter((s) => s.name !== name));
    if (open?.editing === name) cancel();
  }
  const addRow = (rows: Pair[]) => { if (rows.length < MAX_MCP_ENTRIES) rows.push({ key: '', value: '' }); };
</script>

<div class="k-card" data-testid={testid}>
  {#if value.length === 0}<p class="k-hint">None: its agent has konnect's own tools alone.</p>{/if}
  {#each value as s (s.name)}
    <div class="k-row" data-testid="{testid}-{s.name}">
      <button type="button" class="label-button" data-testid="{testid}-{s.name}-edit" disabled={writing && open?.editing !== s.name} onclick={() => edit(s)}>
        <span class="k-row-label">{s.name}<span class="sub mono">{mcpWhat(s)}</span>{#each mcpSettings(s) as line (line)}<span class="sub mono" data-testid="mcp-setting">{line}</span>{/each}<span class="sub">{s.unasked ? 'The agent uses its tools without asking' : 'The agent asks before it uses its tools, unless Permissions is All'}</span></span>
      </button>
      <button type="button" class="icon-button" aria-label="Remove {s.name}" data-testid="{testid}-{s.name}-remove" onclick={() => remove(s.name)}><Icon name="delete" /></button>
    </div>
  {/each}
  {#if !open && pasted === undefined && room > 0}
    <button type="button" class="k-row" data-testid="{testid}-paste" onclick={paste}><Icon name="copy" /><span class="k-row-label">Paste a configuration<span class="sub">From the server's README: JSON, Codex's TOML, or a claude mcp add line</span></span></button>
    <button type="button" class="k-row" data-testid="{testid}-add" onclick={add}><Icon name="add" /><span class="k-row-label">Fill it in by hand</span></button>
  {/if}
</div>

{#if !open && pasted === undefined && room > 0 && offered.length}
  <div class="offers" data-testid="{testid}-offers">
    <span class="sub">Quick add</span>
    {#each offered as o (o.server.name)}<button type="button" class="offer" title={o.says} data-testid="{testid}-offer-{o.server.name}" onclick={() => put([$state.snapshot(o.server) as ProfileMcp])}><Icon name="add" size={14} />{o.server.name}{#if o.from}<span class="from">from {o.from}</span>{/if}</button>{/each}
  </div>
{/if}

{#if pasted !== undefined}
  <div class="k-card form" data-testid="{testid}-paste-form">
    <p class="k-section-title inner">Paste a configuration</p>
    <Field testid="mcp-pasted" label="The configuration" bind:value={pasted} placeholder={'{ "mcpServers": { "github": { "url": "https://…" } } }'} lines={6} mono plain />
    {#if found.servers.length || found.problems.length || found.notes.length}
      <div class="found" role="status" data-testid="mcp-found">
        {#each found.servers as s (s.name)}<p><Icon name="check" size={16} /><span><strong>{s.name}</strong>{value.some((v) => v.name === s.name) ? ', in place of the one here' : ''}<span class="sub mono">{mcpWhat(s)}</span>{#each mcpSettings(s) as line (line)}<span class="sub mono">{line}</span>{/each}</span></p>{/each}
        {#each found.notes as n (n)}<p class="note"><Icon name="info" size={16} /><span>{n}</span></p>{/each}
        {#each found.problems as x (x)}<p class="k-problem"><Icon name="close" size={16} /><span>{x}</span></p>{/each}
        {#if fresh > room}<p class="k-problem"><Icon name="close" size={16} /><span>A profile has at most {MAX_PROFILE_MCP} MCP servers: there is room for {room}.</span></p>{/if}
      </div>
      {#if found.servers.length}<p class="look">Look over what is kept before you add it. The service keeps a profile, so nothing in it should be a secret.</p>{/if}
    {/if}
    <div class="actions">
      <button type="button" class="kb fill" data-testid="mcp-pasted-add" disabled={!found.servers.length || fresh > room} onclick={putPasted}>{found.servers.length > 1 ? `Add ${found.servers.length} servers` : 'Add it'}</button>
      <button type="button" class="kb line" data-testid="mcp-pasted-cancel" onclick={() => { pasted = undefined; }}>Cancel</button>
    </div>
  </div>
{/if}

{#if open}
  {@const f = open.form}
  <div class="k-card form" data-testid="{testid}-form">
    <p class="k-section-title inner">{open.editing === undefined ? 'A new MCP server' : `MCP server ${open.editing}`}</p>
    <Field testid="mcp-name" label="Name" bind:value={f.name} placeholder="Its name: github, say" plain />
    <div role="radiogroup" aria-label="Where it is">
      <Choice testid="mcp-kind-url" label="A URL" detail="A server reached over the network." chosen={f.kind === 'url'} onchoose={() => { f.kind = 'url'; }} />
      <Choice testid="mcp-kind-command" label="A command" detail="A program the harness starts on the machine." chosen={f.kind === 'command'} onchoose={() => { f.kind = 'command'; }} />
    </div>
    {#if f.kind === 'url'}
      <Field testid="mcp-url" label="URL" bind:value={f.url} placeholder="https://…, or http://localhost:… on the machine itself" mono plain />
      <p class="k-hint small">Headers</p>
      {#each f.headers as h, i (i)}
        <div class="pair">
          <Field testid="mcp-header-name-{i}" label="Header {i + 1}'s name" bind:value={h.key} placeholder="Authorization" mono plain />
          <Field testid="mcp-header-value-{i}" label="Header {i + 1}'s value" bind:value={h.value} placeholder={'Bearer ${GITHUB_TOKEN}'} mono plain />
          <button type="button" class="icon-button" aria-label="Remove header {i + 1}" onclick={() => f.headers.splice(i, 1)}><Icon name="close" /></button>
        </div>
      {/each}
      <button type="button" class="k-row" data-testid="mcp-header-add" onclick={() => addRow(f.headers)}><Icon name="add" /><span class="k-row-label">Add a header</span></button>
    {:else}
      <Field testid="mcp-command" label="Program" bind:value={f.command} placeholder="npx" mono plain />
      <p class="k-hint small">Arguments, one each</p>
      {#each f.args as _, i (i)}
        <div class="pair">
          <Field testid="mcp-arg-{i}" label="Argument {i + 1}" bind:value={f.args[i]} mono plain />
          <button type="button" class="icon-button" aria-label="Remove argument {i + 1}" onclick={() => f.args.splice(i, 1)}><Icon name="close" /></button>
        </div>
      {/each}
      <button type="button" class="k-row" data-testid="mcp-arg-add" onclick={() => { if (f.args.length < MAX_MCP_ENTRIES) f.args.push(''); }}><Icon name="add" /><span class="k-row-label">Add an argument</span></button>
      <p class="k-hint small">Variables</p>
      {#each f.env as v, i (i)}
        <div class="pair">
          <Field testid="mcp-env-name-{i}" label="Variable {i + 1}'s name" bind:value={v.key} placeholder="GITHUB_TOKEN" mono plain />
          <Field testid="mcp-env-value-{i}" label="Variable {i + 1}'s value" bind:value={v.value} placeholder={'${GITHUB_TOKEN}'} mono plain />
          <button type="button" class="icon-button" aria-label="Remove variable {i + 1}" onclick={() => f.env.splice(i, 1)}><Icon name="close" /></button>
        </div>
      {/each}
      <button type="button" class="k-row" data-testid="mcp-env-add" onclick={() => addRow(f.env)}><Icon name="add" /><span class="k-row-label">Add a variable</span></button>
    {/if}
    {#if secretTyped}
      <p class="k-notice" role="alert" data-testid="mcp-secret"><Icon name="info" />That looks like a token typed in. {NAME_A_VARIABLE}</p>
    {:else}
      <p class="k-hint small pad" data-testid="mcp-name-a-variable">{NAME_A_VARIABLE}</p>
    {/if}
    <button type="button" class="k-row" role="checkbox" aria-checked={f.unasked} data-testid="mcp-unasked" onclick={() => { f.unasked = !f.unasked; }}>
      <span class="k-row-label">Use its tools without asking<span class="sub">{UNASKED_EXPLAINED}</span></span>
      {#if f.unasked}<span class="tick"><Icon name="check" /></span>{/if}
    </button>
    {#if problem}<p class="k-problem pad" role="alert" data-testid="mcp-problem">{problem}</p>{/if}
    <div class="actions">
      <button type="button" class="kb fill" data-testid="mcp-done" onclick={done}>{open.editing === undefined ? 'Add it' : 'Keep the change'}</button>
      <button type="button" class="kb line" data-testid="mcp-cancel" onclick={cancel}>Cancel</button>
    </div>
  </div>
{/if}

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); overflow-wrap: anywhere; }
  .mono { font-family: var(--font-mono); }
  .small { font-size: var(--fs-sm); }
  .pad { padding: 0 14px; }
  .k-hint.small { padding: 6px 14px 0; }
  .label-button { flex: 1; min-width: 0; display: flex; background: none; border: 0; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .icon-button { background: none; border: 0; padding: 6px; color: var(--ink-muted); cursor: pointer; }
  .pair { display: flex; align-items: center; }
  .pair > :global(.field) { flex: 1; min-width: 0; }
  .tick { color: var(--accent); }
  .form { margin-top: 12px; }
  .inner { padding: 12px 14px 0; }
  .actions { display: flex; gap: 12px; padding: 12px 14px; }
  .offers { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .offer { display: inline-flex; align-items: center; gap: 5px; min-height: var(--tap); padding: 0 12px 0 8px; border: 1px solid var(--line-strong); border-radius: var(--r-full); background: var(--surface-raised); font-size: var(--fs-sm); font-weight: 600; cursor: pointer; }
  .offer:hover { background: var(--accent-soft); }
  .from { font-weight: 400; color: var(--ink-muted); }
  .found { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px; }
  .found p { display: flex; gap: 8px; margin: 0; font-size: var(--fs-sm); }
  .found p > span { min-width: 0; overflow-wrap: anywhere; }
  .found :global(.kj-icon) { flex: none; margin-top: 2px; }
  .note { color: var(--ink); }
  .look { margin: 0; padding: 0 14px 10px; font-size: var(--fs-sm); color: var(--ink-muted); }
</style>

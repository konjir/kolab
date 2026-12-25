<!--
  Which agents a setting covers: the scope's tag (its icon and name: Team, You, Profile, This
  agent) and a sentence of what it covers, in the words scopes.ts has, the same on every screen that
  names one. Three ways:

  - `heading`: over a group of settings, as its heading (Agents, an agent's page).
  - neither: a line at the top of the page that holds what is kept at that scope, with who reads
    and changes it (`owner`: the team's owner by name, or true for the person).
  - `bare`: the tag alone, in a row that leads to such a page.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { SCOPE_ICONS, scopeChangedBy, scopeCovers, scopeName, type Scope } from './scopes.ts';

  interface Props { scope: Scope; team: string; profile?: string; agent?: string; owner?: string | true; heading?: boolean; bare?: boolean; testid?: string }
  let { scope, team, profile, agent, owner, heading = false, bare = false, testid }: Props = $props();
  const of = $derived({ team, profile, agent, owner });
</script>

{#snippet tag()}<span class="tag"><Icon name={SCOPE_ICONS[scope]} size={13} weight={2.2} />{scopeName(scope, of)}</span>{/snippet}

{#if bare}
  <span class="scope bare" data-scope={scope} data-testid={testid}>{@render tag()}</span>
{:else if heading}
  <h3 class="scope heading" data-scope={scope} data-testid={testid}>{@render tag()}<span class="covers">{scopeCovers(scope, of)}</span></h3>
{:else}
  <p class="scope note" data-scope={scope} data-testid={testid}>{@render tag()}<span class="covers">{scopeCovers(scope, of)}. {scopeChangedBy(scope, of)}.</span></p>
{/if}

<style>
  .scope { display: flex; align-items: baseline; gap: 10px; margin: 0; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .scope.bare { display: inline-flex; flex: none; }
  .tag { display: inline-flex; align-items: center; gap: 5px; flex: none; box-sizing: border-box; height: 22px; padding: 0 9px 0 7px; border: 1px solid var(--line-strong); border-radius: var(--r-full); background: var(--surface); font-size: var(--fs-xs); font-weight: 700; letter-spacing: 0.04em; line-height: 1; text-transform: uppercase; white-space: nowrap; color: var(--ink); }
  .tag :global(.kj-icon) { color: var(--accent); }
  .covers { min-width: 0; }
  .heading .covers { color: var(--ink); font-weight: 500; }
  /* A page's own scope: set apart, as what the whole page is about. */
  .note { padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); }
  /* The tag keeps its place on the first line when the sentence wraps. */
  @media (max-width: 480px) { .scope:not(.bare) { flex-direction: column; align-items: flex-start; gap: 6px; } }
</style>

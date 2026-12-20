<!--
  Everyone the person can message in a team, each person with their agents under them
  (people.ts's directoryOf): compact in the sidebar (`compact`), and with each conversation's last
  message, time and unread in a phone's Home. A row opens its DM, whether or not one exists yet.
  An agent under its person hangs from them on a branch; the person's own agents, under a caption
  ("Your agents", a link to Agents) and no person's row, stand at the list's edge with no branch,
  and everyone after them under "Directory".

  An agent's row with a conversation offers Clear conversation… (ClearConversation.svelte) on a
  right-click, or a long press on a phone.
-->
<script lang="ts">
  import { Avatar, Badge, Icon, presenceOf } from '@konjir/browser-ui';
  import { DELETED_ACCOUNT, type Member } from '@konjir/types';
  import { displayOf, isGone } from './names.ts';
  import type { Directory, DirectoryEntry, DirectoryGroup } from './people.ts';
  import { conversationHref, teamHref } from './routes.ts';
  import { quoteOf, shortWhen } from './thread.ts';
  import ClearConversation from './ClearConversation.svelte';
  import { at as handleOf } from './names.ts';

  interface Props {
    team: string;
    me: string;
    directory: Directory;
    members: readonly Member[];
    compact?: boolean;
    /** The DM open beside the list (the sidebar's), marked. */
    shown?: string;
  }
  let { team, me, directory, members, compact = false, shown }: Props = $props();

  const nameOf = (e: DirectoryEntry) => (isGone(e.actor) ? DELETED_ACCOUNT : e.member ? displayOf(e.member) : e.actor);
  const ownerName = (owner: string) => members.find((m) => m.actor === owner)?.actor ?? owner;
  const avatarName = (e: DirectoryEntry) => (e.member?.kind === 'agent' ? (e.member.owner ?? e.actor) : e.actor);
  // An agent's state as a dot; in a compact list, only one that is running (a ring on each one that isn't is clutter there).
  const presence = (e: DirectoryEntry) => {
    if (e.member?.kind !== 'agent') return e.member?.here ? 'here' : undefined;
    const p = presenceOf(e.member.state);
    return compact && p === 'stopped' ? undefined : p;
  };
  const lastLine = (e: DirectoryEntry) => {
    const last = e.conversation?.last;
    if (!last) return e.member?.kind === 'agent' ? 'No messages yet' : 'No messages yet: say hello';
    return `${last.from === me ? 'You: ' : ''}${quoteOf(last.message, 80)}`;
  };
  // Clear conversation…: an agent's row with a conversation, on a right-click or a long press.
  const clearable = (e: DirectoryEntry) => e.member?.kind === 'agent' && !!e.conversation && !isGone(e.actor);
  let clearing = $state<DirectoryEntry>();
  let clearOpen = $state(false);
  const openClear = (e: DirectoryEntry) => { clearing = e; clearOpen = true; };
  let press: ReturnType<typeof setTimeout> | undefined;
  let pressed = false;
  const pressStart = (ev: PointerEvent, e: DirectoryEntry) => {
    pressed = false;
    if (ev.pointerType !== 'touch' || !clearable(e)) return;
    press = setTimeout(() => { pressed = true; openClear(e); }, 500);
  };
  const pressEnd = () => clearTimeout(press);
  const label = (e: DirectoryEntry) => `${nameOf(e)}${e.member?.kind === 'agent' ? ', agent' : ''}${e.unread ? `, ${e.unread}${e.unreadMore ? '+' : ''} unread` : ''}`;
</script>

{#snippet row(e: DirectoryEntry, agent: boolean, under = agent)}
  {@const size = compact ? 24 : agent ? 34 : 40}
  <a
    class="row"
    class:agent={under}
    class:compact
    class:unread={e.unread > 0}
    class:current={shown === e.actor}
    href={conversationHref(team, 'dm', e.actor)}
    data-testid="dm-row-{e.actor}"
    data-kind={e.member?.kind ?? 'former'}
    aria-current={shown === e.actor ? 'page' : undefined}
    aria-label={label(e)}
    oncontextmenu={(ev) => { if (clearable(e)) { ev.preventDefault(); pressEnd(); openClear(e); } }}
    onpointerdown={(ev) => pressStart(ev, e)} onpointerup={pressEnd} onpointercancel={pressEnd} onpointerleave={pressEnd}
    onclick={(ev) => { if (pressed) { ev.preventDefault(); pressed = false; } }}
  >
    {#if under}<span class="branch" aria-hidden="true"></span>{/if}
    <Avatar name={avatarName(e)} agent={e.member?.kind === 'agent'} {size} presence={presence(e)} />
    <span class="text">
      <span class="top">
        <span class="name">{nameOf(e)}</span>
        {#if !compact && e.conversation}<span class="time">{shortWhen(e.conversation.last_at)}</span>{/if}
        {#if compact}<Badge count={e.unread} more={e.unreadMore} />{/if}
      </span>
      {#if !compact}
        <span class="top">
          <span class="sub" class:none={!e.conversation}>{lastLine(e)}</span>
          <Badge count={e.unread} more={e.unreadMore} />
        </span>
      {/if}
    </span>
  </a>
{/snippet}

<div class="directory" data-testid="directory">
  {#each directory.groups as g, i (g.owner)}
    {#if i > 0 && directory.groups[i - 1]!.you}<p class="caption" data-testid="directory-caption">Directory</p>{/if}
    <div class="group" class:you={g.you} data-testid="dm-group-{g.owner}" data-owner={g.owner}>
      {#if g.person}{@render row(g.person, false)}{:else if g.you}<a class="caption" href={teamHref(team, 'agents')} data-testid="your-agents">Your agents<Icon name="chevron" size={12} /></a>{:else}<p class="caption">{ownerName(g.owner)}'s agents</p>{/if}
      {#each g.agents as a (a.actor)}{@render row(a, true, !!g.person)}{/each}
    </div>
  {/each}
  {#if directory.former.length}
    <div class="group" data-testid="dm-group-former">
      <p class="caption">No longer in {team}</p>
      {#each directory.former as e (e.actor)}{@render row(e, false)}{/each}
    </div>
  {/if}
</div>

{#if clearing}
  <ClearConversation {team} with={clearing.actor} label={handleOf(clearing.actor, members)} own={clearing.member?.owner === me} bind:open={clearOpen} />
{/if}

<style>
  .group + .group { border-top: 1px solid var(--line); }
  .caption { margin: 0; padding: 10px 14px 2px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
  a.caption { display: flex; align-items: center; gap: 4px; text-decoration: none; }
  a.caption:hover { color: var(--accent); }
  .row { position: relative; display: flex; align-items: center; gap: 12px; box-sizing: border-box; min-height: 56px; padding: 8px 14px; color: var(--ink); text-decoration: none; }
  .row.compact { gap: 10px; min-height: 36px; padding: 6px 14px; }
  .row[data-kind='agent'] { -webkit-touch-callout: none; }
  .row:hover { background: var(--accent-soft); color: var(--ink); }
  /* The DM open beside the list: the strong tint, the accent's edge, its name in ink. */
  .row.current { background: var(--accent-soft-strong); box-shadow: inset 3px 0 var(--accent); color: var(--ink); }
  .row.current .name { color: var(--ink); font-weight: 600; }
  .row.agent { padding-left: 46px; }
  .row.agent.compact { padding-left: 38px; }
  /* The line from the person down to each of their agents. */
  .branch { position: absolute; left: 33px; top: 0; bottom: 50%; width: 9px; border-left: 1.5px solid var(--line-strong); border-bottom: 1.5px solid var(--line-strong); border-bottom-left-radius: 6px; }
  .compact .branch { left: 25px; width: 8px; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .top { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-md); font-weight: 500; color: var(--ink-muted); }
  .compact .name { font-weight: 400; }
  .unread .name { font-weight: 700; color: var(--ink); }
  .time { flex: none; font-size: var(--fs-xs); color: var(--ink-muted); }
  .sub { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); color: var(--ink-muted); }
  .sub.none { font-style: italic; }
  @media (pointer: coarse) { .row.compact { min-height: 44px; } }
</style>

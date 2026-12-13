<script lang="ts" module>
  /**
   * A dot at an avatar's corner: a person signed in now (`here`), or an agent's state. Working is the
   * accent, running or idle the brand's "clean", one that needs its owner (blocked, or failed) its
   * "boundary", not running an empty ring.
   */
  export type Presence = 'here' | 'working' | 'running' | 'idle' | 'needs' | 'stopped';

  /** An agent's state as the server names it, as a dot. */
  export const presenceOf = (state: string | null | undefined): Presence =>
    state === 'working' ? 'working' : state === 'running' ? 'running' : state === 'idle' ? 'idle' : state === 'blocked' || state === 'failed' ? 'needs' : 'stopped';
</script>

<script lang="ts">
  import Icon from './Icon.svelte';

  interface Props {
    /**
     * Whose initials it shows: a person's name, or an agent's owner's. The apps' pages load no
     * picture from another site (their Content-Security-Policy), so GitHub's avatars aren't shown.
     */
    name: string;
    /** An agent: its owner's initials with an agent's mark. */
    agent?: boolean;
    size?: number;
    presence?: Presence;
  }
  let { name, agent = false, size = 36, presence }: Props = $props();

  const initials = $derived(name.replace(/^@/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase() || '?');
  const dot = $derived(Math.max(10, Math.round(size * 0.3)));
</script>

<span class="kj-avatar" style:width="{size}px" style:height="{size}px" aria-hidden="true">
  <span class="face" class:agent style:font-size="{Math.round(size * (initials.length > 1 ? 0.38 : 0.45))}px">{initials}</span>
  {#if agent}
    <span class="mark" style:width="{Math.round(size * 0.5)}px" style:height="{Math.round(size * 0.5)}px">
      <Icon name="agent" size={Math.max(9, Math.round(size * 0.34))} weight={2.2} />
    </span>
  {/if}
  {#if presence}
    <span class="dot {presence}" data-presence={presence} style:width="{dot}px" style:height="{dot}px"></span>
  {/if}
</span>

<style>
  .kj-avatar { position: relative; display: inline-block; flex: none; }
  .face { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-family: var(--font-sans); font-weight: 700; letter-spacing: 0.02em; user-select: none; }
  .face.agent { background: var(--surface-sunken); color: var(--secondary); border: 1px solid var(--line); box-sizing: border-box; }
  .mark { position: absolute; right: -3px; bottom: -3px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: var(--surface); color: var(--accent); }
  .dot { position: absolute; right: -2px; top: -2px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface); background: var(--clean); }
  .dot.working { background: var(--accent); }
  .dot.needs { background: var(--boundary); }
  .dot.stopped { background: var(--surface); border-color: var(--line-strong); }
</style>

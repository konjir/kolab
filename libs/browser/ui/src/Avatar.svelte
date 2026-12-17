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
    /** An agent: its owner's initials in a rounded square, in the brand's "question" violet, with an agent's mark. */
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
    <span class="mark" style:width="{Math.max(14, Math.round(size * 0.5))}px" style:height="{Math.max(14, Math.round(size * 0.5))}px">
      <Icon name="agent" size={Math.max(10, Math.round(size * 0.36))} weight={2.2} />
    </span>
  {/if}
  {#if presence}
    <span class="dot {presence}" data-presence={presence} style:width="{dot}px" style:height="{dot}px"></span>
  {/if}
</span>

<style>
  .kj-avatar { position: relative; display: inline-block; flex: none; }
  .face { display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 100%; height: 100%; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-family: var(--font-sans); font-weight: 700; letter-spacing: 0.02em; user-select: none; }
  /* An agent is told from a person by its shape and its color, not only by its mark. */
  .face.agent { border-radius: 30%; background: color-mix(in srgb, var(--question) 16%, var(--surface)); color: var(--question); border: 1px solid color-mix(in srgb, var(--question) 35%, var(--surface)); }
  .mark { position: absolute; right: -4px; bottom: -4px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: var(--surface); color: var(--question); box-shadow: 0 0 0 1px color-mix(in srgb, var(--question) 35%, var(--surface)); }
  .dot { position: absolute; right: -2px; top: -2px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface); background: var(--clean); }
  .dot.working { background: var(--accent); }
  .dot.needs { background: var(--boundary); }
  .dot.stopped { background: var(--surface); border-color: var(--line-strong); }
</style>

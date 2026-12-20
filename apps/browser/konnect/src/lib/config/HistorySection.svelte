<!--
  A profile's, a note's or the person's own instructions' versions, newest first (the Expo app's
  config-ui HistorySection): who wrote each, whether an agent, and when. Each opens what it held,
  and puts it back.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import type { ConfigTarget } from '@konjir/konnect-client';
  import { whenOf } from '../agent-config.ts';
  import { versionsQuery } from '../queries.svelte.ts';
  import { versionHref } from '../routes.ts';

  interface Props { team: string; target: ConfigTarget; title?: string }
  let { team, target, title = 'History' }: Props = $props();
  const versions = versionsQuery(() => team, () => target);
</script>

{#if versions.data?.length}
  <section class="k-section" data-testid="history">
    <h2 class="k-section-title">{title}</h2>
    <p class="k-body">Every write in {team} is kept as a version. Open one to see what it held, and to put it back.</p>
    <div class="k-card">
      {#each versions.data as v (v.version)}
        <a class="k-row" href={versionHref(team, { profile: v.profile, note: v.note, version: v.version })} data-testid="version-{v.version}">
          <Icon name="history" />
          <span class="k-row-label">Version {v.version}{v.removed ? ', removed' : v.reverted_from ? `, put back ${v.reverted_from}` : ''}
            <span class="sub">{[`${v.written_by}${v.by_agent ? ' (an agent)' : ''}`, whenOf(v.written_at)].filter(Boolean).join(' · ')}</span></span>
          <span class="chev"><Icon name="chevron" size={16} /></span>
        </a>
      {/each}
    </div>
  </section>
{/if}

<style>
  .sub { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
</style>

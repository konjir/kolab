<script lang="ts">
  import type { WebReviewEvidence } from '@konjir/types';

  /** A list of evidence, and how many more there are than it shows. */
  let { items, more }: { items: WebReviewEvidence[]; more: number } = $props();

  /** A link only to an http(s) URL: evidence is its assignee's claim, so anything else shows as text. */
  const webUrl = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : undefined);
  /** A link's host, shown beside it, so where it leads is never only in its text. */
  const hostOf = (u: string) => { try { return new URL(u).host; } catch { return ''; } };
  /**
   * One item of a work package's evidence (PLN16): a commit, linked into the repository it was
   * recorded against (never into another: one recorded before repositories names none, W5.2a); a
   * pull request; a test run. Each link shows its host.
   */
  function shown(e: WebReviewEvidence) {
    const repo = e.kind === 'commit' && !e.before_repositories ? webUrl(e.repository) : undefined;
    const commit = repo && e.sha && /^[0-9a-f]{7,64}$/i.test(e.sha) ? `${repo.replace(/\/+$/, '')}/commit/${e.sha}` : undefined;
    const href = e.kind === 'commit' ? commit : webUrl(e.url);
    const label = e.kind === 'commit' ? (e.sha ? e.sha.slice(0, 12) : 'commit') : e.kind === 'pull_request' ? (e.pr ? `PR #${e.pr}` : 'pull request') : 'test run';
    return { href, label };
  }
</script>

<ul class="evidence">
  {#each items as e (e.id)}
    {@const s = shown(e)}
    <li>
      <span class="ev-kind">{e.kind === 'commit' ? 'Commit' : e.kind === 'pull_request' ? 'Pull request' : 'Tests'}</span>
      {#if s.href}<a class="mono" href={s.href} target="_blank" rel="noopener noreferrer">{s.label}</a>{:else if !(e.kind === 'test_run' && e.title)}<span class="mono">{s.label}</span>{/if}
      {#if e.title}<span>{e.title}</span>{/if}
      {#if s.href && e.kind !== 'commit'}<span class="why-not">{hostOf(s.href)}</span>{/if}
      {#if e.kind !== 'commit' && e.url && !s.href}<span class="mono">{e.url}</span>{/if}
      {#if e.before_repositories}<span class="why-not">recorded before repositories: names none</span>{/if}
    </li>
  {/each}
</ul>
{#if more > 0}<span class="why-not">and {more} more: read them all with kolab read_work.</span>{/if}

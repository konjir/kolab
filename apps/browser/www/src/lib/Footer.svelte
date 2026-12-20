<script lang="ts">
  import { wordmarkSvg } from '@konjir/brand';
  import { FOOTER_LINKS, SOURCE_LINKS } from './pages.ts';

  // The footer of a section without a footer.html of its own, and of the 404 page: the wordmark,
  // every product's pages, the source and licences, and the copyright line.
  const mark = wordmarkSvg({ height: 33, label: 'Konjir' });
</script>

<footer>
  <div class="in">
    <div class="mark">{@html mark}</div>
    <nav aria-label="Footer" class="pages">
      {#each FOOTER_LINKS as l (l.href)}<a href={l.href}>{l.text}</a>{/each}
    </nav>
    <nav aria-label="Source and licences" class="source">
      {#each SOURCE_LINKS as l (l.href)}<a href={l.href}>{l.text}</a>{/each}
    </nav>
    <p>© 2026 Konjir · www.konjir.com</p>
  </div>
</footer>

<style>
  footer { border-top: 1px solid var(--line); }
  .in { max-width: 1200px; margin: 0 auto; padding: 40px clamp(16px, 4vw, 48px) 48px; box-sizing: border-box; display: flex; flex-wrap: wrap; gap: 24px 48px; align-items: flex-start; justify-content: space-between; }
  .mark { display: flex; flex-direction: column; gap: 10px; }
  .pages { display: flex; flex-wrap: wrap; gap: 8px 28px; font-size: 14px; }
  .source { display: flex; flex-wrap: wrap; gap: 8px 24px; font-size: 13px; line-height: 20px; flex-basis: 100%; }
  p { margin: 0; font-size: 13px; line-height: 20px; color: var(--ink-muted); flex-basis: 100%; }
</style>

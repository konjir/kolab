<script lang="ts">
  import Head from '#lib/Head.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<!-- 404.html: what CloudFront serves for an address with no page. noindex, with no canonical URL. -->
<Head title="Not found: Konjir" description={data.description} />

<main>
  <section aria-labelledby="nf-title">
    <p class="kicker">404</p>
    <h1 id="nf-title">There’s nothing at this address.</h1>
    <p class="lead">The page may have moved, or the link may be mistyped.</p>
    <div class="go">
      <a href="/" class="kb fill">Go to www.konjir.com</a>
    </div>
  </section>
</main>

<style>
  section { max-width: 1200px; margin: 0 auto; padding: clamp(64px, 9vw, 112px) clamp(16px, 4vw, 48px); box-sizing: border-box; display: flex; flex-direction: column; gap: 24px; min-height: 40vh; }
  .kicker { margin: 0; font-size: 12px; line-height: 16px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-muted); }
  h1 { margin: 0; font-family: 'Fraunces', Georgia, 'Times New Roman', serif; font-weight: 400; font-size: clamp(32px, 4vw, 44px); line-height: 1.12; letter-spacing: -0.01em; text-wrap: balance; }
  .lead { margin: 0; color: var(--ink-muted); max-width: 32em; }
  .go { display: flex; flex-wrap: wrap; gap: 12px; }
  .kb { --kb-h: 48px; --kb-fill: var(--accent); --kb-line: var(--accent); padding: 0 26px; color: var(--on-accent); font-weight: 600; }
</style>

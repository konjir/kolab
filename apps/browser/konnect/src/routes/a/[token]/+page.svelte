<!--
  A public link, `/a/<token>` (docs/plans/konnect-artifacts.md, "Public links"): for anyone, with
  no sign-in (it is no team's page, so nothing here asks for one), and kept out of search engines.
  @konjir/browser-artifacts' PublicArtifact draws it.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { PublicArtifact } from '@konjir/browser-artifacts';
  import Markdown from '#lib/Markdown.svelte';

  let title = $state<string>();
</script>

<svelte:head>
  <title>{title ?? 'Shared artifact'} · konnect</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<PublicArtifact token={page.params.token!} markdown={Markdown} bind:title />

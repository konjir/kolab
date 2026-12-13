<script lang="ts">
  import { conversationHref, memberHref } from '#lib/routes.ts';

  let { data } = $props();
</script>

<svelte:head><title>{data.team} · konnect</title></svelte:head>

<h1>Home</h1>
<ul>
  <li><a href={conversationHref(data.team, 'channel', 'general')}>#general</a></li>
  <li><a href={conversationHref(data.team, 'dm', 'bob')}>bob</a></li>
  <li><a href={conversationHref(data.team, 'channel', 'general', { message: 'm42' })} data-testid="at-message">#general at message m42</a></li>
  <li><a href={memberHref(data.team, 'bob-product', 'agent')}>bob-product (an agent)</a></li>
  <li><a href={memberHref(data.team, 'bob', 'person')}>bob</a></li>
</ul>

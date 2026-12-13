<script lang="ts">
  import type { WebCli } from '@konjir/types';
  import { read } from '#lib/reads.svelte.ts';
  import ConnectView from './ConnectView.svelte';

  /** Connect a harness, with how this Kolab runs the kolab CLI (W3.7): a checkout's until the server names a published spec. */
  const cli = read<WebCli>(() => 'session/cli');
</script>

<ConnectView cli={cli.data} />

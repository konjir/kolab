<!-- Said when what is being edited changed under the draft, or a save was refused for it: with Reload. -->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';

  /** `who`: how it can have changed, when no agent writes it (a team's guidance, which only its owner does). */
  interface Props { what: string; who?: string; onreload: () => void }
  let { what, who = 'an agent of yours wrote to it, or you did somewhere else', onreload }: Props = $props();
</script>

<div class="k-notice" role="status" data-testid="moved">
  <Icon name="info" />
  <div>
    <p>{what} changed since you read it here: {who}. Reload to see what is there now; what you wrote here is replaced, so copy anything you want to keep first.</p>
    <button type="button" class="kb line small" data-testid="reload" onclick={onreload}>Reload</button>
  </div>
</div>

<style>
  p { margin: 0 0 8px; }
</style>

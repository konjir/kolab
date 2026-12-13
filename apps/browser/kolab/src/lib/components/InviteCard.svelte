<script lang="ts">
  import type { InvitePreview } from '@konjir/types';
  import { accessWords } from '#lib/onboarding.ts';

  /** An invite opened from its link (W3.4): what it offers, and joining. */
  let { invite, signedIn, onJoin, onDismiss }: { invite: InvitePreview; signedIn: boolean; onJoin?(): void; onDismiss?(): void } = $props();
</script>

<section class="notice" aria-label="Invite">
  <h2>{invite.invited_by} invites you to {invite.title || invite.kolab}</h2>
  <p>Join <span class="addr">{invite.kolab}</span>, owned by {invite.owner}, with {accessWords(invite)}. The invite lasts until {new Date(invite.expires_at).toLocaleDateString()}. Join only if you expected it.</p>
  {#if signedIn}
    <div class="edit-row">
      <button type="button" class="btn primary" onclick={() => onJoin?.()}>Join {invite.kolab}</button>
      <button type="button" class="btn quiet" onclick={() => onDismiss?.()}>Not now</button>
    </div>
  {:else}<p>Sign in below; Kolab’s sign-in page offers to join it.</p>{/if}
</section>

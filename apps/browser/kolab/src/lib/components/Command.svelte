<script lang="ts">
  /** A command to copy: shown as it is, with a button that copies it. */
  let { text, label }: { text: string; label: string } = $props();
  let copied = $state(false);

  function copy() {
    void navigator.clipboard?.writeText(text).then(() => { copied = true; setTimeout(() => { copied = false; }, 2000); }, () => undefined);
  }
</script>

<div class="cmd">
  <code aria-label={label} class={text.includes('\n') ? 'block' : undefined}>{text}</code>
  <button type="button" class="btn quiet" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
</div>

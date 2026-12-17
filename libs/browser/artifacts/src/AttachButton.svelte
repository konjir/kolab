<!--
  The composer's attach button (docs/plans/konnect-artifacts.md, "Making one"): Choose file, and
  Take photo on a phone. What is chosen goes to PublishDialog, through the app. Making one from
  nothing is NewArtifactButton's, beside it.
-->
<script lang="ts">
  import Glyph from './Glyph.svelte';
  import Menu from './Menu.svelte';

  interface Props {
    onFile: (file: File) => void;
    disabled?: boolean;
  }
  let { onFile, disabled = false }: Props = $props();
  let chooser = $state<HTMLInputElement>();
  let camera = $state<HTMLInputElement>();
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const picked = (e: Event & { currentTarget: HTMLInputElement }) => {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (f) onFile(f);
  };
</script>

<Menu label="Attach" testid="attach" align="start" placement="up" class="ka-attach" {disabled}>
  {#snippet button()}<Glyph name="attach" size={20} />{/snippet}
  {#snippet children(close)}
    <button type="button" class="ka-item" onclick={() => { close(); chooser?.click(); }} data-testid="attach-file"><Glyph name="upload" />Choose file</button>
    {#if phone}
      <button type="button" class="ka-item" onclick={() => { close(); camera?.click(); }} data-testid="attach-photo"><Glyph name="camera" />Take photo</button>
    {/if}
  {/snippet}
</Menu>
<input bind:this={chooser} type="file" class="ka-hidden" tabindex="-1" aria-hidden="true" onchange={picked} data-testid="attach-input" />
<input bind:this={camera} type="file" accept="image/*" capture="environment" class="ka-hidden" tabindex="-1" aria-hidden="true" onchange={picked} />

<style>
  .ka-hidden { display: none; }
  :global(.ka-attach) { width: var(--tap, 36px); height: var(--tap, 36px); border-radius: var(--r-md); }
</style>

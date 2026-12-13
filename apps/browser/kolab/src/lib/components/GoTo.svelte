<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import { parseKj, routeOf } from '#lib/util.ts';

  /**
   * Goes to a `kj:` address: in the session's kolab, the node's page; in another kolab, read in place,
   * where Kolab answers only if the session may read it (D49). A ruling's name, D104, opens it among
   * the rulings. What was typed stays, so a mistyped address can be fixed rather than typed again.
   */
  let text = $state('');
  let bad = $state(false);
  const here = $derived(app.me?.kolab ?? '');

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const ref = /^\s*(D\d{1,4})\s*$/i.exec(text);
    if (ref) { bad = false; app.go(`rulings/${ref[1].toUpperCase()}`); return; }
    const a = parseKj(text);
    bad = !a;
    if (a) app.go(routeOf(a, here));
  }
</script>

<form class="goto" role="search" onsubmit={submit}>
  <label for="goto">Go to an address or ruling</label>
  <input id="goto" bind:value={text} spellcheck={false} autocomplete="off" aria-invalid={bad} aria-describedby="goto-hint" oninput={() => { bad = false; }} />
  <!-- Always there, so a screen reader announces the error when its text arrives. -->
  <span id="goto-hint" class={bad ? 'err' : 'hint'} aria-live="polite">
    {#if bad}That isn’t an address. One looks like kj:kolab#TEN1, or kj:other-kolab/node#R1; a ruling, D104.{:else}For example <span class="mono">kj:{here}#R1</span> or <span class="mono">D104</span>{/if}
  </span>
</form>

<script lang="ts">
  import { app } from '#lib/app.svelte.ts';
  import LearnMore from './LearnMore.svelte';

  /**
   * Signing in (D55): with the identity provider (GitHub), through Kolab's own OAuth server, coming
   * back to this address; or, where token sign-in is on (development), by pasting a session token of
   * one's own.
   */
  let token = $state('');
  let error = $state(app.signInError);
  let busy = $state(false);
  const provider = $derived(app.methods?.provider);
  const tokens = $derived(app.methods ? app.methods.token : false);
  const KOLAB_IN_A_LINE = 'Kolab keeps a team’s spec and the code built from it in step. People and their agents write down what the software should do and how it’s built, and when a requirement changes, Kolab marks exactly what relied on it.';

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = await app.signInWithToken(token.trim());
    busy = false;
  }
</script>

<main class="signin">
  <section class="newk" aria-labelledby="si-title">
    <h1 class="section-title" id="si-title">Sign in to Kolab</h1>
    <p class="signin-lead">{KOLAB_IN_A_LINE}</p>
    {#if error && !tokens}<p class="err" role="alert">{error}</p>{/if}
    {#if provider}
      <div class="edit-row"><a class="btn primary" href={app.signInHref()} data-testid="sign-in-link" data-sveltekit-reload>Sign in with {provider}</a></div>
      <p class="why-not">Sign in, or sign up, with {provider}. You choose the kolab and role to work in. Kolab keeps your session in this browser’s cookies, out of the page’s reach; it renews itself until you sign out.</p>
    {/if}
    {#if !app.methods}<p class="loading" role="status"><span class="pulse" aria-hidden="true"></span>Finding out how to sign in…</p>{/if}
    {#if app.methods && !provider && !tokens}<p class="why-not">This Kolab has no way to sign in from the web set up yet. Ask whoever runs it.</p>{/if}
    {#if tokens}
      <p class="why-not">{provider ? 'Or, for development, paste' : 'Paste'} the session token you were given: your own, as a person, not an agent’s. It names you, your kolab and your role. Kolab keeps it in this browser’s cookie, out of the page’s reach, until the browser closes; signing out ends the session.</p>
      <form onsubmit={submit}>
        <div class="field"><label for="token">Session token</label>
          <input id="token" type="password" autocomplete="off" spellcheck={false} bind:value={token} aria-invalid={!!error} aria-describedby={error ? 'token-err' : undefined} />
          {#if error}<span class="err" id="token-err" role="alert">{error}</span>{/if}
          <span class="hint">An admin opens one for you: <span class="addr">kolab admin_open_session actor=you role=product kolab=…</span></span></div>
        <div class="edit-row"><button type="submit" class="btn" disabled={!token.trim() || busy}>Sign in with a token</button></div>
      </form>
    {/if}
  </section>
  <LearnMore />
</main>

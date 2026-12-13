<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '#lib/session.svelte.ts';
  import { fromBase64Url, pushSupport, type PushSupport } from '#lib/push.ts';

  let { data } = $props();

  // PROTOTYPE of the Notifications screen's push (the plan's part 4): offered where the browser
  // has web push, and on an iPhone once konnect is on the Home Screen.
  let support = $state<PushSupport>({ kind: 'unsupported', why: '' });
  let permission = $state<NotificationPermission | 'none'>('none');
  let endpoint = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');
  /** PROTOTYPE: what this browser says of itself, for trying konnect on a phone. */
  let env = $state('');

  const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

  onMount(async () => {
    env = `secure ${isSecureContext}, standalone ${standalone()}, worker ${'serviceWorker' in navigator}, push ${'PushManager' in window}, notifications ${'Notification' in window ? Notification.permission : 'none'}, badge ${'setAppBadge' in navigator}`;
    support = pushSupport({
      userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: standalone(),
      hasPush: 'PushManager' in window && 'Notification' in window, hasWorker: 'serviceWorker' in navigator, secure: isSecureContext,
    });
    if (support.kind !== 'ready') return;
    permission = Notification.permission;
    const reg = await navigator.serviceWorker.ready;
    endpoint = (await answered(reg.pushManager.getSubscription()).catch(() => null))?.endpoint ?? null;
  });

  /** The iOS simulator's push service can't start, and there the push manager never answers: say so
   * rather than leave the button busy for good. */
  const answered = <T,>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('The browser\'s push service didn\'t answer: try again later.')), 20_000))]);

  async function turnOn() {
    busy = true; error = '';
    try {
      permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notifications are blocked for konnect: allow them in the browser\'s settings.');
      const kolab = await session.api(data.team);
      const { public_key } = await kolab.webPushKey();
      const reg = await navigator.serviceWorker.ready;
      let sub = await answered(reg.pushManager.getSubscription());
      // A subscription made to another key (Kolab's changed) gets nothing: make a new one.
      const key = sub?.options.applicationServerKey;
      if (sub && key && btoa(String.fromCharCode(...new Uint8Array(key))) !== btoa(String.fromCharCode(...fromBase64Url(public_key)))) { await sub.unsubscribe(); sub = null; }
      sub ??= await answered(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(public_key) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await kolab.registerWebPush(json);
      endpoint = json.endpoint;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function turnOff() {
    busy = true; error = '';
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await answered(reg.pushManager.getSubscription());
      if (sub) { await (await session.api(data.team)).unregisterWebPush(sub.endpoint); await sub.unsubscribe(); }
      endpoint = null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Notifications · {data.team} · konnect</title></svelte:head>
<h1>Notifications</h1>

{#if support.kind === 'install-first'}
  <section data-testid="install-first">
    <p>On an iPhone or iPad, konnect sends notifications once it's on your Home Screen.</p>
    <ol>
      <li>In Safari, tap <strong>Share</strong>: in the <strong>⋯</strong> menu beside the address on iOS 26 and later, in the toolbar before.</li>
      <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
      <li>Open konnect from your Home Screen, and come back here.</li>
    </ol>
  </section>
{:else if support.kind === 'unsupported'}
  <p data-testid="push-unsupported">{support.why}</p>
{:else if endpoint}
  <p data-testid="push-state">Push is on for this browser.</p>
  <button type="button" onclick={turnOff} disabled={busy}>Turn off push</button>
{:else}
  <p data-testid="push-state">{permission === 'denied' ? 'Notifications are blocked for konnect in this browser\'s settings.' : 'Get a notification when someone messages you, while konnect is closed.'}</p>
  <button type="button" onclick={turnOn} disabled={busy || permission === 'denied'}>Turn on push</button>
{/if}
{#if error}<p role="alert" data-testid="push-error">{error}</p>{/if}
<p class="env" data-testid="push-env">{env}</p>

<style>
  .env { margin-top: 2rem; font-size: 0.8rem; color: var(--ink-muted); }
</style>

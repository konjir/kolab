<script lang="ts">
  import { onMount } from 'svelte';
  import { Icon } from '@konjir/browser-ui';
  import type { NotificationPrefs } from '@konjir/types';
  import { keys } from '@konjir/konnect-client/query';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { session } from '#lib/session.svelte.ts';
  import { fromBase64Url, pushSupport, type PushSupport } from '#lib/push.ts';
  import { AGENT_NOTIFY_CHOICES } from '#lib/agent-conversations.ts';
  import { displayName } from '#lib/names.ts';
  import { channelsQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { memberHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();

  // Push on this browser (the plan's part 4): offered where the browser has web push, and on an
  // iPhone once konnect is on the Home Screen.
  let support = $state<PushSupport>({ kind: 'unsupported', why: '' });
  let permission = $state<NotificationPermission | 'none'>('none');
  let endpoint = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');
  /** What this browser says of itself, for trying konnect on a phone (shown under "About this browser"). */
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
      const api = await session.api(data.team);
      const { public_key } = await api.webPushKey();
      const reg = await navigator.serviceWorker.ready;
      let sub = await answered(reg.pushManager.getSubscription());
      // A subscription made to another key (konnect's changed) gets nothing: make a new one.
      const key = sub?.options.applicationServerKey;
      if (sub && key && btoa(String.fromCharCode(...new Uint8Array(key))) !== btoa(String.fromCharCode(...fromBase64Url(public_key)))) { await sub.unsubscribe(); sub = null; }
      sub ??= await answered(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(public_key) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await api.registerWebPush(json);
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

  // What this team pushes to the person (konnect keeps it, for every device of theirs). A konnect
  // from before 2026-12-24 keeps it for an installed app's sign-in only, and then this part isn't shown.
  // What they are notified of each of their agents is chosen on that agent's page, as its own
  // setting; here each is a row saying the choice and leading there.
  const qc = useQueryClient();
  const channels = channelsQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const prefs = createQuery(() => ({
    queryKey: keys.notificationPrefs(data.team),
    queryFn: async () => (await session.api(data.team)).notificationPrefs(),
    enabled: !!session.cache.person,
    retry: false,
  }));
  let saving = $state(false);
  let prefsError = $state('');
  async function save(change: { level?: NotificationPrefs['level']; muted_channels?: string[]; hide_preview?: boolean }) {
    saving = true; prefsError = '';
    try {
      const next = await (await session.api(data.team)).setNotificationPrefs(change);
      qc.setQueryData(keys.notificationPrefs(data.team), next);
    } catch (e) { prefsError = e instanceof Error ? e.message : String(e); } finally { saving = false; }
  }
  const LEVELS: { level: NotificationPrefs['level']; label: string }[] = [
    { level: 'all', label: 'Every message' },
    { level: 'mentions_and_dms', label: 'Mentions and direct messages' },
    { level: 'none', label: 'Nothing' },
  ];
</script>

<svelte:head><title>Notifications · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} title="Notifications" testid="notifications">
  <p class="k-body">From {data.team}, on this browser and wherever else you use konnect.</p>
  <section class="k-section">
    <h2 class="k-section-title">Push on this browser</h2>
    <div class="k-card">
      {#if support.kind === 'install-first'}
        <div class="pad" data-testid="install-first">
          <p>On an iPhone or iPad, konnect sends notifications once it's on your Home Screen.</p>
          <ol>
            <li>In Safari, tap <strong>Share</strong>: in the <strong>⋯</strong> menu beside the address on iOS 26 and later, in the toolbar before.</li>
            <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open konnect from your Home Screen, and come back here.</li>
          </ol>
        </div>
      {:else if support.kind === 'unsupported'}
        <p class="k-hint" data-testid="push-unsupported">{support.why}</p>
      {:else if endpoint}
        <div class="k-row"><Icon name="notifications" /><span class="k-row-label" data-testid="push-state">Push is on for this browser.</span>
          <button type="button" class="kb line small" onclick={turnOff} disabled={busy}>Turn off push</button></div>
      {:else}
        <div class="k-row"><Icon name="notifications" /><span class="k-row-label" data-testid="push-state">{permission === 'denied' ? 'Notifications are blocked for konnect in this browser\'s settings.' : 'Get a notification when someone messages you, while konnect is closed.'}</span>
          <button type="button" class="kb fill small" onclick={turnOn} disabled={busy || permission === 'denied'}>Turn on push</button></div>
      {/if}
    </div>
    {#if error}<p class="k-problem" role="alert" data-testid="push-error">{error}</p>{/if}
  </section>

  {#if prefs.data}
    {@const p = prefs.data}
    <section class="k-section">
      <h2 class="k-section-title">What reaches you from {data.team}</h2>
      <div class="k-card" role="radiogroup" aria-label="What reaches you">
        {#each LEVELS as l (l.level)}
          <button type="button" class="k-row" role="radio" aria-checked={p.level === l.level} disabled={saving} data-testid="level-{l.level}" onclick={() => save({ level: l.level })}>
            <span class="k-row-label">{l.label}</span>{#if p.level === l.level}<span class="tick"><Icon name="check" /></span>{/if}
          </button>
        {/each}
      </div>
    </section>
    {#if p.level !== 'none' && channels.data?.channels.length}
      <section class="k-section">
        <h2 class="k-section-title">Muted channels</h2>
        <div class="k-card">
          {#each channels.data.channels as c (c.channel)}
            {@const muted = p.muted_channels.includes(c.channel)}
            <label class="k-row"><Icon name={muted ? 'capped' : 'channel'} /><span class="k-row-label">{c.channel}</span>
              <input type="checkbox" class="k-switch" checked={muted} disabled={saving} data-testid="mute-{c.channel}"
                onchange={(e) => save({ muted_channels: e.currentTarget.checked ? [...p.muted_channels, c.channel] : p.muted_channels.filter((m) => m !== c.channel) })} /></label>
          {/each}
        </div>
      </section>
    {/if}
    {#if Object.keys(p.agents).length}
      <section class="k-section" data-testid="notify-agents">
        <h2 class="k-section-title">About your agents</h2>
        <div class="k-card">
          {#each Object.entries(p.agents) as [agent, choice] (agent)}
            <a class="k-row" href={memberHref(data.team, agent, 'agent')} data-testid="notify-agent-{agent}"><Icon name="agent" /><span class="k-row-label">{displayName(agent, members.data?.members)}</span><span class="k-row-detail">{AGENT_NOTIFY_CHOICES.find((c) => c.value === choice)?.label ?? choice}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
          {/each}
        </div>
        <p class="k-body small" data-testid="notify-agents-said">{p.level === 'none' ? `With Nothing chosen above, none of these reaches you either. ` : ''}Chosen on each agent's page, as a setting of that agent alone.</p>
      </section>
    {/if}
    <section class="k-section">
      <h2 class="k-section-title">Privacy</h2>
      <div class="k-card">
        <label class="k-row"><Icon name="notifications" /><span class="k-row-label">Hide the message's words</span>
          <input type="checkbox" class="k-switch" checked={p.hide_preview} disabled={saving} data-testid="hide-preview" onchange={(e) => save({ hide_preview: e.currentTarget.checked })} /></label>
        <p class="k-hint">Shown, a notification has the sender, the conversation and the first words of the message.</p>
      </div>
    </section>
    {#if prefsError}<p class="k-problem" role="alert">{prefsError}</p>{/if}
  {/if}

  <details class="about">
    <summary>About this browser</summary>
    <p data-testid="push-env">{env}</p>
  </details>
</Screen>

<style>
  .pad { padding: 12px 14px; }
  .pad p { margin: 0 0 8px; }
  ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
  .tick { color: var(--accent); }
  .small { margin: 0; font-size: var(--fs-sm); }
  .about { font-size: var(--fs-sm); color: var(--ink-muted); }
  .about summary { cursor: pointer; }
</style>

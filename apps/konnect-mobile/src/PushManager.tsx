/**
 * Push for the person: after each sign-in (not at launch), the phone's token is got and registered
 * with Kolab (S4; registering deletes the sign-in's other tokens). A notification's tap opens its
 * conversation, at its message, once per tap; its address names its team, so one for another team
 * moves the sign-in there as it opens (app/[team]/_layout.tsx). Each push received
 * re-reads the person's teams, for the switcher's dots. What happened is kept for the Notifications
 * screen to say.
 */
import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, usePathname, type Href } from 'expo-router';
import Storage from '@/kv';
import { useEffect, useRef, useState } from 'react';
import { useAuth, type Auth } from './auth/AuthProvider';
import { openTeamAt } from './routes';
import { tapHandler, type Tap } from './notification-taps';
import { kolabHasPush, PUSH_STATUS_KEY, PUSH_TOKEN_KEY, pushToken, registerDevice, routeOf } from './push';

/** Shows a notification that arrives while the app is open, set once, when push first starts. */
let handling = false;
function showWhileOpen() {
  if (handling) return;
  handling = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true }),
  });
}

export function PushManager() {
  const auth = useAuth();
  const qc = useQueryClient();
  const signedIn = !!auth.current;
  // The latest auth, for the tap handler set up once.
  const latest = useRef<Auth>(auth);
  useEffect(() => { latest.current = auth; });

  // After each sign-in: the token, registered.
  useEffect(() => {
    if (!signedIn) return;
    showWhileOpen();
    let live = true;
    void (async () => {
      // Pushes come through konnect's Expo project, whose token only Konjir's Kolab holds: another
      // Kolab can't send them, so the phone's push token is never handed to it.
      if (!latest.current.server.isDefault) {
        await Storage.setItem(PUSH_STATUS_KEY, 'Notifications come only from Konjir\'s Kolab; this server has none.');
        return;
      }
      const got = await pushToken().catch((e: Error) => ({ ok: false as const, why: e.message }));
      if (!live) return;
      if (!got.ok) { await Storage.setItem(PUSH_STATUS_KEY, got.why); return; }
      await Storage.setItem(PUSH_TOKEN_KEY, got.token);
      let said: string;
      try {
        const client = await latest.current.client();
        if (!(await kolabHasPush(client))) said = 'This Kolab has no push yet.';
        else { await registerDevice(client, got.token); said = 'On.'; }
      } catch (e) { said = (e as Error).message; }
      await Storage.setItem(PUSH_STATUS_KEY, said);
    })();
    return () => { live = false; };
  }, [signedIn, auth.signIns]);

  // Taps, each once, whichever way they come.
  const [seen] = useState(() => new Set<string>());
  const tapped = (data: unknown) => {
    // A push is from Konjir's Kolab (above): its team names mean nothing on another server.
    if (!latest.current.server.isDefault) return;
    const to = routeOf(data);
    if (!to) return;
    // Push is the person's, from every team. One for the team on screen opens over it; one for
    // another team takes the place of every screen, as the team menu does, and its team's
    // layout moves the sign-in there, or says why it can't.
    if (latest.current.current?.team === to.team) router.push(to.path as Href);
    else openTeamAt(to.path as Href, to.team);
  };
  // The one that launched the app, then cleared so it never opens again: once `/` has gone on to
  // the team's Home (app/index.tsx), which would otherwise take the place of what the tap opened.
  const landed = usePathname() !== '/';
  useEffect(() => {
    if (landed && tapHandler(tapped, seen)(Notifications.getLastNotificationResponse?.() as Tap | null)) void Notifications.clearLastNotificationResponseAsync?.().catch(() => undefined);
  }, [landed, seen]);
  useEffect(() => {
    const handle = tapHandler(tapped, seen);
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      if (handle(r as unknown as Tap)) void Notifications.clearLastNotificationResponseAsync?.().catch(() => undefined);
    });
    // Each push may be another team's: their dots and badges are read again.
    const heard = Notifications.addNotificationReceivedListener?.(() => void qc.invalidateQueries({ queryKey: ['account'] }));
    return () => { sub?.remove?.(); heard?.remove?.(); };
  }, [qc, seen]);
  return null;
}

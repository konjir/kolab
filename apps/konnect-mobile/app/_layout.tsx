import * as Linking from 'expo-linking';
import { router, Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { AuthProvider, useAuth } from '@/auth/AuthProvider';
import { SIDEBAR_WIDTH, useDesk } from '@/desk';
import { restoreTheme } from '@/device-prefs';
import { Dialogs, tell } from '@/dialogs';
import { remember } from '@/auth/pending-link';
import { setBadge } from '@/badge';
import { KolabCache } from '@/kolab/live';
import { Home } from '@/Home';
import { Horizon } from '@/Horizon';
import { PushManager } from '@/PushManager';
import { teamHome, teamOf } from '@/routes';
import { useStackOptions } from '@/stack';
import { useAppTheme } from '@/theme';

// The splash stays up until the stored sign-ins are read, so the tabs never flash before the gate;
// meanwhile the theme chosen on this phone, if it isn't the phone's own, is put back.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
void restoreTheme().catch(() => undefined);

export default function RootLayout() {
  return (
    <AuthProvider>
      <KolabCache>
        <Gate />
      </KolabCache>
    </AuthProvider>
  );
}

/**
 * The auth gate: signed in to no team, the app is the sign-in screen and nothing else; a deep link
 * opened meanwhile is remembered and followed after sign-in. Signing out of the last team comes
 * back here.
 */
function Gate() {
  const auth = useAuth();
  const { theme, colors } = useAppTheme();
  const signedIn = auth.teams.length > 0;
  const desk = useDesk() && signedIn;
  const url = Linking.useLinkingURL();
  const options = useStackOptions();
  useEffect(() => { void SystemUI.setBackgroundColorAsync(colors.surface); }, [colors.surface]);
  useEffect(() => { if (auth.ready) void SplashScreen.hideAsync().catch(() => undefined); }, [auth.ready]);
  useEffect(() => { if (auth.ready && !signedIn) remember(url); }, [auth.ready, signedIn, url]);
  // Signed out, nothing is unread: the icon's badge, or a browser tab's title, says so.
  useEffect(() => { if (auth.ready && !signedIn) void setBadge(0); }, [auth.ready, signedIn]);
  // The sign-in moved to another team. An address that names it asked for the move (a link, the
  // team menu, a notification) and shows it already. One that names another team stays, and says
  // the sign-in moved on (app/[team]/_layout.tsx): in a browser, another tab may have moved it, and
  // this tab keeps what it showed. Otherwise, as when Kolab moved the sign-in because the person
  // lost the team, or on a phone, which has no other tab: to the new team's Home, every screen of
  // the team before closed, with what was being written in them.
  const team = auth.current?.team;
  const path = usePathname();
  const at = useRef(path);
  useEffect(() => { at.current = path; }, [path]);
  const shown = useRef(team);
  const lost = useRef<string | undefined>(undefined);
  useEffect(() => {
    const was = shown.current;
    shown.current = team;
    if (!was || !team || was === team) return;
    const named = teamOf(at.current);
    const movedByKolab = lost.current === team;
    lost.current = undefined;
    if (named === team || (named && Platform.OS === 'web' && !movedByKolab)) return;
    if (router.canDismiss()) router.dismissAll();
    router.replace(teamHome(team));
  }, [team]);
  // Kolab moved the sign-in because the person lost the team: say so.
  const { moved, clearMoved } = auth;
  useEffect(() => {
    if (!moved) return;
    lost.current = moved.to;
    tell(`You're no longer in ${moved.from}`, moved.to ? `konnect moved you to ${moved.to}.` : undefined);
    clearMoved();
  }, [moved, clearMoved]);
  if (!auth.ready) return null;
  return (
    <>
      <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
      {/* In a browser wider than a phone, the phone's layout in a column in the middle
          (docs/plans/konnect-web.md); a phone's screen is the column. At a desk's width, Home's
          list is a sidebar beside it (src/desk.ts). */}
      <View style={[styles.page, { backgroundColor: colors.surface }]}>
        <View style={[styles.panes, desk && styles.desk]}>
        {desk && <View testID="side" style={[styles.side, { borderRightColor: colors.line }]}><Home sidebar /></View>}
        <View style={desk ? styles.pane : styles.column}>
          <Stack screenOptions={options}>
            {/* First, so it is where the gate lands while signed out. */}
            <Stack.Protected guard={!signedIn}>
              <Stack.Screen name="sign-in" />
              <Stack.Screen name="server" options={{ headerShown: true, title: '' }} />
              {/* Where Kolab sends a browser back with a sign-in's answer; once signed in, the guard moves on. */}
              <Stack.Screen name="oauth" />
            </Stack.Protected>
            <Stack.Protected guard={signedIn}>
              {/* `/`, which goes on to the sign-in's team; then each team's screens, under its name
                  (app/[team]/), one entry for each team, so a team's address never reuses another's. */}
              <Stack.Screen name="index" />
              <Stack.Screen name="[team]" getId={({ params }) => (params as { team?: string } | undefined)?.team} />
              <Stack.Screen name="notifications" />
              <Stack.Screen name="about" />
              <Stack.Screen name="delete-account" />
              <Stack.Screen name="dev" />
            </Stack.Protected>
          </Stack>
        </View>
        </View>
      </View>
      {signedIn && <PushManager />}
      <Horizon />
      <Dialogs />
    </>
  );
}

const styles = StyleSheet.create({
  // A browser has no home indicator's space under the screen: room for the horizon (11 points) instead.
  page: { flex: 1, alignItems: 'center', paddingBottom: Platform.OS === 'web' ? 11 : 0 },
  panes: { flex: 1, width: '100%', alignItems: 'center' },
  desk: { flexDirection: 'row', alignItems: 'stretch', maxWidth: 1240 },
  side: { width: SIDEBAR_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  column: { flex: 1, width: '100%', maxWidth: Platform.OS === 'web' ? 760 : undefined },
  // Beside the sidebar the pane takes what is left of the row, with no cap of its own.
  pane: { flex: 1, minWidth: 0 },
});

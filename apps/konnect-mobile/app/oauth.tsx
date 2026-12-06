import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/AuthProvider';
import { SignInStopped } from '@/auth/sign-in';
import { FAMILIES, useAppTheme } from '@/theme';
import { Button, Problem } from '@/ui';
import { Wordmark } from '@/Wordmark';

/**
 * Where Kolab sends a browser back with a sign-in's answer (`/oauth?code=…`): the second half of
 * the sign-in the tab began on the sign-in screen. The answer is taken out of the address bar
 * before anything else (takeResumed), exchanged, and the app opens where the person was going.
 * A phone never shows this: its answer comes to the auth session, and the link itself goes home
 * (app/+native-intent.tsx).
 */
export default function OAuthAnswer() {
  const auth = useAuth();
  const { colors } = useAppTheme();
  const [problem, setProblem] = useState<string>();
  const [idle, setIdle] = useState(false);
  // Its sign-in is done. The navigator may keep this screen, and show it again once signed out.
  const [over, setOver] = useState(false);

  useEffect(() => {
    if (!auth.ready) return;
    let live = true;
    auth.resumeSignIn().then((done) => {
      if (!live) return;
      if (!done) setIdle(true);
      else { setOver(true); router.replace((done.next ?? '/') as Href); }
    }, (e: unknown) => {
      if (live) setProblem(e instanceof SignInStopped ? `Not signed in: ${e.message}.` : `Couldn't sign in: ${e instanceof Error ? e.message : String(e)}`);
    });
    return () => { live = false; };
    // auth is the same provider throughout; its being ready decides when to start.
  }, [auth.ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // No answer to take: opened by hand, or reloaded after the sign-in was done.
  if (idle || (over && auth.teams.length === 0)) return <Redirect href="/sign-in" />;
  return (
    <View testID="oauth-screen" style={[styles.screen, { backgroundColor: colors.surface }]}>
      <Wordmark height={64} />
      {problem
        ? <>
          <Problem>{problem}</Problem>
          <Button testID="oauth-back" label="Back to sign-in" onPress={() => router.replace('/')} />
        </>
        : <Text style={[styles.small, { color: colors['ink-muted'] }]}>Signing in</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', gap: 20 },
  small: { fontFamily: FAMILIES.sans, fontSize: 15, lineHeight: 21, textAlign: 'center' },
});

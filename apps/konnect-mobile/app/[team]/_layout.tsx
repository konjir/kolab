import { Redirect, Stack, useGlobalSearchParams, useLocalSearchParams, usePathname, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/auth/AuthProvider';
import { CancelButton } from '@/HeaderButtons';
import { isTeamScreen, onTeamOpened, queryOf, teamHome, withTeam } from '@/routes';
import { useStackOptions } from '@/stack';
import { useMyTeams } from '@/TeamSwitcher';
import { FAMILIES, useAppTheme } from '@/theme';
import { Button, Problem } from '@/ui';

/**
 * A team's screens, under its name: `/<team>/…` (docs/plans/konnect-links-search-layers.md,
 * part 1). The address says which team, and the sign-in follows it:
 *
 * - the sign-in's team: its screens;
 * - another of the person's teams, newly opened (a link, a reload, the team menu, a notification):
 *   the sign-in moves there, "Switching to <team>…" meanwhile;
 * - a team the person isn't in: they're told so, with a way to the team they're in;
 * - a team whose screens were showing when the sign-in moved on (another tab of the browser switched,
 *   for one sign-in serves every tab): this one says so, with a way back while the person is still
 *   in it, and says they're no longer in it once they aren't.
 *
 * An address from before addresses named a team (`/instructions`, `/note?name=…`) lands here, with
 * the screen's name for a team's, and goes on to that screen in the sign-in's team. A team may have
 * such a name all the same: one of the person's teams of that name is that team, never an old
 * address.
 */
export default function TeamLayout() {
  const { team = '' } = useLocalSearchParams<{ team: string }>();
  const auth = useAuth();
  const current = auth.current?.team;
  const path = usePathname();
  const params = useGlobalSearchParams();
  const options = useStackOptions();
  const mine = useMyTeams();
  // A screen's name, which isn't the sign-in's team: an old address unless it is one of the
  // person's teams, which is known once their teams are read, or can't be (Kolab failing, or
  // offline: the read waits for the network, paused). Unread, it is an old address.
  const named = isTeamScreen(team) && team !== current;
  const teams = mine.data?.teams.map((t) => t.kolab) ?? [];
  const decided = !named || !!mine.data || !!mine.error || mine.isPaused;
  const old = named && decided && !teams.includes(team);
  const here = `${path}${queryOf(params, ['team'])}`;
  const showing = useFollowAddress(team, decided && !old);
  if (!current || !decided) return null; // signed out, the root layout's gate shows the sign-in screen
  if (old) return <Redirect href={(withTeam(here, current, teams) ?? teamHome(current)) as Href} />;
  // The stack stays, whatever is shown, so the screens open in it are there again once the sign-in
  // is back in this team: a navigator taken away and put back loses them, and in a browser its
  // address with them. Meanwhile each screen is the notice in its place, never mounted, so none
  // reads another team's data under this team's address.
  return (
    <Stack screenOptions={options}
      screenLayout={({ children }) => (showing.is === 'here' ? children : <Elsewhere team={team} current={current} showing={showing} />)}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="c/[kind]/[name]" />
      <Stack.Screen name="browse" />
      <Stack.Screen name="search" />
      <Stack.Screen name="new" options={{ presentation: 'modal', headerLeft: () => <CancelButton /> }} />
      <Stack.Screen name="profile/[actor]" />
      <Stack.Screen name="agent/[actor]" />
      <Stack.Screen name="team" />
      <Stack.Screen name="instructions" />
      <Stack.Screen name="agent-profiles" />
      <Stack.Screen name="agent-profile/[name]" />
      <Stack.Screen name="note" />
      <Stack.Screen name="config-version" />
      <Stack.Screen name="machines" />
      <Stack.Screen name="forward" options={{ presentation: 'modal', headerLeft: () => <CancelButton /> }} />
      <Stack.Screen name="details/[name]" />
      <Stack.Screen name="notifications" />
    </Stack>
  );
}

type Showing =
  | { is: 'here' }
  | { is: 'switching' }
  | { is: 'not-in'; canSwitch: boolean }
  | { is: 'moved-on'; back?: () => void }
  | { is: 'gone' }
  | { is: 'offline'; again: () => void }
  | { is: 'failed'; why: string; again: () => void };

/**
 * Moves the sign-in to the address's team, once, when the address is opened in another of the
 * person's teams; and what to show meanwhile, or after. Whether the person is in the team is read
 * afresh from Kolab first, and again once the sign-in has moved on: a team just made, or an
 * invitation just accepted, isn't in the list read before, and a team left or erased is still in it.
 */
function useFollowAddress(team: string, follow: boolean): Showing {
  const auth = useAuth();
  const current = auth.current?.team;
  const mine = useMyTeams();
  // The address's team has been the sign-in's while this showed it: if the sign-in moves on now,
  // it moved elsewhere (another tab), and this one stays, saying so.
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState<string>();
  // The sign-in's team when the person's teams were last read afresh: when the address was another
  // team's, and again each time the sign-in moves on from it.
  const [freshFor, setFreshFor] = useState<string>();
  const asked = useRef(false);
  const { refetch } = mine;
  // Read afresh: what was read before is no answer, and a failed read leaves it so (Try again).
  const reread = (now: string) => void refetch().then((r) => { if (!r.error) setFreshFor(now); });
  if (follow && current === team && (!seen || failed)) { setSeen(true); setFailed(undefined); }
  const readFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!follow || !current || current === team || readFor.current === current) return;
    readFor.current = current;
    reread(current);
  });
  const fresh = !!mine.data && !!current && freshFor === current;
  const member = !!mine.data?.switching && !!mine.data.teams.some((t) => t.kolab === team);
  const { switchTeam } = auth;
  useEffect(() => {
    if (!follow || !current || current === team || seen || asked.current || !fresh || !member) return;
    asked.current = true;
    switchTeam(team).catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
  }, [follow, current, team, seen, fresh, member, switchTeam]);
  const again = () => { setFailed(undefined); switchTeam(team).catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e))); };
  // The person chose this team again (the team menu) while this layout shows the sign-in moved on:
  // the navigator kept this layout, so it moves the sign-in back itself.
  const latest = useRef({ again, moved: false });
  useEffect(() => { latest.current = { again, moved: seen && !!current && current !== team }; });
  useEffect(() => onTeamOpened((t) => { if (t === team && latest.current.moved) latest.current.again(); }), [team]);

  if (!follow || current === team) return { is: 'here' };
  if (failed) return { is: 'failed', why: failed, again };
  if (seen) return fresh && !member ? { is: 'gone' } : { is: 'moved-on', ...(fresh && member ? { back: again } : {}) };
  // Offline: whether the person is in the team can't be read, so no switch is asked for.
  if (mine.isPaused && !fresh) return { is: 'offline', again: () => { if (current) reread(current); } };
  if (mine.error && !fresh) return { is: 'failed', why: (mine.error as Error).message, again: () => { if (current) reread(current); } };
  if (!fresh || member) return { is: 'switching' };
  return { is: 'not-in', canSwitch: !!mine.data?.switching };
}

/** What shows in the place of a team's screens while the sign-in is in another team. */
function Elsewhere({ team, current, showing }: { team: string; current: string; showing: Exclude<Showing, { is: 'here' }> }) {
  const { colors } = useAppTheme();
  const router = useRouter();
  const toCurrent = <Button testID="go-current" quiet label={`Go to ${current}`} onPress={() => router.replace(teamHome(current))} />;
  const title = (words: string) => <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>{words}</Text>;
  const words = (said: string) => <Text style={[styles.words, { color: colors['ink-muted'] }]}>{said}</Text>;
  return (
    <View testID={`team-${showing.is}`} style={[styles.screen, { backgroundColor: colors.surface }]}>
      {showing.is === 'switching' && title(`Switching to ${team}…`)}
      {showing.is === 'not-in' && (
        <>
          {title(`You're not in ${team}`)}
          {words(showing.canSwitch ? `This link is to the team ${team}, and you aren't a member of it. Ask someone in it to invite you.` : `This link is to the team ${team}. This Kolab can't switch your teams yet: sign out, and sign in to ${team}.`)}
          {toCurrent}
        </>
      )}
      {showing.is === 'moved-on' && (
        <>
          {title(`This ${Platform.OS === 'web' ? 'tab' : 'screen'} is in ${team}; you switched to ${current}`)}
          {words(Platform.OS === 'web' ? 'One sign-in serves every tab of konnect, so they all move to the team you switch to.' : 'You switched teams while this was open.')}
          {showing.back && <Button testID="switch-back" label={`Switch back to ${team}`} onPress={showing.back} />}
          {toCurrent}
        </>
      )}
      {showing.is === 'gone' && (
        <>
          {title(`You're no longer in ${team}`)}
          {words(`You left ${team}, or it was archived or removed, so its conversations aren't yours to read now.`)}
          {toCurrent}
        </>
      )}
      {showing.is === 'offline' && (
        <>
          {title(`Can't reach Kolab to open ${team}`)}
          {words('You\'re offline. It opens once you\'re back online, or now with Retry.')}
          <Button testID="switch-retry" label="Retry" onPress={showing.again} />
          {toCurrent}
        </>
      )}
      {showing.is === 'failed' && (
        <>
          {title(`Couldn't switch to ${team}`)}
          <Problem>{showing.why}</Problem>
          <Button testID="switch-again" label="Try again" onPress={showing.again} />
          {toCurrent}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  title: { fontFamily: FAMILIES.display, fontWeight: '700', fontSize: 24, textAlign: 'center' },
  words: { fontFamily: FAMILIES.sans, fontSize: 16, lineHeight: 22, textAlign: 'center', maxWidth: 420 },
});

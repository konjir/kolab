import { Redirect, useGlobalSearchParams, usePathname, type Href } from 'expo-router';
import { useAuth } from '@/auth/AuthProvider';
import { queryOf, teamOf, withTeam } from '@/routes';
import { useMyTeams } from '@/TeamSwitcher';

/**
 * A link to nothing in the app. One from before addresses named a team (`/c/channel/general`, from
 * a bookmark, a notification or an older app) opens the same screen in the team the sign-in is in,
 * its query kept. One whose first part is one of the person's teams is that team's, never an old
 * address, and opens its Home; anything else goes home, where the sign-in gate decides what shows.
 */
export default function NotFound() {
  const team = useAuth().current?.team;
  const mine = useMyTeams();
  const path = usePathname();
  const params = useGlobalSearchParams();
  // Whether its first part is one of the person's teams is known once their teams are read, or
  // can't be (Kolab failing, or offline: the read paused), when it is taken for none of theirs.
  if (team && !mine.data && !mine.error && !mine.isPaused) return null;
  const teams = mine.data?.teams.map((t) => t.kolab) ?? [];
  const known = team ? [team, ...teams] : [];
  const first = teamOf(path, known);
  const theirs = first && known.includes(first) ? first : undefined;
  const there = team ? withTeam(`${path}${queryOf(params, ['not-found'])}`, team, teams) : undefined;
  return <Redirect href={(there ?? (theirs ? `/${encodeURIComponent(theirs)}` : '/')) as Href} />;
}

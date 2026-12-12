import { Redirect, useGlobalSearchParams, usePathname, type Href } from 'expo-router';
import { useAuth } from '@/auth/AuthProvider';
import { queryOf, withTeam } from '@/routes';

/**
 * A link to nothing in the app. One from before addresses named a team (`/c/channel/general`, from
 * a bookmark, a notification or an older app) opens the same screen in the team the sign-in is in,
 * its query kept; anything else goes home, where the sign-in gate decides what shows.
 */
export default function NotFound() {
  const team = useAuth().current?.team;
  const path = usePathname();
  const params = useGlobalSearchParams();
  const there = team ? withTeam(`${path}${queryOf(params, ['not-found'])}`, team) : undefined;
  return <Redirect href={(there ?? '/') as Href} />;
}

import { isAppLinkSignIn } from '@/auth/app-links';

/**
 * Links the system hands the app before expo-router routes them. A dev client opens the app with
 * its own link (`<scheme>://expo-development-client/?url=…`), and Kolab's sign-in answer comes back
 * as `<scheme>:/oauth?…` (development) or as the variant's https link,
 * `https://www.konjir.com/konnect/app{,/preview}/oauth?…` (preview and production), which the auth
 * session takes: none is a screen, so all go home, where the sign-in gate decides what shows.
 *
 * A link from before addresses named a team (`<scheme>://c/channel/general`) goes on as it is: this
 * runs before the sign-in is read, so it can't know the team. The app finds it a team once routed,
 * as a browser's does (app/+not-found.tsx, app/[team]/_layout.tsx).
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (isAppLinkSignIn(path)) return '/';
  return /^\/?(expo-development-client|oauth)(\/|\?|$)/.test(path.replace(/^[a-z0-9.+-]+:\/*/i, '')) ? '/' : path;
}

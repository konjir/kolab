/**
 * The desk layout (docs/plans/konnect-web.md, phase 6): in a browser at least DESK_MIN points wide,
 * Home's list is a sidebar beside whatever is open, and the tab bar gives way to it. Below that
 * width, and on a phone always, the phone's layout.
 */
import { Platform, useWindowDimensions } from 'react-native';
import type { IconName } from './icons';

export const DESK_MIN = 1000;
export const SIDEBAR_WIDTH = 320;

export function useDesk(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= DESK_MIN;
}

/** The tabs other than Home, which the sidebar's foot leads to in the tab bar's place. */
export const TABS_ELSEWHERE: { href: '/dms' | '/activity' | '/you'; title: string; icon: IconName; selected: IconName }[] = [
  { href: '/dms', title: 'DMs', icon: 'dms', selected: 'dmsSelected' },
  { href: '/activity', title: 'Activity', icon: 'activity', selected: 'activitySelected' },
  { href: '/you', title: 'You', icon: 'you', selected: 'youSelected' },
];

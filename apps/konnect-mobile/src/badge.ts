/** How many are unread, where the system shows it: on a phone, the app icon's badge. In a browser, badge.web.ts. */
import * as Notifications from 'expo-notifications';

export const setBadge = (n: number) => Notifications.setBadgeCountAsync(Math.max(0, n)).catch(() => false);

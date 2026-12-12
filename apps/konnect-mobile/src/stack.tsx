/**
 * What every stack of screens shows, the root's (app/_layout.tsx) and a team's (app/[team]/_layout.tsx):
 * no header unless a screen asks for one; and, in one that does, a back chevron of the app's own,
 * which VoiceOver calls "Back". iOS's names itself after the screen it goes back to, which here is
 * a route, "(tabs)". Swiping back from the edge works as ever. A browser opened on such a screen
 * has none before it: there the chevron goes Home.
 */
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import type { Stack } from 'expo-router';
import { BackButton } from './HeaderButtons';
import { FAMILIES, useAppTheme } from './theme';

type Options = NonNullable<ComponentProps<typeof Stack>['screenOptions']>;

export function useStackOptions(): Options {
  const { colors } = useAppTheme();
  return {
    headerShown: false, contentStyle: { backgroundColor: colors.surface }, headerBackVisible: false, headerShadowVisible: false,
    headerLeft: ({ canGoBack }) => (canGoBack || Platform.OS === 'web' ? <BackButton /> : undefined),
    headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.ink, headerTitleStyle: { fontFamily: FAMILIES.sans, fontWeight: '600' },
  };
}

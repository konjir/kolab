import { Tabs } from 'expo-router';
import { useDesk } from '@/desk';
import { Icon, type IconName } from '@/icons';
import { FAMILIES, useAppTheme } from '@/theme';

const TABS: { name: string; title: string; icon: IconName; selected: IconName }[] = [
  { name: 'index', title: 'Home', icon: 'home', selected: 'homeSelected' },
  { name: 'dms', title: 'DMs', icon: 'dms', selected: 'dmsSelected' },
  { name: 'activity', title: 'Activity', icon: 'activity', selected: 'activitySelected' },
  { name: 'you', title: 'You', icon: 'you', selected: 'youSelected' },
];

/**
 * The four tabs in a browser: a bar of the app's own along the bottom, as a phone's is. The
 * phone's are the system's own (_layout.tsx), which a browser has none of. At a desk's width the
 * sidebar leads to them instead (src/Home.tsx), and the bar is gone.
 */
export default function TabsLayout() {
  const { colors } = useAppTheme();
  const desk = useDesk();
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: colors['ink-muted'],
      tabBarStyle: desk ? { display: 'none' } : { backgroundColor: colors['surface-raised'], borderTopColor: colors.line },
      tabBarLabelStyle: { fontFamily: FAMILIES.sans, fontWeight: '600' },
      sceneStyle: { backgroundColor: colors.surface },
    }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{
          title: t.title,
          tabBarButtonTestID: `tab-${t.name === 'index' ? 'home' : t.name}`,
          tabBarIcon: ({ color, focused, size }) => <Icon name={focused ? t.selected : t.icon} size={size} tintColor={color} />,
        }} />
      ))}
    </Tabs>
  );
}

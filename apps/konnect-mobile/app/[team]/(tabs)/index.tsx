import { StyleSheet, Text, View } from 'react-native';
import { useDesk } from '@/desk';
import { Home } from '@/Home';
import { Wordmark } from '@/Wordmark';
import { FAMILIES, useAppTheme } from '@/theme';

/**
 * The Home tab. At a desk's width in a browser Home's list is the sidebar (the root layout), so
 * with nothing open the pane beside it says so, and never lists everything twice.
 */
export default function HomeTab() {
  const desk = useDesk();
  const { colors } = useAppTheme();
  if (!desk) return <Home />;
  return (
    <View testID="nothing-open" style={[styles.empty, { backgroundColor: colors.surface }]}>
      <Wordmark />
      <Text style={[styles.words, { color: colors['ink-muted'] }]}>Choose a conversation on the left.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 },
  words: { fontFamily: FAMILIES.sans, fontSize: 16 },
});

import { useQueryClient } from '@tanstack/react-query';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '@/auth/AuthProvider';
import { SEARCH_STALE_MS, useMembers, useSearch, searches } from '@/kolab/hooks';
import { senderName } from '@/kolab/names';
import { conversationTitle, excerptParts, groupPages, resultHref, SEARCH_AS_YOU_TYPE_MS, searchable, type SearchResult } from '@/kolab/search';
import { Icon } from '@/icons';
import { shortWhen } from '@/routes';
import { buttonCorners, FAMILIES, RADII, useAppTheme } from '@/theme';
import { Problem } from '@/ui';

/** A param as one value: an address may repeat it (`?q=a&q=b`), and the first is taken. */
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

type Row = { type: 'group'; key: string; title: string } | { type: 'result'; key: string; result: SearchResult };

/**
 * Search (`/<team>/search?q=…`, docs/plans/konnect-links-search-layers.md, part 2): the messages
 * the person can read whose words match, newest first, grouped by where they were said, each with
 * its matched words in bold, its sender and its time. A tap opens the conversation at it, marked.
 *
 * The query is the address's `q`, so a search can be reloaded and shared; `in` (`#channel` or
 * `@member`) narrows it, shown as a chip that takes it away. Typing searches once a word of two
 * letters is there and the keys have rested SEARCH_AS_YOU_TYPE_MS, and no more often than the
 * app's budget (`searches`) allows, well under the server's 30 a minute; Enter searches at once.
 */
export default function Search() {
  const params = useLocalSearchParams<{ q?: string | string[]; in?: string | string[] }>();
  const given = one(params.q) ?? '';
  const where = one(params.in) || undefined;
  const q = given.trim();
  const team = useAuth().current?.team ?? '';
  const router = useRouter();
  const { colors } = useAppTheme();
  const members = useMembers(team).data?.members;
  const search = useSearch(team, q, where);
  const [text, setText] = useState(given);
  const qc = useQueryClient();
  const key = useMemo(() => [team, 'search', q, where], [team, q, where]);
  // Results kept from longer ago than SEARCH_STALE_MS are searched again from their first page
  // alone, never every page that was read (useSearch refetches nothing by itself).
  useEffect(() => {
    const kept = qc.getQueryState(key);
    if (kept?.dataUpdatedAt && Date.now() - kept.dataUpdatedAt > SEARCH_STALE_MS) void qc.resetQueries({ queryKey: key, exact: true });
  }, [qc, key]);

  // The query last put in the address: the field follows the address when it changes elsewhere
  // (Back, a link), and typing puts what is typed there.
  const put = useRef(q);
  useEffect(() => {
    if (q === put.current) return;
    put.current = q;
    setText(q);
  }, [q]);
  // router.setParams sets the params of the screen in front: only this one's, while it is.
  const focused = useRef(true);
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchFor = (next: string) => {
    if (!focused.current) return;
    put.current = next.trim();
    router.setParams({ q: next.trim() });
  };
  // Leaving the screen (a result opened over it) drops what waited to be searched; coming back,
  // the field holds the query its results are for.
  useFocusEffect(useCallback(() => {
    focused.current = true;
    setText((t) => (t.trim() === put.current ? t : put.current));
    return () => { focused.current = false; clearTimeout(timer.current); setWaiting(false); };
  }, []));
  useEffect(() => {
    const next = text.trim();
    clearTimeout(timer.current);
    if (next === put.current || (next && !searchable(next))) { setWaiting(false); return; }
    // Past the app's budget a minute, typing waits for room, and says so.
    const wait = searches.waitFor();
    setWaiting(wait > SEARCH_AS_YOU_TYPE_MS);
    timer.current = setTimeout(() => { setWaiting(false); searchFor(next); }, Math.max(SEARCH_AS_YOU_TYPE_MS, wait));
    return () => clearTimeout(timer.current);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const enter = () => {
    const next = text.trim();
    if (!next) return;
    clearTimeout(timer.current);
    setWaiting(false);
    // The same query again: searched afresh, from its first page.
    if (next === q) void qc.resetQueries({ queryKey: key, exact: true });
    else searchFor(next);
  };

  const pagesOf = useMemo(() => search.data?.pages.map((p) => p.results) ?? [], [search.data]);
  const results = useMemo(() => pagesOf.flat(), [pagesOf]);
  // Grouped page by page, so a page read as the list is scrolled never moves a row above it.
  const rows = useMemo<Row[]>(() => groupPages(pagesOf).flatMap((g, i) => [
    { type: 'group' as const, key: `g-${i}-${g.key}`, title: conversationTitle(g.conversation, members) },
    ...g.results.map((r) => ({ type: 'result' as const, key: `r-${r.id}`, result: r })),
  ]), [pagesOf, members]);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = search;
  const more = () => { if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage(); };

  const typing = text.trim() !== q;
  const status = waiting ? 'Waiting a moment before searching again…' : !q
    ? (typing && text.trim() ? 'Keep typing, or press Enter to search.' : 'Find words in every channel, your direct messages and your agents\': "a phrase" in order, or -word to leave one out.')
    : search.isError ? undefined
      : search.isPending ? 'Searching…'
        : results.length === 0 ? `Nothing found for “${q}”${where ? ` in ${where}` : ''}.` : undefined;

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'group') return <Text testID={`group-${item.title}`} accessibilityRole="header" style={[styles.group, { color: colors['ink-muted'] }]}>{item.title}</Text>;
    const r = item.result;
    return (
      <Pressable testID={`result-${r.id}`} accessibilityRole="button" onPress={() => router.push(resultHref(team, r))}
        style={({ pressed }) => [styles.result, { borderColor: colors.line, backgroundColor: pressed ? colors['accent-soft'] : colors['surface-raised'] }]}>
        <View style={styles.meta}>
          <Text numberOfLines={1} style={[styles.from, { color: colors.ink }]}>{senderName(r, members)}</Text>
          <Text style={[styles.time, { color: colors['ink-muted'] }]}>{shortWhen(r.sent_at)}</Text>
        </View>
        <Text testID={`excerpt-${r.id}`} style={[styles.excerpt, { color: colors.ink }]}>
          {excerptParts(r.excerpt, r.marks).map((p, i) => (p.mark ? <Text key={i} style={styles.mark}>{p.text}</Text> : p.text))}
        </Text>
      </Pressable>
    );
  };

  return (
    <View testID="search" style={[styles.screen, { backgroundColor: colors.surface }]}>
      <Stack.Screen options={{ headerShown: true, title: 'Search' }} />
      <View style={styles.top}>
        <View style={[styles.field, { backgroundColor: colors['surface-raised'], borderColor: colors.line }]}>
          <Icon name="search" size={16} tintColor={colors['ink-muted']} />
          <TextInput testID="search-field" value={text} onChangeText={setText} onSubmitEditing={enter} placeholder="Search messages" placeholderTextColor={colors['ink-muted']}
            autoFocus={!q} autoCapitalize="none" autoCorrect={false} returnKeyType="search" enterKeyHint="search" clearButtonMode="while-editing" accessibilityLabel="Search messages"
            style={[styles.input, { color: colors.ink }]} />
        </View>
        {!!where && (
          <Pressable testID="search-in" accessibilityRole="button" accessibilityLabel={`Only in ${where}: search everywhere`} onPress={() => router.setParams({ in: undefined })}
            style={[styles.chip, { backgroundColor: colors.accent, borderColor: colors.accent }]}>
            <Text style={[styles.chipText, { color: colors['on-accent'] }]}>In {where}  ✕</Text>
          </Pressable>
        )}
      </View>
      {search.isError && !isFetchNextPageError && <View style={styles.pad}><Problem>{(search.error as Error).message}</Problem></View>}
      {status && <Text testID={results.length === 0 && q && !search.isPending ? 'search-empty' : 'search-status'} style={[styles.status, { color: colors['ink-muted'] }]}>{status}</Text>}
      <FlatList
        testID="search-results"
        data={rows}
        keyExtractor={(r) => r.key}
        renderItem={renderRow}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        onEndReached={more}
        onEndReachedThreshold={0.5}
        ListFooterComponent={isFetchNextPageError ? (
          <View testID="more-failed" style={styles.failed}>
            <Text style={[styles.status, { color: colors.ink }]}>Couldn&apos;t load more results: {(search.error as Error | null)?.message}</Text>
            <Pressable testID="more-retry" accessibilityRole="button" hitSlop={8} onPress={() => void fetchNextPage()}><Text style={[styles.status, { color: colors.accent, fontWeight: '700' }]}>Retry</Text></Pressable>
          </View>
        ) : isFetchingNextPage ? <Text style={[styles.status, { color: colors['ink-muted'] }]}>Searching for more…</Text> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  top: { paddingHorizontal: 16, paddingTop: 12, gap: 8, alignItems: 'flex-start' },
  field: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, borderRadius: RADII.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  input: { flex: 1, height: 40, fontFamily: FAMILIES.sans, fontSize: 15 },
  chip: { borderWidth: 1, height: 30, ...buttonCorners(30), paddingHorizontal: 12, justifyContent: 'center' },
  chipText: { fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 13 },
  pad: { paddingHorizontal: 16, paddingTop: 12 },
  status: { fontFamily: FAMILIES.sans, fontSize: 14, paddingHorizontal: 16, paddingVertical: 12 },
  list: { padding: 16, gap: 6 },
  group: { fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 13, letterSpacing: 0.4, paddingTop: 12, paddingBottom: 2 },
  result: { borderRadius: RADII.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10, gap: 4 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  from: { flexShrink: 1, fontFamily: FAMILIES.sans, fontWeight: '700', fontSize: 15 },
  time: { fontFamily: FAMILIES.sans, fontSize: 12 },
  excerpt: { fontFamily: FAMILIES.sans, fontSize: 15, lineHeight: 21 },
  mark: { fontWeight: '700' },
  failed: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});

import { FlashList, type FlashListRef, type ViewToken } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { choose } from '@/dialogs';
import { DELETED_ACCOUNT } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { Avatar } from '@/Avatar';
import { Composer, useBottomInset } from '@/Composer';
import { Icon } from '@/icons';
import { useInvertedWheel } from '@/inverted-wheel';
import { markReadUpTo } from '@/kolab/api';
import { markReader, type MarkReader } from '@/kolab/mark-read';
import { isAgent, useAgentConversation, useAnswers, useApi, useChannels, useConversation, useMembers, type ConversationKind } from '@/kolab/hooks';
import { agentsIn, at, disclosureOf, marksRead, onlyAgent, ownAgents, readingAs, readOnlyBanner } from '@/kolab/your-agents';
import { Button } from '@/ui';
import { displayName, handleOf, isGone, mentionsIn, senderName } from '@/kolab/names';
import { keepsPlace, nonce, quoteOf, rowsOf, type Msg, type Row } from '@/kolab/thread';
import { readThrough } from '@/kolab/unread';
import { Markdown } from '@/markdown';
import { conversationHref, memberHref, teamHref } from '@/routes';
import { FAMILIES, useAppTheme } from '@/theme';

// In a browser FlashList's keeping of the visible rows in place holds the list where it was when a
// message arrives at the newest end, so what was just sent landed below the screen. Without it the
// list stays at the newest, as a phone's does.
const KEEP_PLACE = Platform.OS === 'web' ? { disabled: true } : undefined;

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

/**
 * How many pages before the newest a conversation reads back for the message its address names,
 * from a Kolab whose lists can't open at a message (`around`).
 */
const PAGES_BACK_FOR_MESSAGE = 10;

/**
 * A conversation: a channel (`/<team>/c/channel/<name>`) or a DM (`/<team>/c/dm/<member>`); with
 * `?message=<id>`, opened at that message, marked: a page around it, read both ways from there as
 * the person scrolls (a search's result, a notification's, a link's). Newest at the bottom
 * (an inverted FlashList), grouped by sender and minute, with day separators and a New line above
 * the first unread message. Agents' messages are markdown. Long-press to reply, forward or copy. What
 * scrolls into view is marked read. Sending shows at once and is reconciled with Kolab's answer;
 * one that fails stays, with Retry.
 */
export default function Conversation() {
  // `as`: one of your agents, whose DM with `name` this is, read as its owner (read-only). `only`:
  // a channel opened on one of your agents' messages (its "Only @you/bot" filter).
  // `message`: the message to open at, and mark (a notification's, or a link's).
  const { kind, name, as, only, chosen, message } = useLocalSearchParams<{ kind: ConversationKind; name: string; as?: string; only?: string; chosen?: string; message?: string }>();
  const auth = useAuth();
  const team = auth.current?.team ?? "";
  const me = auth.current?.actor ?? "";
  const { readOnly, redirect } = readingAs({ kind, name, as, me });
  const { colors } = useAppTheme();
  const router = useRouter();
  const qc = useQueryClient();
  const api = useApi();
  // The person can leave the message for the newest (sending, or "Jump to the newest"): then the
  // conversation is read from its newest, as one opened with no message.
  const [newest, setNewest] = useState<string>();
  const target = message && newest !== message ? message : undefined;
  const own = useConversation(team, kind, name, !readOnly, target);
  const agentDm = useAgentConversation(team, readOnly ? as : undefined, name, target);
  const convo = readOnly ? agentDm : own;
  const members = useMembers(team).data?.members;
  // The filter comes in the route (`only`), chosen on the channel's details, which say when
  // (`chosen`); "Show all" sets aside that choice, until another is made.
  const choice = `${only ?? ''}@${chosen ?? ''}`;
  const [setAside, setSetAside] = useState<string>();
  const onlyOf = only && setAside !== choice ? only : undefined;
  const channels = useChannels(team).data?.channels;
  const answers = useAnswers(team).data;
  const [pending, setPending] = useState<Msg[]>([]);
  const [replyTo, setReplyTo] = useState<Msg>();
  const bottom = useBottomInset();

  const loaded = useMemo(() => convo.data?.pages.flatMap((p) => p.messages) ?? [], [convo.data]);
  const unread = useMemo(() => (readOnly ? [] : kind === 'channel'
    ? answers?.channels?.find((c) => c.channel === name)?.items?.map((i) => i.id)
    : answers?.messages?.items?.filter((m) => m.from === name).map((m) => m.id)) ?? [], [answers, kind, name, readOnly]);
  // Your agents that have spoken here: a channel can show only what one of them sent or was sent.
  const mine = useMemo(() => (kind === 'channel' ? agentsIn(loaded, ownAgents(members, me)) : []), [kind, loaded, members, me]);
  const chosenFilter = mine.find((a) => a.actor === onlyOf) ?? (onlyOf ? members?.find((m) => m.actor === onlyOf && m.owner === me) : undefined);
  const everything = useMemo(() => [...pending.filter((p) => !loaded.some((l) => l.id === p.id)), ...loaded], [pending, loaded]);
  const filtered = useMemo(() => (chosenFilter ? onlyAgent(everything, chosenFilter) : everything), [everything, chosenFilter]);
  // A message the address names that the filter hides (`only` and `message` both): the filter is
  // off while the conversation is open at it, so it is shown and scrolled to.
  const hides = !!target && !!chosenFilter && everything.some((m) => m.id === target) && !filtered.some((m) => m.id === target);
  const filterBy = hides ? undefined : chosenFilter;
  const all = hides ? everything : filtered;
  // The list is made anew when the filter changes (below), and the wheel's listener with it.
  const listKey = filterBy?.actor ?? 'everything';
  const list = useRef<FlashListRef<Row>>(null);
  useInvertedWheel(list, listKey);
  const rows = useMemo(() => rowsOf(all, unread.find((id) => all.some((m) => m.id === id)), day), [all, unread]);
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all]);

  // The message the address names: the list verbs' `around` opens the conversation at it in one
  // read, then it is scrolled to, once. From a Kolab without `around` (opened `lacking`), read back
  // a page at a time until it is loaded, up to PAGES_BACK_FOR_MESSAGE pages; one Kolab says isn't
  // there (`missing`) is said so at once.
  const has = !!target && loaded.some((m) => m.id === target);
  const pages = convo.data?.pages.length ?? 0;
  const opened = convo.data?.pages.find((p) => p.opened)?.opened;
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError, hasPreviousPage, isFetchingPreviousPage, fetchPreviousPage, isFetchPreviousPageError } = convo;
  const lookingBack = !!target && opened === 'lacking' && !has && !!convo.data && !!hasNextPage && pages <= PAGES_BACK_FOR_MESSAGE;
  // A page that couldn't be read (offline, Kolab failing) stops the reading back, until Retry; so
  // does one the person scrolled to, either way.
  const stuck = isFetchNextPageError;
  useEffect(() => {
    if (lookingBack && !stuck && !isFetchingNextPage) void fetchNextPage();
  }, [lookingBack, stuck, isFetchingNextPage, fetchNextPage, pages]);
  const notFound = !!target && !has && !!convo.data && !lookingBack && !isFetchingNextPage;
  const atRow = rows.findIndex((r) => r.type === 'message' && r.msg.id === target);
  const scrolled = useRef<string | undefined>(undefined);
  // Newer pages are read only once the list is at the message: a list opened at its newest end
  // would otherwise read every newer page before it got there.
  const [settled, setSettled] = useState<string>();
  // Where the message is now: rows read meanwhile (a live update, the New line) move it.
  const atRowNow = useRef(atRow);
  useEffect(() => { atRowNow.current = atRow; });
  const scrolls = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => scrolls.current.forEach(clearTimeout), []);
  useEffect(() => {
    if (!target || atRow < 0 || scrolled.current === target) return;
    scrolled.current = target;
    // After the rows it was read with are laid out, and again once a screen pushed in has its
    // height (in a browser the list is measured as the screen slides in, and the first scroll puts
    // the message at the list's very edge). A list that can't scroll there leaves the message
    // marked where it is, for the person to scroll to.
    const to = () => {
      const i = atRowNow.current;
      if (i < 0) return;
      try {
        // Centred by its own layout: FlashList's scrollToIndex, in steps that wait on its layout,
        // doesn't reach it in a browser.
        const at = list.current?.getLayout(i);
        const height = list.current?.getWindowSize().height;
        if (at && height) list.current?.scrollToOffset({ offset: Math.max(0, at.y - (height - at.height) / 2), animated: false });
        else void list.current?.scrollToIndex({ index: i, animated: false, viewPosition: 0.5 });
      } catch { /* left where it is */ }
    };
    scrolls.current.forEach(clearTimeout);
    scrolls.current = [setTimeout(to, 50), setTimeout(() => { to(); setSettled(target); }, 400)];
  }, [target, atRow]);
  // Whether newer pages remained at the render before: the one that brings the last of them keeps
  // its place too.
  const hadNewer = useRef(false);
  useEffect(() => { hadNewer.current = !!hasPreviousPage; });
  const atMessage = !target || settled === target;
  const newer = () => {
    if (hasPreviousPage && !isFetchingPreviousPage && !isFetchPreviousPageError && atMessage) void fetchPreviousPage();
  };
  // FlashList says the newest end is near once, as the list comes to it: a list already there when
  // it reached the message (one near the newest), or still there after a newer page, reads the
  // next newer page here.
  const nearNewest = () => {
    const offset = list.current?.getAbsoluteLastScrollOffset?.();
    const height = list.current?.getWindowSize?.().height;
    return offset !== undefined && height !== undefined && offset < height;
  };
  useEffect(() => {
    if (atMessage && hasPreviousPage && nearNewest()) newer();
  }, [atMessage, hasPreviousPage, isFetchingPreviousPage, pages]); // eslint-disable-line react-hooks/exhaustive-deps

  // To the conversation's newest, leaving the message: read from the newest, and scrolled there
  // once it is (the list may be anywhere among older messages).
  const toNewest = useRef(false);
  const jumpToNewest = () => {
    if (!message) return;
    toNewest.current = true;
    setNewest(message);
  };
  useEffect(() => {
    if (!toNewest.current || target || !convo.data) return;
    toNewest.current = false;
    const t = setTimeout(() => { try { list.current?.scrollToOffset({ offset: 0, animated: false }); } catch { /* where it is */ } }, 50);
    scrolls.current.push(t);
  }, [target, convo.data]);

  const send = async (text: string, retryOf?: Msg) => {
    // Its id is its nonce: a Retry sends the same one, so Kolab keeps the message once.
    const local: Msg = retryOf ?? { id: nonce(), from: me, message: text, sent_at: new Date().toISOString(), reply_to: replyTo?.id, pending: 'sending' };
    setPending((p) => [{ ...local, pending: 'sending' }, ...p.filter((x) => x.id !== local.id)]);
    setReplyTo(undefined);
    // Sent from a conversation opened at a message: to the newest, where it shows.
    if (target) jumpToNewest();
    try {
      const k = await api(team);
      if (kind === 'channel') await k.sendChannelMessage(name, local.message, mentionsIn(local.message, members ?? []), local.reply_to ?? undefined, local.id);
      else await k.sendMessage(name, local.message, local.reply_to ?? undefined, local.id);
      await qc.invalidateQueries({ queryKey: [team, kind, name] });
      setPending((p) => p.filter((x) => x.id !== local.id));
    } catch {
      setPending((p) => p.map((x) => (x.id === local.id ? { ...x, pending: 'failed' } : x)));
    }
  };

  // What is on screen, marked read (S2) up to the newest unread message seen: with this render's
  // unread and team, which the marker always calls the latest of.
  const markOnce = async (visible: string[]) => {
    const through = readThrough(unread, visible);
    if (!through) return;
    await markReadUpTo(await auth.client(team), kind, name, unread[through - 1]!);
    await qc.invalidateQueries({ queryKey: [team, 'answers'] });
    await qc.invalidateQueries({ queryKey: [team, 'channels'] });
    // Home and DMs count a DM's unread from the conversations list.
    if (kind === 'dm') await qc.invalidateQueries({ queryKey: [team, 'conversations'] });
  };
  const latestMark = useRef(markOnce);
  useEffect(() => { latestMark.current = markOnce; });
  // Retried a few times when Kolab can't be told, and never after the screen closes.
  const marker = useRef<MarkReader<string[]> | undefined>(undefined);
  useEffect(() => {
    const m = markReader<string[]>((visible) => latestMark.current(visible));
    marker.current = m;
    return () => { m.dispose(); if (marker.current === m) marker.current = undefined; };
  }, []);
  // Reading one of your agents' DMs marks nothing read, for it or for you; nor does a channel
  // filtered to one agent, where what is on screen isn't all that is there.
  const markRead = (visible: string[]) => { if (marksRead(readOnly, !!filterBy)) marker.current?.run(visible); };

  // A message's long-press: reply, forward (to anyone but its sender) or copy. In one of your
  // agents' DMs, read as its owner, there is nothing to reply with: forward or copy.
  const actions = (m: Msg) => {
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const reply = () => setReplyTo(m);
    const copy = () => void Clipboard.setStringAsync(m.message);
    const where = kind === 'channel' ? `in #${name}` : readOnly ? `in ${at(as!, members)}'s conversation with ${at(name, members)}` : 'in a direct message';
    const forward = () => router.push(teamHref(team, 'forward', { from: m.from, text: m.message, where, back: readOnly ? '' : `${kind}/${name}` }));
    choose([...(readOnly || m.pending ? [] : [{ label: 'Reply', run: reply }]), ...(m.pending ? [] : [{ label: 'Forward…', run: forward }]), { label: 'Copy', run: copy }], { androidTitle: 'Message' });
  };

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'day') return <Text style={[styles.day, { color: colors['ink-muted'] }]}>{item.label}</Text>;
    if (item.type === 'new') return <View style={styles.newLine}><View style={[styles.rule, { backgroundColor: colors.boundary }]} /><Text style={[styles.newText, { color: colors.boundary }]}>New</Text></View>;
    const m = item.msg;
    const parent = m.reply_to ? byId.get(m.reply_to) : undefined;
    const agent = isAgent(members, m.from);
    const sender = members?.find((x) => x.actor === m.from);
    const owner = sender?.owner ? members?.find((x) => x.actor === sender.owner) : undefined;
    // A deleted account has no profile to open.
    const profile = () => { if (!isGone(m.from, m.from_deleted)) router.push(memberHref(team, m.from, sender?.kind)); };
    return (
      <Pressable testID={`msg-${m.id}`} onLongPress={() => actions(m)} aria-current={m.id === target ? 'true' : undefined}
        style={[styles.msg, item.head && styles.head, m.id === target && { backgroundColor: colors['accent-soft'] }]}>
        <View style={styles.gutter}>
          {item.head && (sender
            ? <Pressable accessibilityRole="button" accessibilityLabel={senderName(m, members)} onPress={profile}><Avatar member={sender} owner={owner} size={36} /></Pressable>
            : <View style={[styles.blank, { backgroundColor: colors['accent-soft'] }]} />)}
        </View>
        <View style={styles.content}>
          {item.head && (
            <View style={styles.meta}>
              <Text onPress={profile} style={[styles.from, { color: colors.ink }]}>{senderName(m, members)}</Text>
              {agent && <Text style={[styles.tag, { color: colors['ink-muted'], borderColor: colors.line }]}>agent</Text>}
              <Text style={[styles.time, { color: colors['ink-muted'] }]}>{time(m.sent_at)}</Text>
            </View>
          )}
          {m.reply_to && <Text numberOfLines={1} style={[styles.quote, { color: colors['ink-muted'], borderLeftColor: colors.line }]}>{parent ? `${senderName(parent, members)}: ${quoteOf(parent.message)}` : 'Replying to an earlier message'}</Text>}
          {agent ? <Markdown source={m.message} colors={colors} /> : <Text style={[styles.body, { color: colors.ink }]}>{m.message}</Text>}
          {m.capped && <Text style={[styles.note, { color: colors.stale }]}>Past the agent reply cap: it woke no agent.</Text>}
          {m.pending === 'sending' && <Text style={[styles.note, { color: colors['ink-muted'] }]}>Sending…</Text>}
          {m.pending === 'failed' && (
            <Pressable accessibilityRole="button" onPress={() => void send(m.message, m)} style={styles.retry}>
              <Icon name="failed" size={14} tintColor={colors.boundary} />
              <Text style={[styles.note, { color: colors.boundary }]}>Not sent. Retry</Text>
            </Pressable>
          )}
        </View>
        {/* A mouse has no long-press worth the name: in a browser the same menu has a button. */}
        {Platform.OS === 'web' && (
          <Pressable testID={`msg-menu-${m.id}`} accessibilityRole="button" accessibilityLabel="Message actions" hitSlop={6} onPress={() => actions(m)} style={styles.more}>
            <Text style={[styles.moreText, { color: colors['ink-muted'] }]}>⋯</Text>
          </Pressable>
        )}
      </Pressable>
    );
  };

  // Your agent's DM with you is your own DM with it, never read as its owner.
  if (redirect) return <Redirect href={{ pathname: '/[team]/c/[kind]/[name]', params: { team, kind: 'dm', name: redirect } }} />;
  const people = (members ?? []).filter((m) => m.actor !== me).map(handleOf);
  // A DM with someone who deleted their account: its id says so (a deleted account's), or Kolab's
  // messages do (from_deleted, to_deleted). It has no profile to open, and no one to write to.
  const partnerGone = kind === 'dm' && (isGone(name) || all.some((x) => (x.from === name && x.from_deleted) || (x.to === name && x.to_deleted)));
  const otherGone = readOnly && isGone(name);
  const title = kind === 'channel' ? `#${name}` : partnerGone ? DELETED_ACCOUNT : displayName(name, members);
  const agentHandle = readOnly ? at(as!, members) : '';
  const otherHandle = at(name, members);
  // Who else can read a DM with an agent, from Kolab's fields: said under the header, always.
  const disclosure = kind === 'dm' && !readOnly
    ? disclosureOf(members?.find((m) => m.actor === name), me, (convo.data?.pages[0] as { readableBy?: string[] } | undefined)?.readableBy)
    : undefined;
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ headerShown: true, title: readOnly ? `${agentHandle} · ${otherHandle}` : title, headerTitle: () => (partnerGone
        ? <Text testID="conversation-title" numberOfLines={1} style={[styles.title, { color: colors.ink }]}>{title}</Text>
        // The title opens what it names: a channel's details, or the person or agent of a DM.
        : <Pressable testID="conversation-title" accessibilityRole="button" accessibilityLabel={`${readOnly ? `${agentHandle} · ${otherHandle}` : title}, details`} hitSlop={8}
          onPress={() => router.push(kind === 'channel' ? { pathname: '/[team]/details/[name]', params: { team, name, only: filterBy?.actor ?? '' } } : memberHref(team, readOnly ? as! : name, members?.find((x) => x.actor === (readOnly ? as : name))?.kind))}
          style={styles.titleButton}>
          <Text numberOfLines={1} style={[styles.title, { color: colors.ink }]}>{readOnly ? `${agentHandle} · ${otherHandle}` : title}</Text>
          <Icon name="chevron" size={11} tintColor={colors['ink-muted']} />
        </Pressable>
      ) }} />
      {readOnly && <Text testID="read-only-banner" accessibilityRole="header" style={[styles.banner, { color: colors.ink, backgroundColor: colors['accent-soft'], borderColor: colors.line }]}>{readOnlyBanner(agentHandle, otherHandle)}</Text>}
      {disclosure && <Text testID="disclosure" style={[styles.disclosure, { color: colors['ink-muted'], borderColor: colors.line }]}>{disclosure}</Text>}
      {isFetchPreviousPageError && !isFetchingPreviousPage && (
        <View testID="newer-failed" style={[styles.filter, { backgroundColor: colors['accent-soft'], borderColor: colors.line }]}>
          <Text style={[styles.filterText, { color: colors.ink }]}>Couldn&apos;t load newer messages</Text>
          <Pressable testID="newer-retry" accessibilityRole="button" hitSlop={8} onPress={() => void fetchPreviousPage()}><Text style={[styles.filterText, { color: colors.accent, fontWeight: '700' }]}>Retry</Text></Pressable>
        </View>
      )}
      {stuck && !isFetchingNextPage && (
        <View testID="earlier-failed" style={[styles.filter, { backgroundColor: colors['accent-soft'], borderColor: colors.line }]}>
          <Text style={[styles.filterText, { color: colors.ink }]}>Couldn&apos;t load earlier messages</Text>
          <Pressable testID="earlier-retry" accessibilityRole="button" hitSlop={8} onPress={() => void fetchNextPage()}><Text style={[styles.filterText, { color: colors.accent, fontWeight: '700' }]}>Retry</Text></Pressable>
        </View>
      )}
      {notFound && <Text testID="message-not-found" style={[styles.disclosure, { color: colors['ink-muted'], borderColor: colors.line }]}>{opened === 'missing'
        ? 'The message this link is to isn\'t in this conversation.'
        : 'The message this link is to isn\'t among the latest here: scroll up for it.'}</Text>}
      {filterBy && (
        <View testID="filter-banner" style={[styles.filter, { backgroundColor: colors['accent-soft'], borderColor: colors.line }]}>
          <Text style={[styles.filterText, { color: colors.ink }]}>Only @{handleOf(filterBy)}&apos;s messages</Text>
          <Pressable testID="show-all" accessibilityRole="button" hitSlop={8} onPress={() => setSetAside(choice)}><Text style={[styles.filterText, { color: colors.accent, fontWeight: '700' }]}>Show all</Text></Pressable>
        </View>
      )}
      {/* A new key when the filter changes: FlashList, inverted, kept the filtered rows on screen
          after "Show all" when given the whole list again in place. */}
      <FlashList
        key={listKey}
        ref={list}
        testID="messages"
        data={rows}
        inverted
        // Newer pages come in at the newest end: kept in place there, in a browser too (keepsPlace).
        // hadNewer is read here on purpose: it lags hasPreviousPage by one render, the one that
        // brings the last newer page, and the next render (what is new arriving) reads it false.
        // eslint-disable-next-line react-hooks/refs
        maintainVisibleContentPosition={keepsPlace({ atMessage: !!target && settled === target, hasNewer: !!hasPreviousPage, hadNewer: hadNewer.current }) ? undefined : KEEP_PLACE}
        keyExtractor={(r) => r.key}
        getItemType={(r) => r.type}
        renderItem={renderRow}
        onEndReached={() => { if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage(); }}
        onStartReached={newer}
        onViewableItemsChanged={({ viewableItems }: { viewableItems: ViewToken<Row>[] }) => {
          const ids = viewableItems.flatMap((v) => (v.item?.type === 'message' ? [v.item.msg.id] : []));
          markRead(ids);
        }}
        ListEmptyComponent={<Text style={[styles.empty, { color: colors['ink-muted'] }]}>{convo.isLoading ? 'Reading…' : convo.isError ? `Couldn't read ${title}: ${(convo.error as Error).message}` : filterBy ? `Nothing from or to @${handleOf(filterBy)} here yet.` : readOnly ? 'No messages.' : 'No messages yet. Say something.'}</Text>}
      />
      {hasPreviousPage && (
        <Pressable testID="jump-newest" accessibilityRole="button" onPress={jumpToNewest}
          style={[styles.filter, styles.newest, { backgroundColor: colors['accent-soft'], borderColor: colors.line }]}>
          <Text style={[styles.filterText, { color: colors.ink }]}>You&apos;re reading older messages.</Text>
          <Text style={[styles.filterText, { color: colors.accent, fontWeight: '700' }]}>Jump to the newest</Text>
        </Pressable>
      )}
      {readOnly ? (
        // Not yours to write in: write to the other side yourself. A long-press forwards a message, to your agent or anyone.
        <View testID="read-only-actions" style={[styles.actions, { borderColor: colors.line, backgroundColor: colors['surface-raised'], paddingBottom: 12 + bottom }]}>
          {!otherGone && <Button quiet testID="message-other" label={`Message ${otherHandle} yourself`} onPress={() => router.push(conversationHref(team, 'dm', name))} />}
          <Text style={[styles.note, { color: colors['ink-muted'], textAlign: 'center' }]}>{Platform.OS === 'web' ? 'Use ⋯ beside a message to forward it.' : 'Long-press a message to forward it.'}</Text>
        </View>
      ) : partnerGone ? (
        // Nobody reads what is sent to a deleted account: no composer, only why.
        <View testID="deleted-note" style={[styles.actions, { borderColor: colors.line, backgroundColor: colors['surface-raised'], paddingBottom: 12 + bottom }]}>
          <Text style={[styles.note, { color: colors['ink-muted'], textAlign: 'center' }]}>This account was deleted, so there&apos;s no one to message. What was said here stays.</Text>
        </View>
      ) : (
        <Composer people={people} channels={(channels ?? []).map((c) => c.channel)} replyTo={replyTo && { ...replyTo, from: senderName(replyTo, members) }}
          onCancelReply={() => setReplyTo(undefined)} onSend={(t) => void send(t)} placeholder={`Message ${title}`} />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  msg: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingVertical: 2 },
  head: { paddingTop: 12 },
  gutter: { width: 36 },
  blank: { width: 36, height: 36, borderRadius: 18 },
  content: { flex: 1 },
  more: { alignSelf: 'flex-start', paddingHorizontal: 6 },
  moreText: { fontFamily: FAMILIES.sans, fontWeight: '700', fontSize: 18, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  tag: { fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 10, textTransform: 'uppercase', borderWidth: StyleSheet.hairlineWidth, borderRadius: 4, paddingHorizontal: 4, overflow: 'hidden' },
  titleButton: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 260 },
  title: { fontFamily: FAMILIES.sans, fontWeight: '700', fontSize: 17 },
  filter: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  filterText: { fontFamily: FAMILIES.sans, fontSize: 14 },
  newest: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0 },
  from: { fontFamily: FAMILIES.sans, fontWeight: '700', fontSize: 15 },
  time: { fontFamily: FAMILIES.sans, fontSize: 12 },
  body: { fontFamily: FAMILIES.sans, fontSize: 16, lineHeight: 22 },
  quote: { fontFamily: FAMILIES.sans, fontSize: 13, borderLeftWidth: 3, paddingLeft: 8, marginBottom: 2 },
  note: { fontFamily: FAMILIES.sans, fontSize: 12 },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  day: { textAlign: 'center', fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 12, paddingVertical: 10 },
  newLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 4 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth * 2 },
  newText: { fontFamily: FAMILIES.sans, fontWeight: '700', fontSize: 12 },
  banner: { fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 14, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  disclosure: { fontFamily: FAMILIES.sans, fontSize: 12, paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'column', gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
  empty: { textAlign: 'center', padding: 24, fontFamily: FAMILIES.sans, transform: [{ scaleY: -1 }] },
});

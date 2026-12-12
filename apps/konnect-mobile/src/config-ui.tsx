/**
 * What the screens for instructions, profiles and memory share: a text field with its count, a
 * draft that knows the version it was read at, a memory's notes, and a history.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { asName, saidOf, countOf, countShows, didOf, isOver, noteHref, noteNameProblem, versionHref, type ConfigTarget, type ConfigVersion } from '@/kolab/agent-config';
import { useConfigVersions, useMembers, useNotes } from '@/kolab/hooks';
import { at } from '@/kolab/your-agents';
import { shortWhen } from '@/routes';
import { FAMILIES, RADII, useAppTheme } from '@/theme';
import { Button, Hint, Notice, Problem, Row, Section } from '@/ui';

/** A text field of a card; with `max`, its count shows near the limit, in the boundary colour past it, as the composer's does. */
export function Field({ testID, label, value, onChange, placeholder, max, lines, mono, plain, secret, editable = true }: {
  testID: string; label: string; value: string; onChange: (s: string) => void; placeholder?: string; max?: number;
  /** More than one: a field of that many lines, which grows. */
  lines?: number; mono?: boolean;
  /** Names and the like: no capitals, no correction. */
  plain?: boolean; editable?: boolean;
  /** A secret typed once (a machine's code): kept out of the keyboard's learning, autofill and spelling. */
  secret?: boolean;
}) {
  const { colors } = useAppTheme();
  const multiline = (lines ?? 1) > 1;
  return (
    <View style={styles.pad}>
      <TextInput testID={testID} accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors['ink-muted']} editable={editable}
        multiline={multiline} {...(plain ? { autoCapitalize: 'none' as const, autoCorrect: false } : {})}
        {...(secret ? { autoComplete: 'off' as const, spellCheck: false, importantForAutofill: 'no' as const, textContentType: 'none' as const, autoCorrect: false, autoCapitalize: 'none' as const } : {})} textAlignVertical={multiline ? 'top' : undefined}
        style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.surface, fontFamily: mono ? FAMILIES.mono : FAMILIES.sans }, multiline && { minHeight: 22 * (lines ?? 1) + 22 }]} />
      {max !== undefined && countShows(value, max) && (
        <Text testID={`${testID}-count`} style={[styles.count, { color: isOver(value, max) ? colors.boundary : colors['ink-muted'] }]}>{countOf(value, max)}</Text>
      )}
    </View>
  );
}

/**
 * What a form holds of something the server keeps: the version it was read at and what was read,
 * and the draft. A newer version read meanwhile (an agent's write, or the person's elsewhere)
 * replaces a draft nobody touched; a draft that was changed stays, and `moved` says so. An older
 * one never does: what was just saved stays while the cache catches up, or if it can't.
 */
export function useDraft<T>(read: { version: number; value: T } | undefined, equal: (a: T, b: T) => boolean) {
  const [base, setBase] = useState(read);
  const [draft, setDraft] = useState(read?.value);
  const dirty = base !== undefined && draft !== undefined && !equal(base.value, draft);
  // Only a newer one: just after a save the cache still holds the version before, which must not
  // take the saved draft back.
  const newer = !!read && !!base && read.version > base.version;
  if (read && (!base || (newer && !dirty))) { setBase(read); setDraft(read.value); }
  return {
    base, draft, dirty, set: setDraft,
    moved: newer,
    /** Takes `next` as what was read: after a save, or to drop the draft for what is there now. */
    adopt: (next: { version: number; value: T }) => { setBase(next); setDraft(next.value); },
  };
}

/** Said when what is being edited changed under the draft, or a save was refused for it: with Reload. */
export function Moved({ what, onReload }: { what: string; onReload: () => void }) {
  return (
    <>
      <Notice icon="update">{what} changed since you read it here: an agent of yours wrote to it, or you did somewhere else. Reload to see what is there now; what you wrote here is replaced, so copy anything you want to keep first.</Notice>
      <Button testID="reload" quiet label="Reload" onPress={onReload} />
    </>
  );
}

/** A memory's notes, each opening its own screen, and a name for a new one. `profile` '' is the person's own. */
export function NotesSection({ team, profile, title }: { team: string | undefined; profile: string; title: string }) {
  const router = useRouter();
  const notes = useNotes(team, profile);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  if (notes.data === null) return null;
  const add = () => {
    const p = noteNameProblem(name, (notes.data ?? []).map((n) => n.name));
    setProblem(p);
    if (p) return;
    setName('');
    router.push(noteHref(team ?? '', profile, name, true));
  };
  return (
    <Section title={title}>
      <Hint>{profile ? `What agents that run with ${profile} keep between runs.` : 'What every agent of yours keeps between runs, in every team.'} Each note has one line your agents are shown as they start; they read the rest when they need it.</Hint>
      {notes.error && <Problem>{saidOf(notes.error)}</Problem>}
      {notes.isLoading && <Hint>Reading…</Hint>}
      {notes.data?.length === 0 && <Hint>No notes yet.</Hint>}
      {notes.data?.map((n) => <Row key={n.name} testID={`note-${n.name}`} icon="note" label={n.name} detail={n.summary} chevron onPress={() => router.push(noteHref(team ?? '', profile, n.name))} />)}
      <Field testID="new-note" label="A new note's name" value={name} onChange={(s) => setName(asName(s))} placeholder="A new note's name" plain />
      <Row testID="new-note-add" icon="add" label="Write a new note" onPress={add} />
      {problem && <View style={styles.pad}><Problem>{problem}</Problem></View>}
    </Section>
  );
}

/** Who wrote a version and when: "@ann-helper (an agent) · 9 Dec". */
export function byOf(v: ConfigVersion, members: Parameters<typeof at>[1]): string {
  return [`${at(v.written_by, members)}${v.by_agent ? ' (an agent)' : ''}`, shortWhen(v.written_at)].filter(Boolean).join(' · ');
}

/** A profile's or a note's versions, newest first: who wrote each, whether an agent, and when. Each opens what it held, and puts it back. */
export function HistorySection({ team, target }: { team: string | undefined; target: ConfigTarget }) {
  const router = useRouter();
  const members = useMembers(team).data?.members;
  const versions = useConfigVersions(team, target);
  if (!versions.data?.length) return null;
  return (
    <Section title="History">
      <Hint>Every write is kept as a version. Open one to see what it held, and to put it back.</Hint>
      {versions.data.map((v) => (
        <Row key={v.version} testID={`version-${v.version}`} icon="history" chevron onPress={() => router.push(versionHref(team ?? '', v))}
          label={`Version ${v.version}${v.removed ? ', removed' : v.reverted_from ? `, put back ${v.reverted_from}` : ''}`} detail={byOf(v, members)} />
      ))}
    </Section>
  );
}

/** A change as a line of a list: "@ann-helper changed profile reviewer". */
export const changeLine = (v: ConfigVersion, members: Parameters<typeof at>[1], what: string) => `${at(v.written_by, members)} ${didOf(v)} ${what}`;

const styles = StyleSheet.create({
  pad: { paddingHorizontal: 14, paddingVertical: 8, gap: 4 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADII.md, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, lineHeight: 22 },
  count: { alignSelf: 'flex-end', fontFamily: FAMILIES.mono, fontSize: 12 },
});

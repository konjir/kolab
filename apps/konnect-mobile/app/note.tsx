import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CONFIG_REMOVED_KEPT_DAYS } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { Field, HistorySection, Moved, useDraft } from '@/config-ui';
import { confirm } from '@/dialogs';
import { isOver, isStale, type AgentNote, LIMITS, saidOf } from '@/kolab/agent-config';
import { useConfigApi, useNote } from '@/kolab/hooks';
import { Body, Button, Hint, Notice, Problem, Row, Screen, Section } from '@/ui';

interface NoteDraft { summary: string; text: string }
const sameNote = (a: NoteDraft, b: NoteDraft) => a.summary.trim() === b.summary.trim() && a.text === b.text;
const EMPTY: NoteDraft = { summary: '', text: '' };

/**
 * A note of a memory, the person's own or a profile's (`profile`): its one line and its text,
 * read, edited and removed, with its history. `fresh` is one being written for the first time. A
 * save names the version read, and one refused because the note was written meanwhile offers to
 * reload.
 */
export default function Note() {
  const { name = '', profile = '', fresh } = useLocalSearchParams<{ name: string; profile?: string; fresh?: string }>();
  const auth = useAuth();
  const team = auth.current?.team;
  const router = useRouter();
  const api = useConfigApi();
  const qc = useQueryClient();
  const [made, setMade] = useState(false);
  const isNew = fresh === '1' && !made;
  const note = useNote(team, profile, name, !isNew);
  const read = isNew ? { version: 0, value: EMPTY } : note.data ? { version: note.data.version, value: { summary: note.data.summary, text: note.data.text } } : undefined;
  const d = useDraft(read, sameNote);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const draft = d.draft;
  const set = (change: Partial<NoteDraft>) => { if (draft) d.set({ ...draft, ...change }); setSaved(false); };
  const where = profile ? `${profile}'s memory` : 'your memory';

  const save = async () => {
    if (!team || !d.base || !draft || !d.dirty) return;
    const summary = draft.summary.trim();
    if (!summary) { setProblem('Say in one line what the note holds: your agents are shown that line as they start.'); return; }
    if (isOver(summary, LIMITS.summary)) { setProblem(`The line is at most ${LIMITS.summary} characters.`); return; }
    if (isOver(draft.text, LIMITS.note)) { setProblem(`A note is at most ${LIMITS.note.toLocaleString()} characters.`); return; }
    setBusy(true); setProblem(undefined); setSaved(false);
    try {
      const r = await (await api(team)).writeNote(profile, name, summary, draft.text, d.base.version);
      d.adopt({ version: r.note.version, value: { summary: r.note.summary, text: draft.text } });
      const kept: AgentNote = { ...r.note, text: draft.text };
      qc.setQueryData([team, 'config', 'note', profile, name], kept);
      setMade(true); setSaved(true);
      void qc.invalidateQueries({ queryKey: [team, 'config'] });
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(saidOf(e));
    } finally { setBusy(false); }
  };
  const reload = async () => {
    setProblem(undefined);
    // A note first written here that someone wrote meanwhile: there is one to read now.
    const n = isNew && team ? await (await api(team)).note(profile, name).catch(() => undefined) : (await note.refetch()).data;
    if (n) { d.adopt({ version: n.version, value: { summary: n.summary, text: n.text } }); setStale(false); setMade(true); }
  };
  const remove = () => confirm(`Remove note ${name}?`, `It leaves ${where}, and no agent is shown it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: its history puts it back.`, 'Remove', () => void (async () => {
    if (!team) return;
    setBusy(true); setProblem(undefined);
    try {
      await (await api(team)).removeNote(profile, name);
      void qc.invalidateQueries({ queryKey: [team, 'config'] });
      router.back();
    } catch (e) { setProblem(saidOf(e)); setBusy(false); }
  })(), { destructive: true });

  return (
    <Screen title={name} testID="note">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {note.data === null && <Notice icon="update">konnect&apos;s server is older than this app: it keeps no memory yet.</Notice>}
      <Body>A note in {where}{isNew ? ', not saved yet' : ''}.</Body>
      {note.error && <Problem>{saidOf(note.error)}</Problem>}
      {note.isLoading && <Hint>Reading…</Hint>}
      {d.base && draft && (
        <>
          <Section title="In one line">
            <Hint>What it holds, in a line: your agents are shown this as they start, and read the rest when they need it.</Hint>
            <Field testID="note-summary" label="In one line" value={draft.summary} onChange={(summary) => set({ summary })} placeholder="How we deploy, say." max={LIMITS.summary} />
          </Section>
          <Section title="The note">
            <Field testID="note-text" label="The note" value={draft.text} onChange={(text) => set({ text })} placeholder="Markdown." max={LIMITS.note} lines={10} />
          </Section>
          {(stale || d.moved) && <Moved what={`Note ${name}`} onReload={() => void reload()} />}
          <Button testID="note-save" label={saved && !d.dirty ? 'Saved' : 'Save'} busy={busy} onPress={() => void save()} />
        </>
      )}
      {problem && <Problem>{problem}</Problem>}
      {!isNew && <HistorySection team={team} target={{ profile, note: name }} />}
      {!isNew && !!note.data && (
        <Section title="Remove">
          <Row testID="note-remove" icon="delete" destructive label="Remove note" onPress={busy ? undefined : remove} />
        </Section>
      )}
    </Screen>
  );
}

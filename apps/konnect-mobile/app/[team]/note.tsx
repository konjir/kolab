import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CONFIG_REMOVED_KEPT_DAYS } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { Field, HistorySection, LayerSwitch, Moved, useDraft, useHasLayers, useScopeLayers } from '@/config-ui';
import { confirm } from '@/dialogs';
import { isNoNote, isNoProfile, isOver, isStale, layerOf, noteHref, otherLayer, type AgentNote, type ConfigLayer, LIMITS, saidOf } from '@/kolab/agent-config';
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
 *
 * Against a server with a layer per team (docs/plans/konnect-links-search-layers.md, part 3), a
 * note is every team's or this team's alone, and says which. Without `layer` it is the one agents
 * here read, a team's hiding every team's of its name, which it says, and leads to; with it, that
 * layer's (every team's, hidden here, say). A fresh one goes to the layer chosen. Moving a note to
 * the other layer writes it there and then removes it here.
 */
export default function Note() {
  const { name = '', profile = '', fresh, layer: asked } = useLocalSearchParams<{ name: string; profile?: string; fresh?: string; layer?: string }>();
  const auth = useAuth();
  const team = auth.current?.team;
  const here = team ?? '';
  const router = useRouter();
  const api = useConfigApi();
  const qc = useQueryClient();
  const layered = useHasLayers(team);
  const [made, setMade] = useState(false);
  const isNew = fresh === '1' && !made;
  // The layer this screen reads: the one asked for, or once a fresh note is saved, the one it was written in.
  const [pinned, setPinned] = useState<ConfigLayer | undefined>(asked === 'base' || asked === 'team' ? asked : undefined);
  const note = useNote(team, profile, name, !isNew, pinned);
  // A fresh note's layer, chosen here; a profile's notes go only where that profile is.
  const [chosen, setChosen] = useState<ConfigLayer>(pinned ?? 'base');
  // The layers this scope's notes may be in here (the server's): a fresh note's choice, and where one moves to.
  const known = useScopeLayers(team, profile, layered);
  const scopeLayers: ConfigLayer[] = known ?? (profile ? [] : ['base', 'team']);
  const at: ConfigLayer | undefined = !layered ? undefined : isNew ? (scopeLayers.length && !scopeLayers.includes(chosen) ? scopeLayers[0] : chosen) : layerOf(note.data?.from) ?? pinned;
  // Every team's of its name, which a team's note hides; and, opening every team's, the team's that hides it.
  const base = useNote(team, profile, name, layered && !isNew && at === 'team', 'base');
  const shown = useNote(team, profile, name, layered && !isNew && pinned === 'base');
  const hides = at === 'team' && !!base.data;
  const hidden = pinned === 'base' && layerOf(shown.data?.from) === 'team';
  const read = isNew ? { version: 0, value: EMPTY } : note.data ? { version: note.data.version, value: { summary: note.data.summary, text: note.data.text } } : undefined;
  const d = useDraft(read, sameNote);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const draft = d.draft;
  const set = (change: Partial<NoteDraft>) => { if (draft) d.set({ ...draft, ...change }); setSaved(false); };
  const where = profile ? `${profile}'s memory` : 'your memory';
  const layerWords = (l: ConfigLayer) => (l === 'base' ? 'for every team' : `for ${here} only`);
  const refresh = () => void qc.invalidateQueries({ queryKey: [team, 'config'] });
  /** A refusal in words; a profile's note refused in the team's layer because the person removed the profile there says that. */
  const refusal = (e: unknown, l: ConfigLayer | undefined) => (l === 'team' && isNoProfile(e, profile)
    ? `${profile} was removed from ${here}'s settings, so its notes here are every team's alone: keep this one for every team, or put ${profile} back for ${here} from its history.`
    : saidOf(e));

  const save = async () => {
    if (!team || !d.base || !draft || !d.dirty) return;
    const summary = draft.summary.trim();
    if (!summary) { setProblem('Say in one line what the note holds: your agents are shown that line as they start.'); return; }
    if (isOver(summary, LIMITS.summary)) { setProblem(`The line is at most ${LIMITS.summary} characters.`); return; }
    if (isOver(draft.text, LIMITS.note)) { setProblem(`A note is at most ${LIMITS.note.toLocaleString()} characters.`); return; }
    setBusy(true); setProblem(undefined); setSaved(false);
    try {
      const r = await (await api(team)).writeNote(profile, name, summary, draft.text, d.base.version, at);
      d.adopt({ version: r.note.version, value: { summary: r.note.summary, text: draft.text } });
      const kept: AgentNote = { ...r.note, text: draft.text };
      // Kept where this screen reads it next: a fresh note's layer, as it is pinned to now.
      const readFrom = isNew ? at : pinned;
      qc.setQueryData([team, 'config', 'note', profile, name, ...(readFrom ? [readFrom] : [])], kept);
      if (isNew && at) setPinned(at);
      setMade(true); setSaved(true);
      refresh();
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(refusal(e, at));
    } finally { setBusy(false); }
  };
  const reload = async () => {
    setProblem(undefined);
    // A note first written here that someone wrote meanwhile: there is one to read now.
    const n = isNew && team ? await (await api(team)).note(profile, name, at).catch(() => undefined) : (await note.refetch()).data;
    if (n) { d.adopt({ version: n.version, value: { summary: n.summary, text: n.text } }); setStale(false); setMade(true); if (isNew && at) setPinned(at); }
  };
  const remove = () => confirm(`Remove note ${name}?`, `It leaves ${where}${at ? ` ${layerWords(at)}` : ''}, and no agent is shown it${hides ? `: agents in ${here} read every team's ${name} again` : ''}. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: its history puts it back.`, 'Remove', () => void (async () => {
    if (!team) return;
    setBusy(true); setProblem(undefined);
    try {
      await (await api(team)).removeNote(profile, name, at);
      refresh();
      router.back();
    } catch (e) { setProblem(saidOf(e)); setBusy(false); }
  })(), { destructive: true });
  // Moving is a copy to the other layer, then a removal here: what the other layer had of its name is replaced.
  // Only to a layer this scope's notes are in here: never every team's for a profile only this team has,
  // nor this team's for one its layer removed.
  const to = at && scopeLayers.includes(otherLayer(at)) ? otherLayer(at) : undefined;
  const replaces = at === 'team' ? hides : hidden;
  const move = () => to && note.data && confirm(`Move note ${name} ${layerWords(to)}?`,
    `It is written ${layerWords(to)}, and then removed ${layerWords(at!)}.${replaces ? ` It replaces the note ${name} ${layerWords(to)}, whose history keeps what it held.` : ''}${to === 'base' ? ' Your agents in every team are shown it.' : ` Only your agents in ${here} are shown it.`}`,
    'Move', () => void (async () => {
      if (!team || !note.data || !at) return;
      setBusy(true); setProblem(undefined);
      try {
        const k = await api(team);
        // What the other layer has of its name, whose version the write names: none only when the server says there is none.
        const there = await k.note(profile, name, to).catch((e: unknown) => { if (isNoNote(e)) return undefined; throw e; });
        await k.writeNote(profile, name, note.data.summary, note.data.text, there?.version, to);
        try {
          await k.removeNote(profile, name, at);
        } catch (e) {
          // Written there and still here: both show, and the person removes one.
          refresh();
          setProblem(`Note ${name} is now ${layerWords(to)} and still ${layerWords(at)}: removing it here failed (${saidOf(e)}). Remove one of them.`);
          return;
        }
        refresh();
        router.replace(noteHref(here, profile, name, false, to));
      } catch (e) { setProblem(refusal(e, to)); } finally { setBusy(false); }
    })());

  return (
    <Screen title={name} testID="note">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {note.data === null && <Notice icon="update">konnect&apos;s server is older than this app: it keeps no memory yet.</Notice>}
      <Body>{`A note in ${where}${at ? `, ${layerWords(at)}` : ''}${isNew ? ', not saved yet' : ''}.`}</Body>
      {hides && (
        <>
          <Notice icon="team">{`It hides your note ${name} for every team: agents in ${here} read this one.`}</Notice>
          <Row testID="open-hidden" icon="note" label={`Every team's ${name}`} chevron onPress={() => router.push(noteHref(here, profile, name, false, 'base'))} />
        </>
      )}
      {hidden && (
        <>
          <Notice icon="team">{`Hidden in ${here}: your note ${name} for ${here} only is the one agents here read.`}</Notice>
          <Row testID="open-hiding" icon="note" label={`${here}'s ${name}`} chevron onPress={() => router.push(noteHref(here, profile, name, false, 'team'))} />
        </>
      )}
      {layered && isNew && scopeLayers.length > 1 && (
        <Section title="Kept for">
          <LayerSwitch team={team} testID="note-layer" value={at!} onChange={setChosen} layers={scopeLayers} />
          <Hint>{at === 'base' ? 'Your agents in every team are shown it.' : `Only your agents in ${here} are shown it; one of its name for every team is hidden here.`}</Hint>
        </Section>
      )}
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
      {!isNew && <HistorySection team={team} target={{ profile, note: name, ...(at ? { layer: at } : {}) }} />}
      {!isNew && !!note.data && (
        <Section title={to ? 'Move or remove' : 'Remove'}>
          {to && !d.dirty && <Row testID="note-move" icon="team" label={`Move it ${layerWords(to)}`} onPress={busy ? undefined : move} />}
          <Row testID="note-remove" icon="delete" destructive label="Remove note" onPress={busy ? undefined : remove} />
        </Section>
      )}
    </Screen>
  );
}

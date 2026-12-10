import { Stack } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { Field, HistorySection, Moved, NotesSection, useDraft } from '@/config-ui';
import { isOver, isStale, type AgentConfig, LIMITS, saidOf } from '@/kolab/agent-config';
import { useAgentConfig, useConfigApi } from '@/kolab/hooks';
import { Body, Button, Hint, Notice, Problem, Screen, Section } from '@/ui';

/**
 * Instructions, from You: what every agent of the person's is told as it starts, in every team,
 * read and edited here. A save names the version it read; one refused because an agent (or the
 * person, elsewhere) wrote meanwhile says so and offers to reload. Under it, the person's own
 * memory (the notes every agent of theirs keeps) and the instructions' history, each version of
 * which can be put back.
 */
export default function Instructions() {
  const auth = useAuth();
  const team = auth.current?.team;
  const api = useConfigApi();
  const qc = useQueryClient();
  const config = useAgentConfig(team);
  const read = config.data ? { version: config.data.instructions.version, value: config.data.instructions.text } : undefined;
  const d = useDraft(read, (a, b) => a === b);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const text = d.draft ?? '';

  const save = async () => {
    if (!team || !d.base || !d.dirty) return;
    if (isOver(text, LIMITS.instructions)) { setProblem(`Instructions are at most ${LIMITS.instructions.toLocaleString()} characters.`); return; }
    setBusy(true); setProblem(undefined); setSaved(false);
    try {
      const { profile } = await (await api(team)).setProfile('', { instructions: text }, d.base.version);
      d.adopt({ version: profile.version, value: profile.instructions });
      qc.setQueryData<AgentConfig | null>([team, 'config', 'read', ''], (was) => was && { ...was, instructions: { text: profile.instructions, version: profile.version } });
      setSaved(true);
      void qc.invalidateQueries({ queryKey: [team, 'config'] });
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(saidOf(e));
    } finally { setBusy(false); }
  };
  const reload = async () => {
    setProblem(undefined);
    const r = await config.refetch();
    if (r.data) { d.adopt({ version: r.data.instructions.version, value: r.data.instructions.text }); setStale(false); }
  };

  return (
    <Screen title="Instructions" testID="instructions">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {config.data === null ? <Notice icon="update">konnect&apos;s server is older than this app: it keeps no instructions yet.</Notice> : (
        <>
          <Body>What every agent of yours is told as it starts, in every team you are in. A profile adds its own to these. Only you and your own agents read or write them.</Body>
          {config.error && <Problem>{saidOf(config.error)}</Problem>}
          <Section title="Your instructions">
            {config.isLoading && <Hint>Reading…</Hint>}
            {d.base && <Field testID="instructions-text" label="Your instructions" value={text} onChange={(s) => { d.set(s); setSaved(false); }} placeholder="How your agents should work: what to check, what to ask you first, how to write." max={LIMITS.instructions} lines={10} />}
          </Section>
          {(stale || d.moved) && <Moved what="Your instructions" onReload={() => void reload()} />}
          {d.base && <Button testID="instructions-save" label={saved && !d.dirty ? 'Saved' : 'Save'} busy={busy} onPress={() => void save()} />}
          {problem && <Problem>{problem}</Problem>}
          <NotesSection team={team} profile="" title="Your memory" />
          <HistorySection team={team} target={{ profile: '' }} />
        </>
      )}
    </Screen>
  );
}

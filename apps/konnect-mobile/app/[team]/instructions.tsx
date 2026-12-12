import { Stack } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { Field, HistorySection, LayerSwitch, Moved, NotesSection, useDraft } from '@/config-ui';
import { hasLayers, isOver, isStale, type AgentConfig, type ConfigLayer, LIMITS, saidOf } from '@/kolab/agent-config';
import { useAgentConfig, useConfigApi } from '@/kolab/hooks';
import { Body, Button, Hint, Notice, Problem, Screen, Section } from '@/ui';

/** The part of a read config one layer's instructions are: the base's, or the team's. */
const KEY = { base: 'instructions', team: 'team_instructions' } as const;

/**
 * One layer's instructions, read and edited: a save names the version it read, and one refused
 * because an agent (or the person, elsewhere) wrote meanwhile says so and offers to reload. `layer`
 * is none against a server before layers, which is sent none.
 */
function InstructionsEditor({ team, config, layer, title, what, hint, testID, placeholder }: {
  team: string | undefined; config: ReturnType<typeof useAgentConfig>; layer?: ConfigLayer; title: string;
  /** What changed under a draft, as Moved says it. */
  what: string; hint?: string; testID: string; placeholder: string;
}) {
  const api = useConfigApi();
  const qc = useQueryClient();
  const key = KEY[layer ?? 'base'];
  const words = config.data?.[key];
  const d = useDraft(words ? { version: words.version, value: words.text } : undefined, (a, b) => a === b);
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
      const { profile } = await (await api(team)).setProfile('', { instructions: text }, d.base.version, layer);
      d.adopt({ version: profile.version, value: profile.instructions });
      qc.setQueryData<AgentConfig | null>([team, 'config', 'read', ''], (was) => was && { ...was, [key]: { text: profile.instructions, version: profile.version } });
      setSaved(true);
      void qc.invalidateQueries({ queryKey: [team, 'config'] });
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(saidOf(e));
    } finally { setBusy(false); }
  };
  const reload = async () => {
    setProblem(undefined);
    const r = (await config.refetch()).data?.[key];
    if (r) { d.adopt({ version: r.version, value: r.text }); setStale(false); }
  };

  return (
    <>
      <Section title={title}>
        {hint && <Hint>{hint}</Hint>}
        {config.isLoading && <Hint>Reading…</Hint>}
        {d.base && <Field testID={`${testID}-text`} label={title} value={text} onChange={(s) => { d.set(s); setSaved(false); }} placeholder={placeholder} max={LIMITS.instructions} lines={layer === 'team' ? 6 : 10} />}
      </Section>
      {(stale || d.moved) && <Moved what={what} onReload={() => void reload()} />}
      {d.base && <Button testID={`${testID}-save`} label={saved && !d.dirty ? 'Saved' : 'Save'} busy={busy} onPress={() => void save()} />}
      {problem && <Problem>{problem}</Problem>}
    </>
  );
}

/**
 * Instructions, from You: what every agent of the person's is told as it starts, read and edited
 * here. Against a server with a layer per team (docs/plans/konnect-links-search-layers.md, part 3),
 * two: the person's for every team, and what they add for this team, read after them, which wins
 * where the two disagree. Under them, the person's own memory (the notes every agent of theirs
 * keeps, each saying its layer) and each layer's history, each version of which can be put back.
 */
export default function Instructions() {
  const auth = useAuth();
  const team = auth.current?.team;
  const config = useAgentConfig(team);
  const layered = hasLayers(config.data);
  const [history, setHistory] = useState<ConfigLayer>('base');

  return (
    <Screen title="Instructions" testID="instructions">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {config.data === null ? <Notice icon="update">konnect&apos;s server is older than this app: it keeps no instructions yet.</Notice> : (
        <>
          <Body>{layered
            ? `What every agent of yours is told as it starts: yours for every team you are in, then what you add for ${team ?? ''}. A profile adds its own to these. Only you and your own agents read or write them.`
            : 'What every agent of yours is told as it starts, in every team you are in. A profile adds its own to these. Only you and your own agents read or write them.'}</Body>
          {config.error && <Problem>{saidOf(config.error)}</Problem>}
          {layered ? (
            <>
              <InstructionsEditor team={team} config={config} layer="base" title="Every team" what="Your instructions for every team" testID="instructions"
                hint="Your instructions in every team you are in." placeholder="How your agents should work: what to check, what to ask you first, how to write." />
              <InstructionsEditor team={team} config={config} layer="team" title={`${team ?? ''} only`} what={`Your instructions for ${team ?? ''}`} testID="team-instructions"
                hint={`Added for ${team ?? ''} alone, read after every team's: where the two disagree, these win.`} placeholder={`What your agents in ${team ?? ''} should do differently.`} />
            </>
          ) : (
            <InstructionsEditor team={team} config={config} title="Your instructions" what="Your instructions" testID="instructions"
              placeholder="How your agents should work: what to check, what to ask you first, how to write." />
          )}
          <NotesSection team={team} profile="" title="Your memory" layers={layered ? ['base', 'team'] : undefined} />
          {layered && (
            <Section title="History of your instructions">
              <LayerSwitch team={team} testID="history-layer" value={history} onChange={setHistory} />
            </Section>
          )}
          <HistorySection team={team} target={{ profile: '', ...(layered ? { layer: history } : {}) }} />
        </>
      )}
    </Screen>
  );
}

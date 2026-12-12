import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { byOf } from '@/config-ui';
import { confirm } from '@/dialogs';
import { ACT_FOR_CHOICES, doneOf, layerOf, LEVEL_CHOICES, PROFILE_FIELD_WORDS, schedulesIn, whatOf, type ConfigLayer, type ConfigTarget, type ConfigVersion, saidOf } from '@/kolab/agent-config';
import { whenOf } from '@/kolab/schedules';
import { useConfigApi, useConfigVersion, useMembers } from '@/kolab/hooks';
import { Body, Button, Hint, Notice, Problem, Row, Screen, Section } from '@/ui';

/** What a version held, as lines of a card: a profile's fields, or a note's line and text. */
function Held({ v }: { v: ConfigVersion }) {
  const c = v.content;
  if (!c) return null;
  if ('text' in c) {
    return (
      <>
        <Section title="In one line"><Hint>{c.summary || 'Nothing.'}</Hint></Section>
        <Section title="The note"><Hint>{c.text || 'Nothing.'}</Hint></Section>
      </>
    );
  }
  // A team's layer's version keeps the fields it set alone: the rest were every team's.
  const sets = (c as { sets?: (keyof typeof PROFILE_FIELD_WORDS)[] }).sets;
  return (
    <>
      {v.profile !== '' && sets && (
        <Notice icon="team">{sets.length ? `It set ${sets.map((f) => PROFILE_FIELD_WORDS[f]).join(', ')} for ${v.from} only; the rest was every team's.` : `It set nothing for ${v.from}: all of it was every team's.`}</Notice>
      )}
      {v.profile !== '' && <Section title="What it is for"><Hint>{c.purpose || 'Nothing.'}</Hint></Section>}
      <Section title="Instructions"><Hint>{c.instructions || 'Nothing.'}</Hint></Section>
      {v.profile !== '' && (
        <Section title="How its agent behaves">
          <Row icon="person" label="Acts for" detail={ACT_FOR_CHOICES.find((x) => x.value === c.act_for)?.label} />
          <Row icon="agent" label="Directed by" detail={c.directed_by.join(', ') || 'Nobody'} />
          <Row icon="channel" label="Wakes on" detail={c.wake_on.map((n) => `#${n}`).join(', ') || 'Nothing'} />
          <Row icon="settings" label="Level" detail={LEVEL_CHOICES.find((x) => x.value === (c.permissions?.level ?? null))?.label} />
          {!!c.permissions?.allow?.length && <Hint>{c.permissions.allow.join('\n')}</Hint>}
        </Section>
      )}
      {v.profile !== '' && schedulesIn(c) && (
        <Section title="Schedules">
          {schedulesIn(c)!.length === 0 && <Hint>None.</Hint>}
          {schedulesIn(c)!.map((x) => (
            <View key={x.name}>
              <Row icon="history" label={x.name} detail={whenOf(x)} />
              <Hint>{x.words}</Hint>
            </View>
          ))}
        </Section>
      )}
    </>
  );
}

/**
 * One version of a profile, of the person's instructions or of a note: who wrote it, whether an
 * agent did, when, and what it held. The person puts it back (Revert), or undoes it by putting
 * back the one before; either is written as a new version. Where Activity's and the history's
 * rows lead.
 */
export default function ConfigVersionScreen() {
  const p = useLocalSearchParams<{ profile?: string; note?: string; version: string; layer?: string }>();
  // The layer it was written in (versionHref's), put back in that layer; none from before layers.
  const layer: ConfigLayer | undefined = p.layer === 'base' || p.layer === 'team' ? p.layer : undefined;
  const target: ConfigTarget = { profile: p.profile ?? '', ...(p.note ? { note: p.note } : {}), ...(layer ? { layer } : {}) };
  const version = Number(p.version) || 0;
  const auth = useAuth();
  const team = auth.current?.team;
  const api = useConfigApi();
  const qc = useQueryClient();
  const members = useMembers(team).data?.members;
  const q = useConfigVersion(team, target, version);
  const v = q.data;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<string>();
  // The layer it says it was written in, where the address named none (an older link).
  const from = v?.from ?? (layer === 'team' ? team : layer);
  const what = whatOf({ ...target, from });
  const into = layer ?? layerOf(v?.from);

  const putBack = (n: number, title: string) => confirm(title, `What version ${n} of ${what} held is written again, as a new version${into ? `, ${into === 'base' ? 'for every team' : `for ${team ?? ''} only`}` : ''}; nothing is lost, and this can be put back too.`, 'Put it back', () => void (async () => {
    if (!team) return;
    setBusy(true); setProblem(undefined); setDone(undefined);
    try {
      const r = await (await api(team)).revert({ ...target, ...(into ? { layer: into } : {}) }, n);
      setDone(`Version ${n} of ${what} is back, as version ${(r.note ?? r.profile)?.version}.`);
      void qc.invalidateQueries({ queryKey: [team, 'config'] });
    } catch (e) { setProblem(saidOf(e)); } finally { setBusy(false); }
  })());

  return (
    <Screen title={`Version ${version}`} testID="config-version">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {q.data === null && <Notice icon="update">konnect&apos;s server is older than this app: it keeps no history yet.</Notice>}
      {q.error && <Problem>{saidOf(q.error)}</Problem>}
      {q.isLoading && <Hint>Reading…</Hint>}
      {v && (
        <>
          <Body>{`${what.replace(/^./, (c) => c.toUpperCase())}: ${doneOf(v)} by ${byOf(v, members)}.`}</Body>
          {v.removed ? <Notice icon="update">This version is the removal: there is nothing in it to put back. Put back the one before it.</Notice> : <Held v={v} />}
          {!v.removed && <Button testID="revert" label="Revert to this version" busy={busy} onPress={() => putBack(version, `Put version ${version} back?`)} />}
          {version > 1 && <Button testID="undo" quiet={!v.removed} label={`Undo it: put back version ${version - 1}`} busy={busy} onPress={() => putBack(version - 1, `Put version ${version - 1} back?`)} />}
        </>
      )}
      {done && <Notice icon="update">{done}</Notice>}
      {problem && <Problem>{problem}</Problem>}
    </Screen>
  );
}

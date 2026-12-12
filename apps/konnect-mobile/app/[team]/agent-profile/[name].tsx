import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CONFIG_REMOVED_KEPT_DAYS } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { Field, HistorySection, Moved, NotesSection, useDraft } from '@/config-ui';
import { RunAgent } from '@/RunAgent';
import { SchedulesSection } from '@/Schedules';
import { confirm } from '@/dialogs';
import { ACT_FOR_CHOICES, changesOf, draftOf, draftProblem, isStale, LEVEL_CHOICES, LEVEL_EXPLAINED, LIMITS, type AgentConfig, type ProfileDraft, saidOf, schedulesIn } from '@/kolab/agent-config';
import { useAgentConfig, useConfigApi } from '@/kolab/hooks';
import { Body, Button, ChoiceRow, Hint, Notice, Problem, Row, Screen, Section } from '@/ui';

const sameDraft = (a: ProfileDraft, b: ProfileDraft) => Object.keys(changesOf(a, b)).length === 0;

/**
 * A profile: what it is for, what its agent is told, whose messages it carries out, the agents of
 * the person's that also direct it, the channels that wake it, how far it goes unasked, its
 * schedules (against a server that keeps them), its memory and its history. One Save writes what changed, naming the version read; a save refused because
 * the profile was written meanwhile says so and offers to reload. Removing it asks first, and its
 * history puts it back.
 */
export default function AgentProfileScreen() {
  const { name = '' } = useLocalSearchParams<{ name: string }>();
  const auth = useAuth();
  const team = auth.current?.team;
  const api = useConfigApi();
  const qc = useQueryClient();
  const config = useAgentConfig(team, name);
  const profile = config.data?.profile;
  const d = useDraft(profile ? { version: profile.version, value: draftOf(profile) } : undefined, sameDraft);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const draft = d.draft;
  const set = (change: Partial<ProfileDraft>) => { if (draft) d.set({ ...draft, ...change }); setSaved(false); };
  const refresh = () => void qc.invalidateQueries({ queryKey: [team, 'config'] });

  const save = async () => {
    if (!team || !d.base || !draft || !d.dirty) return;
    const wrong = draftProblem(draft);
    if (wrong) { setProblem(wrong); return; }
    setBusy(true); setProblem(undefined); setSaved(false);
    try {
      const r = await (await api(team)).setProfile(name, changesOf(d.base.value, draft), d.base.version);
      d.adopt({ version: r.profile.version, value: draftOf(r.profile) });
      qc.setQueryData<AgentConfig | null>([team, 'config', 'read', name], (was) => was && { ...was, profile: r.profile });
      setSaved(true);
      refresh();
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(saidOf(e));
    } finally { setBusy(false); }
  };
  const reload = async () => {
    setProblem(undefined);
    const p = (await config.refetch()).data?.profile;
    if (p) { d.adopt({ version: p.version, value: draftOf(p) }); setStale(false); }
  };
  const remove = () => confirm(`Remove profile ${name}?`, `No agent started after this runs with it, and its notes go with it. It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: its history, on this screen, puts it and its notes back.`, 'Remove', () => void (async () => {
    if (!team) return;
    setBusy(true); setProblem(undefined);
    try { await (await api(team)).removeProfile(name); refresh(); } catch (e) { setProblem(saidOf(e)); } finally { setBusy(false); }
  })(), { destructive: true });

  const lacking = config.data === null;
  const gone = !!config.data && !profile;
  return (
    <Screen title={name} testID="agent-profile">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {lacking && <Notice icon="update">konnect&apos;s server is older than this app: it keeps no profiles yet.</Notice>}
      {config.error && <Problem>{saidOf(config.error)}</Problem>}
      {config.isLoading && <Hint>Reading…</Hint>}
      {gone && <Notice icon="update">You have no profile {name} now. If it was removed, its history below puts it back, with its notes, for {CONFIG_REMOVED_KEPT_DAYS} days after.</Notice>}
      {profile && draft && (
        <>
          <Body>Start an agent with this profile from its machine: konnect agent run --profile {name}</Body>
          <Section title="What it is for">
            <Field testID="profile-purpose" label="What it is for" value={draft.purpose} onChange={(purpose) => set({ purpose })} placeholder="One line: reviews pull requests, say." max={LIMITS.purpose} />
          </Section>
          <Section title="Instructions">
            <Hint>What its agent is told as it starts, after your own instructions.</Hint>
            <Field testID="profile-instructions" label="Instructions" value={draft.instructions} onChange={(instructions) => set({ instructions })} placeholder="How an agent with this profile should work." max={LIMITS.instructions} lines={8} />
          </Section>
          <Section title="Acts for">
            <Hint>Whose messages its agent carries out. Only you set this, never an agent.</Hint>
            {ACT_FOR_CHOICES.map((c) => <ChoiceRow key={c.label} testID={`act-for-${c.value ?? 'unset'}`} label={`${c.label}: ${c.says}`} chosen={draft.act_for === c.value} onPress={() => set({ act_for: c.value })} />)}
          </Section>
          <Section title="Directed by">
            <Hint>Other agents of yours, by label, whose messages its agent also carries out. Only you set this.</Hint>
            <Field testID="profile-directed-by" label="Directed by" value={draft.directed_by} onChange={(directed_by) => set({ directed_by })} placeholder="Labels, comma-separated: planner, lead" plain />
          </Section>
          <Section title="Wakes on">
            <Hint>Channels whose every message wakes its agent. A mention or a direct message wakes it anyway.</Hint>
            <Field testID="profile-wake-on" label="Wakes on" value={draft.wake_on} onChange={(wake_on) => set({ wake_on })} placeholder="Channels, comma-separated: builds, reviews" plain />
          </Section>
          <Section title="Level">
            <Hint>How far its agent goes without asking. Only you set this. {LEVEL_EXPLAINED}</Hint>
            {LEVEL_CHOICES.map((c) => <ChoiceRow key={c.label} testID={`level-${c.value ?? 'unset'}`} label={`${c.label}: ${c.says}`} chosen={draft.level === c.value} onPress={() => set({ level: c.value })} />)}
            {draft.level === 'tools' && (
              <>
                <Hint>The tools it may use unasked, one rule to a line, as its harness writes them.</Hint>
                <Field testID="profile-allow" label="Allow rules" value={draft.allow} onChange={(allow) => set({ allow })} placeholder={'Bash(npm test:*)\nRead'} lines={4} mono plain />
              </>
            )}
          </Section>
          {draft.schedules && <SchedulesSection team={team} profile={name} schedules={draft.schedules} ran={schedulesIn(profile) ?? []} onChange={(schedules) => set({ schedules })} />}
          {(stale || d.moved) && <Moved what={`Profile ${name}`} onReload={() => void reload()} />}
          <Button testID="profile-save" label={saved && !d.dirty ? 'Saved' : 'Save'} busy={busy} onPress={() => void save()} />
        </>
      )}
      {problem && <Problem>{problem}</Problem>}
      {profile && <RunAgent team={team} profile={name} />}
      {profile && <NotesSection team={team} profile={name} title="Its memory" />}
      {!lacking && <HistorySection team={team} target={{ profile: name }} />}
      {profile && (
        <Section title="Remove">
          <Row testID="profile-remove" icon="delete" destructive label="Remove profile" onPress={busy ? undefined : remove} />
        </Section>
      )}
    </Screen>
  );
}

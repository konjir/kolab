import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CONFIG_REMOVED_KEPT_DAYS } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { Field, HistorySection, LayerSwitch, Moved, NotesSection, useDraft, useScopeLayers } from '@/config-ui';
import { RunAgent } from '@/RunAgent';
import { SchedulesSection } from '@/Schedules';
import { confirm } from '@/dialogs';
import {
  ACT_FOR_CHOICES, afterWrite, changesFor, changesOf, draftOf, draftProblem, FIELD_OF, hasLayers, isStale, isTeamOnly, LEVEL_CHOICES, LEVEL_EXPLAINED, LIMITS, teamFields,
  type AgentConfig, type AgentProfile, type ConfigLayer, type ProfileDraft, type ProfileField, saidOf, schedulesIn,
} from '@/kolab/agent-config';
import { useAgentConfig, useConfigApi } from '@/kolab/hooks';
import { Body, Button, ChoiceRow, Hint, Notice, Problem, Row, Screen, Section } from '@/ui';

/** A form's draft, with the merged profile it was read from: whose versions a save names. */
type Draft = ProfileDraft & { read: AgentProfile };
const sameDraft = (a: Draft, b: Draft) => Object.keys(changesOf(a, b)).length === 0;
const valueOf = (p: AgentProfile): Draft => ({ ...draftOf(p), read: p });
/** The draft's version is the base's; whether a read is newer is told by both layers' (isNewer). */
const versionOf = (p: AgentProfile) => p.version;
/**
 * Whether a read is newer than the one the draft was read at, by either layer's version: a write
 * to either counts it up, and a layer removed elsewhere takes it to 0 (one the draft read only the
 * base or the team of then).
 */
const isNewer = (r: Draft, b: Draft) => {
  const [rv, bv, rt, bt] = [r.read.version, b.read.version, r.read.team_version ?? 0, b.read.team_version ?? 0];
  return rv > bv || rt > bt || (rv === 0 && bv > 0) || (rt === 0 && bt > 0);
};

/**
 * A profile: what it is for, what its agent is told, whose messages it carries out, the agents of
 * the person's that also direct it, the channels that wake it, how far it goes unasked, its
 * schedules (against a server that keeps them), its memory and its history. One Save writes what changed, naming the version read; a save refused because
 * the profile was written meanwhile says so and offers to reload. Removing it asks first, and its
 * history puts it back.
 *
 * Against a server with a layer per team (docs/plans/konnect-links-search-layers.md, part 3), it
 * shows the profile as an agent here runs with it, merged, each field the team's layer sets saying
 * so, with "Use every team's" to hand it back; a switch says where a save goes, every team or this
 * team only (`layer` in the address starts it). A profile only this team's layer has says so, and
 * is written there.
 */
export default function AgentProfileScreen() {
  const { name = '', layer: asked } = useLocalSearchParams<{ name: string; layer?: string }>();
  const auth = useAuth();
  const team = auth.current?.team;
  const api = useConfigApi();
  const qc = useQueryClient();
  const config = useAgentConfig(team, name);
  const profile = config.data?.profile;
  const layered = hasLayers(config.data);
  const only = layered && isTeamOnly(profile);
  const [chosen, setChosen] = useState<ConfigLayer>(asked === 'team' ? 'team' : 'base');
  const layer: ConfigLayer | undefined = !layered ? undefined : only ? 'team' : chosen;
  const d = useDraft<Draft>(profile ? { version: versionOf(profile), value: valueOf(profile) } : undefined, sameDraft, isNewer);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState(false);
  const draft = d.draft;
  // What the team's layer sets, as last read: in every team's view, it is not edited here.
  const ours = layered && !only ? teamFields(d.base?.value.read) : [];
  const locked = (f: ProfileField) => layer === 'base' && ours.includes(f);
  const set = (change: Partial<ProfileDraft>) => {
    const kept = Object.fromEntries(Object.entries(change).filter(([k]) => !locked(FIELD_OF[k as keyof ProfileDraft])));
    if (draft) d.set({ ...draft, ...kept });
    setSaved(false);
  };
  const refresh = () => void qc.invalidateQueries({ queryKey: [team, 'config'] });
  const here = team ?? '';
  const noteLayers = useScopeLayers(team, name, layered && !!profile);
  /**
   * The switch: a draft is of the layer it was made in, so with one unsaved it asks first, and
   * switching drops it: a value typed for this team never goes to every team by a later Save.
   */
  const switchTo = (l: ConfigLayer) => {
    if (l === chosen) return;
    if (!d.dirty || !d.base) { setChosen(l); return; }
    const was = d.base;
    confirm('Discard your changes?', `They were for ${chosen === 'base' ? 'every team' : `${here} only`}, and aren't saved. Save them first to keep them.`, 'Discard', () => {
      d.adopt(was); setChosen(l); setSaved(false); setProblem(undefined);
    }, { destructive: true });
  };

  const save = async () => {
    if (!team || !d.base || !draft || !d.dirty) return;
    const wrong = draftProblem(draft);
    if (wrong) { setProblem(wrong); return; }
    const was = d.base.value.read;
    // Never, to every team, a field this team sets: the form showed the team's value of it.
    const changes = changesFor(changesOf(d.base.value, draft), layer, layered && !only ? teamFields(was) : []);
    if (!Object.keys(changes).length) { setProblem(`Nothing here is every team's to save: what you changed is set for ${here} only. Switch to ${here} only to save it there.`); return; }
    setBusy(true); setProblem(undefined); setSaved(false);
    try {
      const r = await (await api(team)).setProfile(name, changes, layer === 'team' ? was.team_version : was.version, layer);
      const now = afterWrite(was, r.profile, layer, team);
      d.adopt({ version: versionOf(now), value: valueOf(now) });
      qc.setQueryData<AgentConfig | null>([team, 'config', 'read', name], (c) => c && { ...c, profile: now });
      setSaved(true);
      refresh();
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(saidOf(e));
    } finally { setBusy(false); }
  };
  /** Reads it again and takes what is there: after a reload asked for, and after a write whose merged result only the server knows. */
  const reload = async () => {
    setProblem(undefined);
    const p = (await config.refetch()).data?.profile;
    if (p) { d.adopt({ version: versionOf(p), value: valueOf(p) }); setStale(false); }
  };
  const handBack = async (f: ProfileField) => {
    if (!team || !d.base) return;
    setBusy(true); setProblem(undefined); setSaved(false);
    try {
      await (await api(team)).setProfile(name, {}, d.base.value.read.team_version, 'team', [f]);
      await reload();
      refresh();
    } catch (e) {
      if (isStale(e)) setStale(true); else setProblem(saidOf(e));
    } finally { setBusy(false); }
  };
  // Which layer a removal is from, and what it says: every team's profile, this team's whole profile, or what this team sets over every team's.
  const removal = !layered ? { label: 'Remove profile', title: `Remove profile ${name}?`, says: `No agent started after this runs with it, and its notes go with it.` }
    : only ? { label: 'Remove profile', title: `Remove profile ${name}?`, says: `It is ${here}'s alone: no agent started here after this runs with it, and its notes here go with it.` }
      : layer === 'base' ? { label: 'Remove profile from every team', title: `Remove profile ${name} from every team?`, says: `No agent started after this runs with every team's ${name}, and every team's notes of it go with it${profile?.team_version ? `; what ${here} sets of it stays, as a profile ${here} alone has` : ''}.` }
        : teamFields(profile).length ? { label: `Remove what ${here} sets`, title: `Remove what ${here} sets of ${name}?`, says: `Its agents here run with every team's profile again, and its notes for ${here} go.` } : undefined;
  const remove = () => removal && confirm(removal.title, `${removal.says} It is kept ${CONFIG_REMOVED_KEPT_DAYS} days: its history, on this screen, puts it${removal.says.includes('notes') ? ' and its notes' : ''} back.`, 'Remove', () => void (async () => {
    if (!team) return;
    setBusy(true); setProblem(undefined);
    try {
      await (await api(team)).removeProfile(name, layer);
      if (layered) await reload();
      refresh();
    } catch (e) { setProblem(saidOf(e)); } finally { setBusy(false); }
  })(), { destructive: true });

  /** Under a field this team's layer sets: that it does, and the way back to every team's. */
  const oursOf = (field: ProfileField) => !ours.includes(field) ? null : (
    <>
      <Hint>{`Set for ${here} only, over every team's${layer === 'base' ? `: switch to ${here} only to change it here` : ''}.`}</Hint>
      {!d.dirty && <Row testID={`use-base-${field}`} icon="retry" label="Use every team's" onPress={busy ? undefined : () => void handBack(field)} />}
    </>
  );

  const lacking = config.data === null;
  const gone = !!config.data && !profile;
  return (
    <Screen title={name} testID="agent-profile">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {lacking && <Notice icon="update">konnect&apos;s server is older than this app: it keeps no profiles yet.</Notice>}
      {config.error && <Problem>{saidOf(config.error)}</Problem>}
      {config.isLoading && <Hint>Reading…</Hint>}
      {gone && <Notice icon="update">You have no profile {name} now. If it was removed, its history below puts it back, with its notes, for {CONFIG_REMOVED_KEPT_DAYS} days after.</Notice>}
      {only && <Notice icon="team">{`Only in ${here}: your other teams have no profile ${name}. What you save here is ${here}'s alone.`}</Notice>}
      {layered && !only && (
        <Section title="Where a save goes">
          <LayerSwitch team={team} value={chosen} onChange={switchTo} />
          <Hint>{chosen === 'base'
            ? `This profile in every team you are in. What ${here} sets of it stays ${here}'s.`
            : `Set for ${here} only, field by field, over every team's: an agent here runs with these where they differ.`}</Hint>
        </Section>
      )}
      {profile && draft && (
        <>
          <Body>Start an agent with this profile from its machine: konnect agent run --profile {name}</Body>
          <Section title="What it is for">
            <Field testID="profile-purpose" label="What it is for" value={draft.purpose} onChange={(purpose) => set({ purpose })} placeholder="One line: reviews pull requests, say." max={LIMITS.purpose} editable={!locked('purpose')} />
            {oursOf('purpose')}
          </Section>
          <Section title="Instructions">
            <Hint>What its agent is told as it starts, after your own instructions.</Hint>
            <Field testID="profile-instructions" label="Instructions" value={draft.instructions} onChange={(instructions) => set({ instructions })} placeholder="How an agent with this profile should work." max={LIMITS.instructions} lines={8} editable={!locked('instructions')} />
            {oursOf('instructions')}
          </Section>
          <Section title="Acts for">
            <Hint>Whose messages its agent carries out. Only you set this, never an agent.</Hint>
            {ACT_FOR_CHOICES.map((c) => <ChoiceRow key={c.label} testID={`act-for-${c.value ?? 'unset'}`} label={`${c.label}: ${c.says}`} chosen={draft.act_for === c.value} onPress={() => set({ act_for: c.value })} />)}
            {oursOf('act_for')}
          </Section>
          <Section title="Directed by">
            <Hint>Other agents of yours, by label, whose messages its agent also carries out. Only you set this.</Hint>
            <Field testID="profile-directed-by" label="Directed by" value={draft.directed_by} onChange={(directed_by) => set({ directed_by })} placeholder="Labels, comma-separated: planner, lead" plain editable={!locked('directed_by')} />
            {oursOf('directed_by')}
          </Section>
          <Section title="Wakes on">
            <Hint>Channels whose every message wakes its agent. A mention or a direct message wakes it anyway.</Hint>
            <Field testID="profile-wake-on" label="Wakes on" value={draft.wake_on} onChange={(wake_on) => set({ wake_on })} placeholder="Channels, comma-separated: builds, reviews" plain editable={!locked('wake_on')} />
            {oursOf('wake_on')}
          </Section>
          <Section title="Level">
            <Hint>How far its agent goes without asking. Only you set this. {LEVEL_EXPLAINED}</Hint>
            {LEVEL_CHOICES.map((c) => <ChoiceRow key={c.label} testID={`level-${c.value ?? 'unset'}`} label={`${c.label}: ${c.says}`} chosen={draft.level === c.value} onPress={() => set({ level: c.value })} />)}
            {draft.level === 'tools' && (
              <>
                <Hint>The tools it may use unasked, one rule to a line, as its harness writes them.</Hint>
                <Field testID="profile-allow" label="Allow rules" value={draft.allow} onChange={(allow) => set({ allow })} placeholder={'Bash(npm test:*)\nRead'} lines={4} mono plain editable={!locked('permissions')} />
              </>
            )}
            {oursOf('permissions')}
          </Section>
          {draft.schedules && <SchedulesSection team={team} profile={name} schedules={draft.schedules} ran={schedulesIn(profile) ?? []} onChange={(schedules) => set({ schedules })} />}
          {draft.schedules && ours.includes('schedules') && <Section title={`Schedules for ${here}`}>{oursOf('schedules')}</Section>}
          {(stale || d.moved) && <Moved what={`Profile ${name}`} onReload={() => void reload()} />}
          <Button testID="profile-save" label={saved && !d.dirty ? 'Saved' : layered ? `Save for ${layer === 'base' ? 'every team' : `${here} only`}` : 'Save'} busy={busy} onPress={() => void save()} />
        </>
      )}
      {problem && <Problem>{problem}</Problem>}
      {profile && <RunAgent team={team} profile={name} />}
      {profile && <NotesSection team={team} profile={name} title="Its memory" layers={layered ? noteLayers : undefined} />}
      {!lacking && <HistorySection team={team} target={{ profile: name, ...(layer ? { layer } : {}) }} />}
      {profile && removal && (
        <Section title="Remove">
          <Row testID="profile-remove" icon="delete" destructive label={removal.label} onPress={busy ? undefined : remove} />
        </Section>
      )}
    </Screen>
  );
}

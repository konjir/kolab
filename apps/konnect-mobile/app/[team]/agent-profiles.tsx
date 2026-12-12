import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CONFIG_REMOVED_KEPT_DAYS, MAX_PROFILES } from '@konjir/types';
import { useAuth } from '@/auth/AuthProvider';
import { changeLine, Field, LayerSwitch, useHasLayers } from '@/config-ui';
import {
  asName, isTeamOnly, layerOf, teamFields, removedProfiles, profileHref, profileNameProblem, versionHref, whatOf, saidOf, type AgentProfileLine, type ConfigLayer,
} from '@/kolab/agent-config';
import { useConfigApi, useConfigChanges, useMembers, useProfiles } from '@/kolab/hooks';
import { Body, Hint, ListRow, Notice, Problem, Row, Screen, Section } from '@/ui';
import { Icon } from '@/icons';
import { shortWhen } from '@/routes';
import { useAppTheme } from '@/theme';

/** How many of the latest changes the list shows: each profile's and note's own history has the rest. */
const RECENT = 10;

/**
 * Profiles, from You: the person's profiles, each saying how an agent that runs with it behaves
 * (konnect agent run --profile <name>), and a name to make a new one. Under them, the latest
 * changes to any of it, the person's and their agents', each opening the version it wrote: where
 * a profile or a note that was removed is put back; the profiles removed among those changes are
 * listed too, each opening its screen, whose history puts it back.
 */
export default function AgentProfiles() {
  const auth = useAuth();
  const team = auth.current?.team;
  const router = useRouter();
  const { colors } = useAppTheme();
  const api = useConfigApi();
  const qc = useQueryClient();
  const profiles = useProfiles(team);
  const changes = useConfigChanges(team);
  const members = useMembers(team).data?.members;
  const removed = profiles.data ? removedProfiles(changes.data, profiles.data.map((x) => x.name)) : [];
  const layered = useHasLayers(team);
  const here = team ?? '';
  const [name, setName] = useState('');
  const [layer, setLayer] = useState<ConfigLayer>('base');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const create = async () => {
    const p = profileNameProblem(name, (profiles.data ?? []).map((x) => x.name));
    setProblem(p);
    if (p || !team) return;
    setBusy(true);
    try {
      // The layer named either way: one that names none never makes a profile in every team beside one this team alone has.
      await (await api(team)).setProfile(name, {}, undefined, layered ? layer : undefined);
      void qc.invalidateQueries({ queryKey: [team, 'config'] });
      setName('');
      router.push(profileHref(team ?? '', name, layered && layer === 'team' ? layer : undefined));
    } catch (e) { setProblem(saidOf(e)); } finally { setBusy(false); }
  };
  /** What a profile's row says of its layers: one only this team has, or one whose fields this team sets some of. */
  const layersOf = (p: AgentProfileLine) => !p.from ? undefined : isTeamOnly(p) ? `${here} only` : teamFields(p).length ? `${here} sets some` : undefined;

  return (
    <Screen title="Profiles" testID="agent-profiles">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {profiles.data === null ? <Notice icon="update">konnect&apos;s server is older than this app: it keeps no profiles yet.</Notice> : (
        <>
          <Body>A profile says how an agent that runs with it behaves: what it is told, whose messages it carries out, which channels wake it. Start an agent with one from its machine: konnect agent run --profile, then its name.</Body>
          {profiles.error && <Problem>{saidOf(profiles.error)}</Problem>}
          <Section title="Your profiles">
            {profiles.isLoading && <Hint>Reading…</Hint>}
            {profiles.data?.length === 0 && <Hint>No profiles yet.</Hint>}
            {profiles.data?.map((p) => (
              <Row key={p.name} testID={`profile-${p.name}`} icon="profiles" label={p.name} detail={[layersOf(p), p.purpose].filter(Boolean).join(': ') || undefined} chevron
                onPress={() => router.push(profileHref(team ?? '', p.name))} />
            ))}
          </Section>
          <Section title="New profile">
            <Hint>Its name is how an agent is started with it: lowercase letters, digits and -. You keep at most {MAX_PROFILES}{layered ? ' in each layer' : ''}.</Hint>
            <Field testID="new-profile" label="A new profile's name" value={name} onChange={(s) => setName(asName(s))} placeholder="reviewer" plain editable={!busy} />
            {layered && (
              <>
                <LayerSwitch team={team} testID="new-profile-layer" value={layer} onChange={setLayer} />
                <Hint>{layer === 'base' ? 'In every team you are in.' : `In ${here} alone: your other teams don't have it.`}</Hint>
              </>
            )}
            <Row testID="new-profile-create" icon="add" label={busy ? 'Making it…' : layered ? `Make the profile for ${layer === 'base' ? 'every team' : `${here} only`}` : 'Make the profile'} onPress={busy ? undefined : () => void create()} />
          </Section>
          {problem && <Problem>{problem}</Problem>}
          {removed.length > 0 && (
            <Section title="Removed">
              <Hint>Removed among your latest changes, and kept {CONFIG_REMOVED_KEPT_DAYS} days from then. Open one: its history puts it back, with its notes.</Hint>
              {removed.map((v) => <Row key={v.profile} testID={`removed-${v.profile}`} icon="profiles" label={v.profile} detail={`removed ${shortWhen(v.written_at) ?? ''}${layerOf(v.from) === 'team' ? ` from ${here}` : ''}`.trim()} chevron onPress={() => router.push(profileHref(team ?? '', v.profile, layerOf(v.from) === 'team' ? 'team' : undefined))} />)}
            </Section>
          )}
          {!!changes.data?.length && (
            <Section title="Latest changes">
              <Hint>Yours and your agents&apos;, newest first. Open one to see what it wrote, and to put a version back: a profile or a note that was removed comes back that way, for 30 days.</Hint>
              {changes.data.slice(0, RECENT).map((v) => (
                <ListRow key={`${v.from ?? ''}/${v.profile}/${v.note ?? ''}/${v.version}`} testID={`change-${v.profile || 'own'}-${v.note ?? 'profile'}-${v.version}${layerOf(v.from) === 'team' ? '-team' : ''}`}
                  leading={<Icon name={v.note ? 'note' : v.profile ? 'profiles' : 'instructions'} size={22} tintColor={colors.accent} />}
                  title={changeLine(v, members, whatOf(v))} subtitle={`Version ${v.version}${v.by_agent ? ', by an agent of yours' : ''}`} time={shortWhen(v.written_at)}
                  onPress={() => router.push(versionHref(team ?? '', v))} />
              ))}
            </Section>
          )}
        </>
      )}
    </Screen>
  );
}

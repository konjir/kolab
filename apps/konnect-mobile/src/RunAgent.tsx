/**
 * Starting and stopping one of the person's agents on a machine of theirs that hosts
 * (docs/plans/konnect-feature-gaps.md, phase 7): on an agent's screen, and on a profile's. The
 * person chooses the machine (one this phone is paired with), the harness, the profile, and
 * optionally a level; the request is sealed with the machine's code (hosts.ts) and the machine's
 * sealed answer is what the screen says. Where the agent runs on a paired machine, Stop and
 * Restart. A phone only: a browser says where this is.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PROFILE_NAME, type PermissionLevel } from '@konjir/types';
import { Field } from '@/config-ui';
import { confirm } from '@/dialogs';
import { asName, LEVEL_CHOICES } from '@/kolab/agent-config';
import { KolabLacks } from '@/kolab/api';
import { CAN_PAIR, HARNESSES, HARNESS_NAMES, hostProblem, machinesHref, startedWords, startOn, stopOn, WEB_SAYS, type Harness, type Host, type HostsApi } from '@/kolab/hosts';
import { useConfigApi, useHosts, useHostsApi, useMine, usePairings, useProfiles } from '@/kolab/hooks';
import { ChoiceRow, Hint, Notice, Problem, Row, Section } from '@/ui';

/** Said under the level: what a level asked from here does and doesn't decide. */
export const LEVEL_FROM_HERE = 'A level asks: the machine runs the agent at no more than the level you allowed there (konnect host allow, on that machine; ask until you do). With none chosen, the profile\'s level applies, under the same allowance.';

/** An agent's label, as a machine takes one; the machine checks it again. */
const AGENT_LABEL = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * `agent` is the label of the person's agent (as a machine names it), when the screen is an
 * agent's; `profile` the profile's name, when it is a profile's. On a profile's screen the person
 * types which agent to start; on an agent's, they choose its profile.
 */
export function RunAgent({ team, agent, profile }: { team: string | undefined; agent?: string; profile?: string }) {
  const mine = useMine();
  const router = useRouter();
  const qc = useQueryClient();
  const hostsApi = useHostsApi();
  const configApi = useConfigApi();
  const hosts = useHosts(team);
  const paired = usePairings(mine?.team === team ? mine : undefined, hosts.data);
  const profiles = useProfiles(team);
  const [open, setOpen] = useState(false);
  const [machine, setMachine] = useState<string>();
  const [harness, setHarness] = useState<Harness>('claude');
  const [chosenProfile, setChosenProfile] = useState<string | undefined>(profile);
  const [level, setLevel] = useState<PermissionLevel | null>(null);
  const [name, setName] = useState(profile ?? '');
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<string[]>();
  const [problem, setProblem] = useState<string>();

  // A server that knows no machines: nothing to show.
  if (hosts.data === null || hosts.data === undefined) return null;
  const label = agent ?? name;
  const usable = hosts.data.filter((h) => paired.data?.[h.name] === 'paired');
  const runningOn = agent ? hosts.data.filter((h) => h.running.includes(agent)) : [];
  const chosen = usable.find((h) => h.name === machine) ?? (usable.length === 1 ? usable[0] : undefined);
  const again = () => qc.invalidateQueries({ queryKey: [team, 'hosts'] });

  // The machine as the server lists it now: whether it hosts, what runs there, and the code it shows.
  const asNow = async (api: HostsApi, h: Host) => (await api.list()).find((x) => x.name === h.name) ?? { ...h, serving: false };
  const run = async (what: string, f: () => Promise<string[]>) => {
    setBusy(what); setProblem(undefined); setSaid(undefined);
    try { setSaid(await f()); } catch (e) { setProblem(hostProblem(e)); } finally { setBusy(undefined); void again(); }
  };
  const start = (h: Host) => run('start', async () => {
    if (!mine || !team || mine.team !== team) return [];
    if (!AGENT_LABEL.test(label)) throw new Error('An agent\'s name is lowercase letters, digits and -.');
    // Whose messages it carries out and what wakes it are the profile's, read now, as the command line asks with
    // them: the profile chosen, else the one of the agent's own name, which the machine applies too. So one that
    // says nobody, or the team, is never started carrying out its owner's messages. A server with no profiles has none.
    const named = chosenProfile ?? (PROFILE_NAME.test(label) ? label : undefined);
    const read = named ? await (await configApi(team)).read(named).then((c) => c.profile ?? null, (e: unknown) => { if (!chosenProfile && e instanceof KolabLacks) return null; throw e; }) : null;
    if (chosenProfile && !read) throw new Error(`You have no profile ${chosenProfile} now.`);
    const api = await hostsApi(team);
    const r = await startOn(api, mine, await asNow(api, h), {
      agent: label, harness, ...(chosenProfile ? { profile: chosenProfile } : {}), ...(level ? { permissions: level } : {}),
      act_for: read?.act_for ?? null, wake_on: (read?.wake_on ?? []).filter((c) => AGENT_LABEL.test(c)),
    });
    if (r.outcome === 'started') setOpen(false);
    return startedWords(r, label, h.name, harness);
  });
  const stop = (h: Host, then?: () => void) => run('stop', async () => {
    if (!mine || !team || mine.team !== team || !agent) return [];
    const api = await hostsApi(team);
    await stopOn(api, mine, await asNow(api, h), agent);
    then?.();
    return [`Stopped ${agent} on ${h.name}. It stays in your team.`];
  });

  // A browser pairs with nothing: it says where the agent runs, when it does, and Machines says the rest.
  if (!CAN_PAIR && runningOn.length === 0) return null;
  return (
    <Section title={profile ? 'Start an agent with it' : 'Where it runs'}>
      {!CAN_PAIR ? (
        <>
          {runningOn.map((h) => <Row key={h.name} testID={`running-on-${h.name}`} icon="machines" label={`Running on ${h.name}`} />)}
          <Notice icon="info">{WEB_SAYS}</Notice>
        </>
      ) : (
        <>
          {runningOn.map((h) => {
            const mine = paired.data?.[h.name] === 'paired';
            return (
              <Row key={h.name} testID={`running-on-${h.name}`} icon="machines" label={`Running on ${h.name}`} detail={mine ? undefined : 'not paired with this phone'} />
            );
          })}
          {runningOn.filter((h) => paired.data?.[h.name] === 'paired').map((h) => (
            <Row key={`stop-${h.name}`} testID={`stop-on-${h.name}`} icon="stop" label={busy === 'stop' ? 'Stopping…' : `Stop it on ${h.name}`} destructive
              onPress={busy ? undefined : () => confirm(`Stop ${agent} on ${h.name}?`, 'Its harness there ends. It stays in your team, and you can start it again.', 'Stop', () => void stop(h), { destructive: true })} />
          ))}
          {usable.length === 0 && (
            <>
              <Hint>{hosts.data.length === 0 ? 'No machine of yours hosts in this team yet: on one, run konnect host run.' : 'This phone isn\'t paired with a machine of yours yet.'}</Hint>
              <Row testID="open-machines" icon="machines" label="Machines" chevron onPress={() => router.push(machinesHref(team ?? ''))} />
            </>
          )}
          {usable.length > 0 && !open && runningOn.length === 0 && (
            <Row testID="start-open" icon="start" label={profile ? 'Start an agent' : 'Start it on a machine'} chevron onPress={() => { setOpen(true); setSaid(undefined); setProblem(undefined); }} />
          )}
          {usable.length > 0 && open && (
            <>
              {profile !== undefined && <Field testID="start-agent-name" label="The agent's name" value={name} onChange={(s) => setName(asName(s))} placeholder={profile} plain editable={!busy} />}
              <Hint>The machine</Hint>
              {usable.map((h) => <ChoiceRow key={h.name} testID={`start-machine-${h.name}`} label={`${h.name}${h.serving ? '' : ' (not hosting now)'}`} chosen={chosen?.name === h.name} onPress={() => setMachine(h.name)} />)}
              <Hint>The harness, which must be installed and signed in there</Hint>
              {HARNESSES.map((t) => <ChoiceRow key={t} testID={`start-harness-${t}`} label={HARNESS_NAMES[t]} chosen={harness === t} onPress={() => setHarness(t)} />)}
              {profile === undefined && !!profiles.data?.length && (
                <>
                  <Hint>The profile. With none chosen, the machine uses the profile of the agent&apos;s own name, when you have one.</Hint>
                  <ChoiceRow testID="start-profile-none" label="None chosen" chosen={chosenProfile === undefined} onPress={() => setChosenProfile(undefined)} />
                  {profiles.data.map((p) => <ChoiceRow key={p.name} testID={`start-profile-${p.name}`} label={p.purpose ? `${p.name}: ${p.purpose}` : p.name} chosen={chosenProfile === p.name} onPress={() => setChosenProfile(p.name)} />)}
                </>
              )}
              <Hint>{LEVEL_FROM_HERE}</Hint>
              {LEVEL_CHOICES.map((c) => <ChoiceRow key={c.label} testID={`start-level-${c.value ?? 'unset'}`} label={c.value ? c.label : 'None chosen'} chosen={level === c.value} onPress={() => setLevel(c.value)} />)}
              <Row testID="start" icon="start" label={busy === 'start' ? 'Asking the machine…' : chosen ? `Start ${label || 'it'} on ${chosen.name}` : 'Choose a machine'}
                onPress={busy || !chosen || !label ? undefined : () => void start(chosen)} />
              <Row testID="start-cancel" icon="back" label="Cancel" onPress={() => setOpen(false)} />
            </>
          )}
          {agent && runningOn.filter((h) => paired.data?.[h.name] === 'paired').map((h) => (
            <Row key={`restart-${h.name}`} testID={`restart-on-${h.name}`} icon="retry" label={busy ? 'Asking the machine…' : `Restart it on ${h.name}`}
              onPress={busy ? undefined : () => confirm(`Restart ${agent} on ${h.name}?`, 'Its harness there ends and starts again, with what you choose next. What it was doing is not kept.', 'Restart', () => void stop(h, () => { setMachine(h.name); setOpen(true); }))} />
          ))}
          {busy && <Hint>A machine answers within a few seconds while it hosts. This waits up to two and a half minutes.</Hint>}
          {said?.map((line, i) => <Hint key={i}>{line}</Hint>)}
          {problem && <Problem>{problem}</Problem>}
        </>
      )}
    </Section>
  );
}

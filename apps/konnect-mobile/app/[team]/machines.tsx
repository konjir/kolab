import { Stack } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Field } from '@/config-ui';
import { confirm } from '@/dialogs';
import { CAN_PAIR, codeProblem, hostLine, hostProblem, pair, unpair, WEB_SAYS, type Host } from '@/kolab/hosts';
import { useGonePairings, useHosts, useMine, usePairings } from '@/kolab/hooks';
import { Body, Hint, Notice, Problem, Row, Screen, Section } from '@/ui';

/**
 * Machines, from You: the person's machines that host in this team (`konnect host run`, there),
 * each saying whether it is hosting now and which agents run on it, and whether this phone is
 * paired with it. Pairing takes the code the machine shows, once: it is checked against what the
 * machine publishes of it before it is kept, in the phone's secure store, and it never goes to
 * konnect's server. Paired, the phone starts and stops the person's agents there, from an agent's
 * screen and a profile's. In a browser the list is read and nothing is kept.
 */
export default function Machines() {
  const mine = useMine();
  const team = mine?.team;
  const hosts = useHosts(team);
  const paired = usePairings(mine, hosts.data);
  const gone = useGonePairings(mine, hosts.data);
  const qc = useQueryClient();
  const [open, setOpen] = useState<string>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const again = () => qc.invalidateQueries({ queryKey: [team, 'hosts'] });
  const keep = async (h: Host) => {
    if (!mine) return;
    const p = codeProblem(code, mine.team, h);
    setProblem(p);
    if (p) return;
    setBusy(true);
    try {
      await pair(mine, h, code);
      setCode(''); setOpen(undefined);
      await again();
    } catch (e) { setProblem(hostProblem(e)); } finally { setBusy(false); }
  };
  const forget = (name: string) => confirm(`Unpair ${name}?`, `This phone forgets ${name}'s code, and can't start or stop your agents there until you pair it again. Agents running there keep running.`, 'Unpair', () => {
    if (!mine) return;
    void unpair(mine, name).then(again, (e: unknown) => setProblem(hostProblem(e)));
  }, { destructive: true });

  return (
    <Screen title="Machines" testID="machines">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {hosts.data === null ? <Notice icon="update">konnect&apos;s server is older than this app: it knows no machines yet.</Notice> : (
        <>
          <Body>A machine of yours hosts while konnect host run runs on it, in the folder your agents work in. Paired with it, this phone starts and stops your agents there. How far an agent goes on a machine is set on that machine, with konnect host allow.</Body>
          {!CAN_PAIR && <Notice icon="info">{WEB_SAYS}</Notice>}
          {hosts.error && <Problem>{hostProblem(hosts.error)}</Problem>}
          {hosts.isLoading && <Hint>Reading…</Hint>}
          {hosts.data?.length === 0 && !gone.data?.length && <Hint>No machine of yours hosts in this team yet. On one, run konnect host run, then come back here.</Hint>}
          {hosts.data?.map((h) => {
            const state = paired.data?.[h.name] ?? 'unpaired';
            return (
              <Section key={h.name} title={h.name}>
                <Row testID={`machine-${h.name}`} icon="machines" label={hostLine(h)} detail={h.folder ?? undefined} />
                {CAN_PAIR && state === 'paired' && <Row testID={`paired-${h.name}`} icon="check" label="Paired with this phone" />}
                {CAN_PAIR && state === 'stale' && <Hint>{h.name} shows another code now than the one this phone was paired with. Pair it again.</Hint>}
                {CAN_PAIR && state !== 'paired' && open !== h.name && (
                  <Row testID={`pair-${h.name}`} icon="pair" label={state === 'stale' ? 'Pair again' : 'Pair this phone'} chevron onPress={() => { setOpen(h.name); setCode(''); setProblem(undefined); }} />
                )}
                {CAN_PAIR && open === h.name && (
                  <>
                    <Hint>Type the code konnect host run shows on {h.name}: six groups of four. It stays on this phone and is never sent to konnect.</Hint>
                    <Field testID={`code-${h.name}`} label={`${h.name}'s code`} value={code} onChange={setCode} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" mono plain secret editable={!busy} />
                    <Row testID={`keep-${h.name}`} icon="pair" label={busy ? 'Checking…' : 'Pair'} onPress={busy ? undefined : () => void keep(h)} />
                    <Row testID={`cancel-${h.name}`} icon="back" label="Cancel" onPress={() => { setOpen(undefined); setCode(''); setProblem(undefined); }} />
                    {problem && <Problem>{problem}</Problem>}
                  </>
                )}
                {CAN_PAIR && state !== 'unpaired' && <Row testID={`unpair-${h.name}`} icon="remove" label="Unpair" destructive onPress={() => forget(h.name)} />}
              </Section>
            );
          })}
          {CAN_PAIR && gone.data?.map((name) => (
            <Section key={name} title={name}>
              <Row testID={`machine-gone-${name}`} icon="machines" label="No longer hosting in this team" detail="This phone still keeps its code." />
              <Row testID={`unpair-${name}`} icon="remove" label="Unpair" destructive onPress={() => forget(name)} />
            </Section>
          ))}
          {problem && !open && <Problem>{problem}</Problem>}
        </>
      )}
    </Screen>
  );
}

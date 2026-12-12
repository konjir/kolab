import { ON_WEB, THIS_DEVICE } from '@/device';
import { Stack } from 'expo-router';
import Storage from '@/kv';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { useChannels, useMembers } from '@/kolab/hooks';
import { handleOf } from '@/kolab/names';
import { AGENT_NOTIFY, agentNotifyOf, legacyAgentNotify, legacyAgentNotifyKey, ownAgents, type AgentNotify } from '@/kolab/your-agents';
import { cachedPrefs, DEFAULT_PREFS, getPrefs, kolabHasPush, PUSH_STATUS_KEY, setPrefs, type NotifyLevel, type NotifyPrefs } from '@/push';
import { Body, ChoiceRow, Hint, Problem, Screen, Section, SwitchRow } from '@/ui';

const LEVELS: { level: NotifyLevel; label: string }[] = [
  { level: 'all', label: 'Every message' },
  { level: 'mentions_and_dms', label: 'Mentions and direct messages' },
  { level: 'none', label: 'Nothing' },
];

/**
 * Notifications, per team: what reaches the phone, which channels are muted, and whether a
 * notification shows the message's first words. The text passes through Expo's push service and
 * Apple's or Google's; hiding it keeps it to the sender and the conversation.
 */
export default function NotificationSettings() {
  const auth = useAuth();
  const team = auth.current?.team ?? '';
  const channels = useChannels(team).data?.channels ?? [];
  const key = `konnect.notify.${team}`;
  const [prefs, setLocal] = useState<NotifyPrefs>(DEFAULT_PREFS);
  const [status, setStatus] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [said, setSaid] = useState<string>();
  // Each of your agents: when its messages notify you, in Kolab's prefs (`agents`).
  const agents = ownAgents(useMembers(team).data?.members, auth.current?.actor ?? '');
  // Only the agent changed goes to Kolab, which merges per agent: one since removed is never resent.
  const setAgent = (agent: string, level: AgentNotify) => void save({ ...prefs, agents: { ...prefs.agents, [agent]: level } }, { [agent]: level });
  // Kolab's answer, once it has come: the copy the phone kept never replaces it.
  const fromKolab = useRef(false);

  useEffect(() => {
    let live = true;
    fromKolab.current = false;
    void Promise.all([Storage.getItem(key), Storage.getItem(PUSH_STATUS_KEY)]).then(([p, s]) => {
      if (!live) return;
      if (p && !fromKolab.current) setLocal(cachedPrefs(p));
      setStatus(s ?? 'Not asked yet.');
    });
    // What Kolab keeps for this team wins over what the phone remembered. Agents' settings an
    // earlier build kept on the phone go to Kolab once, then off the phone.
    void auth.client(team).then(async (c) => {
      // Pushes come only from Konjir's Kolab (PushManager): another keeps no settings for them.
      if (!auth.server.isDefault || !(await kolabHasPush(c))) return undefined;
      const kept = await getPrefs(c);
      const legacyKey = legacyAgentNotifyKey(team);
      const stored = await Storage.getItem(legacyKey).catch(() => null);
      if (stored === null) return kept;
      // Only agents Kolab lists as the person's own now; a choice made on the phone wins.
      const legacy = Object.fromEntries(Object.entries(legacyAgentNotify(stored)).filter(([a]) => a in kept.agents));
      const moved = Object.keys(legacy).length ? await setPrefs(c, { ...kept, agents: { ...kept.agents, ...legacy } }, legacy) : kept;
      await Storage.removeItem(legacyKey).catch(() => undefined);
      return moved;
    }).then((kept) => { if (live && kept) { fromKolab.current = true; setLocal(kept); } }, () => undefined);
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: NotifyPrefs, agentsChanged?: NotifyPrefs['agents']) => {
    setLocal(next); setProblem(undefined); setSaid(undefined);
    await Storage.setItem(key, JSON.stringify(next));
    try {
      const client = await auth.client(team);
      if (!auth.server.isDefault) { setSaid(`Kept on ${THIS_DEVICE}. Notifications come only from Konjir's Kolab, not this server.`); return; }
      if (!(await kolabHasPush(client))) { setSaid(`Kept on ${THIS_DEVICE}. This Kolab has no push yet, so it takes effect once it has.`); return; }
      const kept = await setPrefs(client, next, agentsChanged);
      fromKolab.current = true;
      setLocal(kept);
      await Storage.setItem(key, JSON.stringify(kept));
      setSaid('Saved.');
    } catch (e) { setProblem((e as Error).message); }
  };

  return (
    <Screen title="Notifications" testID="notifications">
      <Stack.Screen options={{ headerShown: true, title: '' }} />
      {/* A browser gets no push (docs/plans/konnect-web.md): what is set here is for the person's phones. */}
      <Body>{ON_WEB ? `From ${team}, on your phones. This browser gets no notifications: the open tab shows what's new, and counts it in its title.` : `From ${team}, on this phone and your others.`}</Body>
      {!ON_WEB && (
        <Section title="Push on this phone">
          <Hint>{status ?? '…'}</Hint>
        </Section>
      )}
      <Section title={`What reaches you from ${team}`}>
        {LEVELS.map((l) => <ChoiceRow key={l.level} testID={`level-${l.level}`} label={l.label} chosen={prefs.level === l.level} onPress={() => void save({ ...prefs, level: l.level })} />)}
      </Section>
      {prefs.level !== 'none' && (
        <Section title="Muted channels">
          {channels.map((c) => {
            const muted = prefs.muted.includes(c.channel);
            return <SwitchRow key={c.channel} testID={`mute-${c.channel}`} icon={muted ? 'capped' : 'channel'} label={c.channel} value={muted}
              onChange={(on) => void save({ ...prefs, muted: on ? [...prefs.muted, c.channel] : prefs.muted.filter((m) => m !== c.channel) })} />;
          })}
          {channels.length === 0 && <Hint>No channels yet.</Hint>}
        </Section>
      )}
      {agents.map((a) => {
        const level = agentNotifyOf(prefs.agents, a.actor);
        return (
          <Section key={a.actor} title={`Your agent @${handleOf(a)}`}>
            {AGENT_NOTIFY.map((l) => <ChoiceRow key={l.level} testID={`agent-notify-${a.actor}-${l.level}`} label={l.label} chosen={level === l.level} onPress={() => setAgent(a.actor, l.level)} />)}
          </Section>
        );
      })}
      <Section title="Privacy">
        <SwitchRow testID="hide-preview" icon="notifications" label="Hide the message's words" value={prefs.hidePreview} onChange={(on) => void save({ ...prefs, hidePreview: on })} />
        <Hint>Shown, a notification has the sender, the conversation and the first 100 characters, which pass through Expo&apos;s push service and Apple or Google.</Hint>
      </Section>
      {problem && <Problem>{problem}</Problem>}
      {said && <Body>{said}</Body>}
    </Screen>
  );
}

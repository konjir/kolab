/**
 * The questions the person's agents ask from their machines, and answering one from the phone
 * (docs/plans/konnect-feature-gaps.md, phase 9; kolab/questions.ts). On an agent's screen, each
 * question that waits is a card: what the agent wants to do, read from the sealed text with this
 * phone's code for the machine, and Allow, Deny and, when the question offers one, Always, which
 * shows the rule it adds and asks once more. Activity has a row for each, which opens the agent.
 *
 * What a card shows of the question is the opened text alone, as plain text: a command in the
 * phone's monospace, never a link or formatted. A question this phone can't open (no code for the
 * machine, or the code doesn't open it) has nothing to press. The opened text stays in the card's
 * own state. A browser opens nothing and says where to answer.
 */
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { Member } from '@konjir/types';
import { confirm } from '@/dialogs';
import { machinesHref, type Mine } from '@/kolab/hosts';
import { useMembers, useMine, useQuestions, useQuestionsApi } from '@/kolab/hooks';
import { handleOf } from '@/kolab/names';
import { answerQuestion, askedAgo, cutWords, leftWords, openQuestion, questionProblem, shownInput, WEB_ANSWERS, type Decision, type Opened, type Waiting } from '@/kolab/questions';
import { memberHref } from '@/routes';
import { FAMILIES, useAppTheme } from '@/theme';
import { Button, Hint, ListRow, Notice, Problem, Row, Section } from '@/ui';
import { Icon } from '@/icons';

/** The person's own agent a question names: by its member name, or by its label. */
export function agentOf(w: { agent: string }, members: Member[] | undefined, me: string): Member | undefined {
  const own = (members ?? []).filter((m) => m.kind === 'agent' && m.owner === me);
  return own.find((m) => m.actor === w.agent) ?? own.find((m) => !!m.label && m.label === w.agent);
}

/** The time now, read again every so often: what is left of a question is said as it runs down. */
function useNow(every = 5_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
}

/** The questions that wait for `agent` (an agent's screen), or for every agent of the person's; nothing from a server that keeps none. */
export function useWaiting(team: string | undefined, agent?: Member): Waiting[] | undefined {
  const all = useQuestions(team).data;
  if (!all) return undefined;
  return agent ? all.filter((w) => w.agent === agent.actor || (!!agent.label && w.agent === agent.label)) : all;
}

/** An agent's screen: each question it asks, to read and answer. Shows nothing when none waits. */
export function Questions({ team, agent, at }: { team: string | undefined; agent: Member; at?: string }) {
  const mine = useMine();
  const waiting = useWaiting(team, agent);
  // One answered here stays, with what came of it, after the server stops listing it.
  const [answered, setAnswered] = useState<Waiting[]>([]);
  if (!mine || mine.team !== team) return null;
  const open = waiting ?? [];
  const shown = [...open, ...answered.filter((a) => !open.some((w) => w.host === a.host && w.ref === a.ref))];
  if (!shown.length) return null;
  // The one a notification opened comes first.
  const sorted = shown.sort((a, b) => Number(b.ref === at) - Number(a.ref === at) || a.asked_at.localeCompare(b.asked_at));
  return (
    <Section title={open.length === 0 ? 'It asked you' : open.length === 1 ? 'It asks you' : `It asks you ${open.length} things`}>
      {sorted.map((w) => <Question key={`${w.host}/${w.ref}`} mine={mine} w={w} onAnswered={() => setAnswered((was) => [...was, w])} />)}
    </Section>
  );
}

function Question({ mine, w, onAnswered }: { mine: Mine; w: Waiting; onAnswered: () => void }) {
  const { colors } = useAppTheme();
  const router = useRouter();
  const qc = useQueryClient();
  const api = useQuestionsApi();
  const now = useNow();
  // What was opened, with what it was opened from: another question's text, or another person's, is never shown as this one's.
  const [was, setWas] = useState<{ mine: Mine; sealed: string; opened: Opened }>();
  const opened = was && was.mine === mine && was.sealed === w.sealed ? was.opened : undefined;
  const [busy, setBusy] = useState<Decision>();
  const [done, setDone] = useState<string>();
  const [problem, setProblem] = useState<string>();
  // One answer at a time, and one in all: a second tap before the screen redraws sends nothing.
  const sending = useRef(false);
  // The box the input is in, and what is in it: one longer than its box is allowed only once its end has been seen.
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  const [seenEnd, setSeenEnd] = useState(false);
  const unseen = content > box + 1 && !seenEnd;
  const cut = opened?.state === 'read' ? opened.asked.cut : undefined;

  useEffect(() => {
    let live = true;
    void openQuestion(mine, w).then((o) => { if (live) setWas({ mine, sealed: w.sealed, opened: o }); });
    return () => { live = false; };
  }, [mine, w.host, w.agent, w.ref, w.sealed]); // eslint-disable-line react-hooks/exhaustive-deps

  const answer = async (decision: Decision) => {
    if (sending.current || done) return;
    // Nothing is allowed from here that wasn't all carried, or all seen.
    if (decision !== 'deny' && (cut || unseen)) return;
    sending.current = true;
    setBusy(decision); setProblem(undefined);
    try {
      const r = await answerQuestion(await api(mine.team), mine, w, decision);
      onAnswered();
      setDone(r === 'gone'
        ? 'It was answered already, or withdrawn: nothing was sent from here.'
        : `${decision === 'deny' ? 'Denied' : decision === 'always' ? 'Allowed, and always from now on in this session' : 'Allowed'}. konnect on ${w.host} takes the answer if it still waits; if its harness has asked at its own terminal by now, the answer there stands.`);
    } catch (e) {
      setProblem(questionProblem(e));
      sending.current = false;
    } finally {
      setBusy(undefined);
      void qc.invalidateQueries({ queryKey: [mine.team, 'questions'] });
    }
  };

  const id = `question-${w.ref}`;
  return (
    <View testID={id} style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface }]}>
      <Text style={[styles.where, { color: colors['ink-muted'] }]}>On {w.host} · {askedAgo(w, now)}</Text>
      {opened === undefined && <Hint>Opening…</Hint>}
      {opened?.state === 'web' && <Notice icon="info">{WEB_ANSWERS}</Notice>}
      {opened?.state === 'unpaired' && (
        <>
          <Hint>Pair with {w.host} in Machines to read and answer this: the question is sealed with that machine&apos;s code, which this phone doesn&apos;t have.</Hint>
          <Row testID={`${id}-pair`} icon="machines" label="Machines" chevron onPress={() => router.push(machinesHref)} />
        </>
      )}
      {opened?.state === 'unreadable' && <Problem>This question can&apos;t be read with this phone&apos;s code for {w.host}. If {w.host} shows another code now, pair with it again under You, Machines; else answer at the agent&apos;s own terminal.</Problem>}
      {opened?.state === 'read' && (
        <>
          <Text testID={`${id}-tool`} style={[styles.tool, { color: colors.ink }]}>It asks to use {opened.asked.tool}</Text>
          {cut && <Problem>{cutWords(cut)}</Problem>}
          <ScrollView testID={`${id}-box`} style={[styles.input, { borderColor: colors.line, backgroundColor: colors['surface-raised'] }]} nestedScrollEnabled scrollEventThrottle={16}
            onLayout={(e) => setBox(e.nativeEvent.layout.height)} onContentSizeChange={(_, h) => setContent(h)}
            onScroll={(e) => { const n = e.nativeEvent; if (n.contentOffset.y + n.layoutMeasurement.height >= n.contentSize.height - 4) setSeenEnd(true); }}>
            <Text testID={`${id}-input`} selectable style={[styles.mono, { color: colors.ink }]}>{shownInput(opened.asked.input).text || '(nothing given with it)'}</Text>
          </ScrollView>
          <Text testID={`${id}-size`} style={[styles.where, { color: colors['ink-muted'] }]}>{shownInput(opened.asked.input).size}{cut ? `, and ${cut.toLocaleString('en-US')} more not carried` : ''}</Text>
          {opened.asked.cwd && <Text testID={`${id}-cwd`} style={[styles.where, { color: colors['ink-muted'] }]}>In <Text style={styles.monoSmall}>{opened.asked.cwd}</Text></Text>}
          <Hint>{leftWords(w, now)}</Hint>
          {!done && (
            <View style={styles.buttons}>
              {!cut && unseen && <Hint>Scroll to the end of what it asks to allow it.</Hint>}
              {!cut && <Button testID={`${id}-allow`} label="Allow" busy={!!busy || unseen} onPress={() => void answer('allow')} />}
              <Button testID={`${id}-deny`} label="Deny" busy={!!busy} quiet onPress={() => void answer('deny')} />
              {!cut && opened.asked.always && (
                <>
                  <Text testID={`${id}-always-rule`} style={[styles.where, { color: colors['ink-muted'] }]}>Always would allow, for the rest of this session there: <Text style={styles.monoSmall}>{opened.asked.always}</Text></Text>
                  <Button testID={`${id}-always`} label="Always" busy={!!busy || unseen} quiet
                    onPress={() => { const rule = opened.asked.always!; confirm('Always allow this?', `For the rest of its session on ${w.host}, the agent won't ask again for: ${rule}`, 'Always allow', () => void answer('always')); }} />
                </>
              )}
            </View>
          )}
        </>
      )}
      {done && <Hint>{done}</Hint>}
      {problem && <Problem>{problem}</Problem>}
    </View>
  );
}

/** Activity: a row for each question that waits, which opens its agent's screen, where it is read and answered. Nothing when none waits. */
export function QuestionsWaiting({ team, me }: { team: string | undefined; me: string }) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const members = useMembers(team).data?.members;
  const waiting = useWaiting(team);
  const now = useNow(15_000);
  if (!waiting?.length) return null;
  return (
    <Section title={waiting.length === 1 ? 'An agent of yours asks you' : `Your agents ask you (${waiting.length})`}>
      {waiting.map((w) => {
        const m = agentOf(w, members, me);
        return (
          <ListRow key={`${w.host}/${w.ref}`} testID={`question-row-${w.ref}`} leading={<Icon name="agent" size={24} tintColor={colors.accent} />}
            title={`@${m ? handleOf(m) : w.agent} has a question on ${w.host}`} unread subTone="alert"
            subtitle={m ? 'Open it to read what it asks, and allow or deny it' : 'From an agent that isn\'t in this team now'} time={askedAgo(w, now).replace(/^Asked /, '')}
            onPress={m ? () => router.push({ ...memberHrefOf(m.actor), params: { actor: m.actor, question: w.ref } }) : undefined} />
        );
      })}
    </Section>
  );
}

const memberHrefOf = (actor: string) => memberHref(actor, 'agent') as { pathname: '/agent/[actor]'; params: { actor: string } };

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  where: { fontFamily: FAMILIES.sans, fontSize: 13 },
  tool: { fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 15 },
  input: { maxHeight: 220, borderWidth: 1, borderRadius: 8, padding: 8 },
  mono: { fontFamily: FAMILIES.mono, fontSize: 13, lineHeight: 18 },
  monoSmall: { fontFamily: FAMILIES.mono, fontSize: 12 },
  buttons: { gap: 8 },
});

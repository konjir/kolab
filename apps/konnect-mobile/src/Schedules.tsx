/**
 * A profile's schedules, on its screen (docs/plans/konnect-feature-gaps.md, phase 8): the list,
 * each with when it fires in plain words, when it is next due and when it last ran, and a form to
 * add, change or remove one. Nothing here writes by itself: the list is part of the profile's
 * draft, and the profile's one Save writes it, naming the version read.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Field } from '@/config-ui';
import { asName } from '@/kolab/agent-config';
import { useHosts } from '@/kolab/hooks';
import {
  DAY_ORDER, dayName, formOf, HEARTBEAT_SAYS, lastOf, machineSays, MAX_SCHEDULE_WORDS, MAX_SCHEDULES, MIN_EVERY_MINUTES, newForm, nextOf, SCHEDULE_COST, scheduleOf, whenOf,
  type EveryUnit, type ProfileSchedule, type ScheduleForm,
} from '@/kolab/schedules';
import { Button, ChoiceRow, Hint, Problem, Row, Section, SwitchRow } from '@/ui';

const KINDS: { value: ScheduleForm['kind']; label: string }[] = [
  { value: 'at', label: 'At a time, on the days you choose' },
  { value: 'every', label: 'Every so often' },
  { value: 'cron', label: 'Advanced: a cron line' },
];
const UNITS: { value: EveryUnit; label: string }[] = [{ value: 'm', label: 'Minutes' }, { value: 'h', label: 'Hours' }, { value: 'd', label: 'Days' }];

/** The form for one schedule. Done hands back what it describes; nothing is written until the profile is saved. */
function ScheduleEditor({ form, others, onDone, onRemove, onCancel }: {
  form: ScheduleForm; others: readonly string[]; onDone: (s: ProfileSchedule) => void; onRemove?: () => void; onCancel: () => void;
}) {
  const [f, setF] = useState(form);
  const [problem, setProblem] = useState<string>();
  const set = (change: Partial<ScheduleForm>) => { setF({ ...f, ...change }); setProblem(undefined); };
  const done = () => {
    const s = scheduleOf(f, others);
    if (typeof s === 'string') setProblem(s); else onDone(s);
  };
  const toggle = (d: number) => set({ days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] });
  return (
    <View testID="schedule-editor">
      <Hint>{form.was ? `Schedule ${form.was}` : 'A new schedule'}</Hint>
      <Field testID="schedule-name" label="The schedule's name" value={f.name} onChange={(s) => set({ name: asName(s) })} placeholder="A name: morning-ci" plain />
      {KINDS.map((k) => <ChoiceRow key={k.value} testID={`schedule-kind-${k.value}`} label={k.label} chosen={f.kind === k.value} onPress={() => set({ kind: k.value })} />)}
      {f.kind === 'every' && (
        <>
          <Field testID="schedule-n" label="How many" value={f.n} onChange={(n) => set({ n: n.replace(/[^\d]/g, '') })} placeholder="30" plain />
          {UNITS.map((u) => <ChoiceRow key={u.value} testID={`schedule-unit-${u.value}`} label={u.label} chosen={f.unit === u.value} onPress={() => set({ unit: u.value })} />)}
          <Hint>Every {MIN_EVERY_MINUTES} minutes at the most often.</Hint>
          <SwitchRow testID="schedule-idle" icon="history" label="Only while idle" value={f.idle} onChange={(idle) => set({ idle })} />
          <Hint>{HEARTBEAT_SAYS}</Hint>
        </>
      )}
      {f.kind === 'at' && (
        <>
          <Field testID="schedule-time" label="The time" value={f.time} onChange={(time) => set({ time })} placeholder="09:00" plain />
          {DAY_ORDER.map((d) => <ChoiceRow key={d} testID={`schedule-day-${d}`} label={dayName(d)} chosen={f.days.includes(d)} onPress={() => toggle(d)} />)}
        </>
      )}
      {f.kind === 'cron' && (
        <>
          <Field testID="schedule-cron" label="The cron line" value={f.cron} onChange={(cron) => set({ cron })} placeholder="0 9 * * 1-5" mono plain />
          <Hint>Five fields: minute, hour, day of the month, month, day of the week (0 is Sunday).</Hint>
        </>
      )}
      {f.kind !== 'every' && (
        <>
          <Field testID="schedule-tz" label="The time zone" value={f.tz} onChange={(tz) => set({ tz })} placeholder="America/New_York" plain />
          <Hint>The zone the time is read in. It starts as this device&apos;s.</Hint>
        </>
      )}
      <Field testID="schedule-words" label="What it says" value={f.words} onChange={(words) => set({ words })} placeholder="What its agent is to do when it fires." max={MAX_SCHEDULE_WORDS} lines={3} />
      {problem && <View style={{ paddingHorizontal: 14 }}><Problem>{problem}</Problem></View>}
      <Button testID="schedule-done" label="Done" onPress={done} />
      {onRemove && <Row testID="schedule-remove" icon="delete" destructive label="Remove this schedule" onPress={onRemove} />}
      <Button testID="schedule-cancel" quiet label="Cancel" onPress={onCancel} />
      <Hint>Done keeps it on this screen; Save, below, writes it with the profile.</Hint>
    </View>
  );
}

/**
 * The schedules of a profile's draft. `ran` is the profile as last read, for when each last ran:
 * only an agent's konnect says that, so it is never part of the draft. `now` is for tests.
 */
export function SchedulesSection({ team, profile, schedules, ran, onChange, now }: {
  team: string | undefined; profile: string; schedules: ProfileSchedule[]; ran: readonly ProfileSchedule[]; onChange: (next: ProfileSchedule[]) => void; now?: Date;
}) {
  const hosts = useHosts(team);
  // A schedule's name while it is open, '' for a new one, nothing while none is.
  const [open, setOpen] = useState<string>();
  const at = now ?? new Date();
  const editing = open === undefined ? undefined : open === '' ? newForm() : schedules.find((s) => s.name === open);
  const done = (s: ProfileSchedule) => {
    onChange(open ? schedules.map((x) => (x.name === open ? s : x)) : [...schedules, s]);
    setOpen(undefined);
  };
  return (
    <Section title="Schedules">
      <Hint>Times at which its agent is told to do something, in the words you give. {SCHEDULE_COST}</Hint>
      <Hint>{machineSays(profile, hosts.data)}</Hint>
      {schedules.length === 0 && <Hint>No schedules yet.</Hint>}
      {schedules.map((s) => {
        const last = ran.find((r) => r.name === s.name)?.last_run;
        const timed = { ...s, last_run: last };
        return (
          <View key={s.name}>
            <Row testID={`schedule-${s.name}`} icon="history" label={s.name} detail={whenOf(s)} chevron onPress={() => setOpen(s.name)} />
            <Hint>{s.words}</Hint>
            <Hint>{`${nextOf(timed, at).says} ${lastOf(timed, at)}`}</Hint>
          </View>
        );
      })}
      {editing && (
        <ScheduleEditor key={open} form={'kind' in editing ? editing : formOf(editing)} others={schedules.filter((s) => s.name !== open).map((s) => s.name)}
          onDone={done} onCancel={() => setOpen(undefined)} onRemove={open ? () => { onChange(schedules.filter((s) => s.name !== open)); setOpen(undefined); } : undefined} />
      )}
      {!editing && schedules.length < MAX_SCHEDULES && <Row testID="schedule-add" icon="add" label="Add a schedule" onPress={() => setOpen('')} />}
      {!editing && schedules.length >= MAX_SCHEDULES && <Hint>A profile holds at most {MAX_SCHEDULES} schedules.</Hint>}
    </Section>
  );
}

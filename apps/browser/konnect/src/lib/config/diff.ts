/**
 * What changed between two versions (the version's page): a text's lines, kept, taken out or put
 * in, with only a few unchanged ones around each change; and a profile's other settings, each that
 * differs with what it was and what it is.
 */
import { HARNESS_NAMES, HARNESSES, type ConfigVersion } from '@konjir/types';
import { ACT_FOR_CHOICES, actForShown, LEVEL_CHOICES, mcpSettings, mcpWhat, SETTINGS } from '../agent-config.ts';
import { whenSaid } from './schedules.ts';

export interface Line { kind: 'same' | 'in' | 'out' | 'gap'; text: string }

/** Past this many pairs of lines the whole text is shown as replaced, rather than the page held up. */
const MOST = 4_000_000;

/** The lines of `after` against `before`'s, by their longest run in common. */
export function lineDiff(before: string, after: string): Line[] {
  const all = before === '' ? [] : before.split('\n'), next = after === '' ? [] : after.split('\n');
  // What both start and end with needs no looking for, which leaves little to compare in most changes.
  let head = 0, tail = 0;
  while (head < all.length && head < next.length && all[head] === next[head]) head++;
  while (tail < all.length - head && tail < next.length - head && all[all.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const same = (lines: string[]) => lines.map((text): Line => ({ kind: 'same', text }));
  return [...same(all.slice(0, head)), ...between(all.slice(head, all.length - tail), next.slice(head, next.length - tail)), ...same(all.slice(all.length - tail))];
}
function between(a: string[], b: string[]): Line[] {
  if (a.length * b.length > MOST) return [...a.map((text): Line => ({ kind: 'out', text })), ...b.map((text): Line => ({ kind: 'in', text }))];
  const w = b.length + 1;
  const len = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  }
  const out: Line[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push({ kind: 'same', text: a[i]! }); i++; j++; }
    else if (i < a.length && (j >= b.length || len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) out.push({ kind: 'out', text: a[i++]! });
    else out.push({ kind: 'in', text: b[j++]! });
  }
  return out;
}

/** The same with each long run of unchanged lines cut to `around` on either side of a change. */
export function folded(lines: readonly Line[], around = 2): Line[] {
  const near = lines.map(() => false);
  lines.forEach((l, i) => { if (l.kind !== 'same') for (let k = Math.max(0, i - around); k <= Math.min(lines.length - 1, i + around); k++) near[k] = true; });
  const out: Line[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (near[i]) { out.push(lines[i]!); continue; }
    let n = 0;
    while (i < lines.length && !near[i]) { n++; i++; }
    i--;
    out.push({ kind: 'gap', text: `${n} unchanged ${n === 1 ? 'line' : 'lines'}` });
  }
  return out;
}

type Content = NonNullable<ConfigVersion['content']>;
/** One thing that changed: its name, and its lines. */
export interface Change { name: string; lines: Line[] }

/** What a version holds, each part by its name, as lines. */
function partsOf(c: Content | undefined): [string, string][] {
  if (!c) return [];
  if ('text' in c) return [['Summary', c.summary], ['Note', c.text]];
  return [
    [SETTINGS.purpose.name, c.purpose],
    [SETTINGS.instructions.name, c.instructions],
    [SETTINGS.reminder.name, c.reminder ?? ''],
    [SETTINGS.schedules.name, (c.schedules ?? []).map((s) => `${s.name}: ${whenSaid(s)}: ${s.words}`).join('\n')],
    [SETTINGS.act_for.name, [ACT_FOR_CHOICES.find((x) => x.value === actForShown(c.act_for))?.label ?? '', ...c.directed_by.map((n) => `My agent ${n}`)].join('\n')],
    [SETTINGS.permissions.name, LEVEL_CHOICES.find((x) => x.value === (c.permissions?.level ?? 'ask'))?.label ?? ''],
    [SETTINGS.wake_on.name, c.wake_on.map((n) => `#${n}`).join('\n')],
    [SETTINGS.models.name, HARNESSES.flatMap((h) => (c.models?.[h] ? [`${HARNESS_NAMES[h]}: ${c.models[h]}`] : [])).join('\n')],
    [SETTINGS.mcp.name, (c.mcp ?? []).flatMap((s) => [`${s.name}: ${mcpWhat(s)}${s.unasked ? ', its tools used without asking' : ''}`, ...mcpSettings(s).map((l) => `  ${l}`)]).join('\n')],
  ];
}

/** What `after` changed of `before`, each part that differs, in the order its page has them. */
export function changesBetween(before: Content, after: Content): Change[] {
  const was = new Map(partsOf(before));
  return partsOf(after).filter(([name, text]) => (was.get(name) ?? '') !== text).map(([name, text]) => ({ name, lines: folded(lineDiff(was.get(name) ?? '', text)) }));
}

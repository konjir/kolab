// What a profile starts from, what it becomes in each harness, and what changed between two of its versions.
import { expect, test } from 'vitest';
import type { AgentProfile } from '@konjir/types';
import { changesOf, draftOf, draftProblem } from '#lib/agent-config.ts';
import { changesBetween, folded, lineDiff } from '#lib/config/diff.ts';
import { fitsOf, needsOnMachine } from '#lib/config/harness-fit.ts';
import { formOf, scheduleProblem } from '#lib/config/schedules.ts';
import { copyOf, freeName, STARTING_POINTS } from '#lib/config/starting-points.ts';

const PROFILE: AgentProfile = {
  name: 'reviewer', purpose: 'Reviews', instructions: 'Be kind.\nBe brief.', reminder: 'Never push.', act_for: 'team', directed_by: ['kj'], wake_on: ['general'], permissions: { level: 'edits' },
  schedules: [{ name: 'morning', cron: '0 9 * * 1-5', tz: 'UTC', words: 'Look.', last_run: '2026-12-09T10:00:00Z' }],
  mcp: [{ name: 'files', command: 'npx', env: { ROOT: '${HOME}' }, unasked: false }, { name: 'github', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' }, unasked: true }],
  models: { claude: 'opus' }, version: 2, updated_by: 'ann', updated_at: '2026-12-09T10:00:00Z',
};
const content = (over: Partial<AgentProfile> = {}) => { const { name: _, version: _v, updated_by: _b, updated_at: _a, ...c } = { ...PROFILE, ...over }; return c; };

test('every starting point is a profile the service takes, none at All, and none taking work from others', () => {
  for (const s of STARTING_POINTS) {
    const d = draftOf({ ...PROFILE, act_for: null, directed_by: [], wake_on: [], schedules: [], mcp: [], models: {}, ...s.changes() } as AgentProfile);
    expect(draftProblem(d)).toBeUndefined();
    expect(['ask', 'edits']).toContain(d.level);
    expect(d.act_for).toBeNull();
    for (const x of d.schedules) expect(scheduleProblem(formOf(x), [])).toBeUndefined();
  }
});

test('a copy has all of it but when its schedules last ran, under a free name', () => {
  expect(copyOf(PROFILE)).toEqual(content({ schedules: [{ name: 'morning', cron: '0 9 * * 1-5', tz: 'UTC', words: 'Look.' }] }));
  expect(freeName('reviewer', [])).toBe('reviewer');
  expect(freeName('reviewer', ['reviewer', 'reviewer-2'])).toBe('reviewer-3');
  expect(freeName('reviewer-2', ['reviewer', 'reviewer-2'])).toBe('reviewer-3');
  expect(freeName('a'.repeat(24), ['a'.repeat(24)])).toBe(`${'a'.repeat(22)}-2`);
});

test('schedules are saved whole, and only when one changed: when one last ran is no change', () => {
  const read = draftOf(PROFILE);
  expect(read.schedules).toEqual([{ name: 'morning', cron: '0 9 * * 1-5', tz: 'UTC', words: 'Look.' }]);
  expect(changesOf(read, draftOf({ ...PROFILE, schedules: [{ ...PROFILE.schedules[0]!, last_run: '2026-12-10T10:00:00Z' }] }))).toEqual({});
  expect(changesOf(read, { ...read, schedules: [] })).toEqual({ schedules: [] });
});

test('each harness has its model, its level in its own terms, and the servers it starts with', () => {
  const [claude, codex, opencode] = fitsOf(draftOf(PROFILE));
  expect(claude).toMatchObject({ name: 'Claude Code', model: 'opus', servers: ['files', 'github'], without: [] });
  expect(codex).toMatchObject({ servers: ['github'], without: [{ name: 'files', why: expect.stringContaining('ROOT is set from HOME') }] });
  expect(codex!.model).toBeUndefined();
  expect(codex!.level).toMatch(/in its folder/);
  expect(opencode).toMatchObject({ servers: ['files', 'github'], without: [] });
  expect(needsOnMachine(PROFILE.mcp)).toEqual([{ name: 'GITHUB_TOKEN', servers: ['github'] }, { name: 'HOME', servers: ['files'] }]);
});

test('a variable in a command is filled in by Claude Code alone, and a copy is made of a profile an older service kept', () => {
  const d = draftOf({ ...PROFILE, mcp: [{ name: 'home', command: '${HOME}/bin/x', unasked: false }, { name: 'arg', command: 'x', args: ['--root=${HOME}'], unasked: false }] });
  expect(fitsOf(d).map((f) => f.unfilled)).toEqual([[], ['home', 'arg'], ['home', 'arg']]);
  expect(copyOf({ ...PROFILE, schedules: undefined } as unknown as AgentProfile).schedules).toEqual([]);
});

test('a text\'s changes are its lines, with a few unchanged around them', () => {
  expect(lineDiff('a\nb\nc', 'a\nB\nc').map((l) => l.kind + l.text)).toEqual(['samea', 'outb', 'inB', 'samec']);
  expect(lineDiff('', 'a')).toEqual([{ kind: 'in', text: 'a' }]);
  expect(lineDiff('a', 'a')).toEqual([{ kind: 'same', text: 'a' }]);
  const many = Array.from({ length: 5000 }, (_, i) => `${i % 7}`);
  expect(lineDiff(many.join('\n'), many.with(2500, 'new').join('\n')).filter((l) => l.kind !== 'same')).toEqual([{ kind: 'out', text: many[2500] }, { kind: 'in', text: 'new' }]);
  const long = Array.from({ length: 10 }, (_, i) => `l${i}`);
  expect(folded(lineDiff(long.join('\n'), [...long, 'end'].join('\n'))).map((l) => l.text)).toEqual(['8 unchanged lines', 'l8', 'l9', 'end']);
});

test('two versions differ in the parts that changed, by the names their page gives them', () => {
  expect(changesBetween(content(), content())).toEqual([]);
  const after = content({ instructions: 'Be kind.\nBe thorough.', permissions: { level: 'ask' }, models: {} });
  expect(changesBetween(content(), after)).toEqual([
    { name: 'Instructions', lines: [{ kind: 'same', text: 'Be kind.' }, { kind: 'out', text: 'Be brief.' }, { kind: 'in', text: 'Be thorough.' }] },
    { name: 'Permissions', lines: [{ kind: 'out', text: 'Edits' }, { kind: 'in', text: 'Ask' }] },
    { name: 'Model', lines: [{ kind: 'out', text: 'Claude Code: opus' }] },
  ]);
  expect(changesBetween({ summary: 'a', text: 'x' }, { summary: 'a', text: 'y' }).map((c) => c.name)).toEqual(['Note']);
});

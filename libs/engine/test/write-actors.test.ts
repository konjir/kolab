// Every write records who made it (W2.20, D70). konnect's public methods that write are read from
// its source and held to WRITE_ACTORS, which says where each records its actor, and the SQL each
// can reach is checked to write that place; the database refuses a row, or a change of access,
// that names no one (migration 0024); and each new place is filled, by the session's actor, the
// person signing in, the admin, or konnect, as the write was made.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { ADMIN_DOER, AUDIT_ACTIONS } from '@konjir/types';
import { Konnect, NO_ACTOR_REASONS, SYSTEM_ACTOR, SYSTEM_WRITES, WRITE_ACTORS, sessionKey } from '../src/index.js';
import { openKonnect, people, rejection, TEST_TEAM, TestKonnect } from '../src/testing.js';

/**
 * A write in SQL: an insert, an update (of a table named plainly, schema-qualified, quoted or by a
 * template), a delete, a merge or a truncate. What it can't see: SQL built from pieces it doesn't
 * spell out, and writes made inside a database function that server calls (the database's own
 * triggers back those up for the actor columns and the access tables).
 */
const WRITE = /\b(insert\s+into|delete\s+from|update\s+(?:only\s+)?(?:[\w."]+|\$\{[^}]+\})(?:\s+(?:as\s+)?\w+)?\s+set|merge\s+into\s+(?:[\w."]+|\$\{[^}]+\})(?:\s+(?:as\s+)?\w+)?\s+using|truncate\s+(?:table\s+)?(?:only\s+)?(?:[\w."]+|\$\{[^}]+\}))\b/i;

const KONNECT_TS = new URL('../src/konnect.ts', import.meta.url);

/**
 * konnect.ts (or `src`, a variant of it), read as units: konnect's methods, by their header two spaces
 * in, in the class konnect, as `this.<name>`; and the module's functions and arrow functions
 * (`const name = (async)? (...) =>`), at the top level, by their name. Each with its body, and the
 * units it calls or passes by reference (`this.<method>` with or without a call, or a top-level
 * unit's name called or passed as an argument), other than SYSTEM_WRITES. It reads the source's shape, not its meaning: a unit
 * reached only through a variable, a computed name or another module is not followed.
 */
function units(src = readFileSync(KONNECT_TS, 'utf8')) {
  const lines = src.split('\n');
  const start = lines.findIndex((l) => /^export class Konnect\b/.test(l));
  let end = start + 1;
  while (!/^}/.test(lines[end])) end++;
  type Unit = { name: string; method: boolean; private: boolean; body: string[] };
  const all = new Map<string, Unit>();
  const header = /^ {2}(?:(?:private|protected|public|static|readonly|async|override)\s+)*([A-Za-z_]\w*)\s*(?:<[^(]*>)?\(/;
  let cur: Unit | undefined;
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(header);
    if (m) all.set(`this.${m[1]}`, cur = { name: m[1], method: true, private: /^\s+(private|protected)\b/.test(lines[i]), body: [] });
    cur?.body.push(lines[i]);
  }
  cur = undefined;
  for (let i = 0; i < lines.length; i++) {
    if (i >= start && i <= end) { cur = undefined; continue; }
    const m = lines[i].match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)/)
      ?? lines[i].match(/^(?:export\s+)?const\s+([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_]\w*\s*=>)/);
    if (m) { all.set(m[1], cur = { name: m[1], method: false, private: false, body: [lines[i]] }); continue; }
    if (/^(export |const |let |interface |type |class |\/\*\*)/.test(lines[i])) cur = undefined;
    cur?.body.push(lines[i]);
  }
  const stop = new Set(SYSTEM_WRITES.map((n) => `this.${n}`));
  const calls = new Map([...all].map(([k, u]) => {
    // Comments name units too; only code calls or passes them.
    const b = u.body.filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).map((l) => l.replace(/\s\/\/\s.*$/, '')).join('\n');
    // A method, called or passed (`this.x(...)`, `this.x`); a top-level unit, called (`x(`) or passed as an argument (`(x,` `, x)`).
    const named = [...b.matchAll(/this\.(\w+)\b/g)].map((m) => `this.${m[1]}`)
      .concat([...b.matchAll(/(?<![.\w])([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]))
      .concat([...b.matchAll(/[(,]\s*([A-Za-z_]\w*)\s*(?=[,)])/g)].map((m) => m[1]));
    return [k, [...new Set(named)].filter((c) => all.has(c) && c !== k && !stop.has(c))];
  }));
  /** The SQL, and the rest of the bodies, of `k` and of every unit it reaches. */
  const reach = (k: string, seen = new Set<string>()): string[] => {
    if (seen.has(k)) return [];
    seen.add(k);
    return [all.get(k)!.body.join('\n'), ...calls.get(k)!.flatMap((c) => reach(c, seen))];
  };
  return { all, reach, lines: lines.slice(start, end) };
}

/** konnect's public methods that write, in `src` (konnect.ts by default): whose reachable bodies (units().reach) write SQL. */
function writingMethods(src?: string): string[] {
  const { all, reach } = units(src);
  if (src === undefined) expect(all.has('this.sendMessage') && all.has('insertSession') && all.has('audit')).toBe(true);   // the reading works
  return [...all].filter(([k, u]) => u.method && !u.private && u.name !== 'constructor' && reach(k).some((b) => WRITE.test(b))).map(([, u]) => u.name).sort();
}

/** Whether SQL in `bodies` writes `place`: inserts into its table naming the column, sets it in an update, or audits the action. */
function writesPlace(bodies: string[], place: string): boolean {
  const text = bodies.join('\n');
  if (place.startsWith('audit_event:')) {
    const action = place.slice('audit_event:'.length).replace('.', '\\.');
    return new RegExp(`(?<![.\\w])audit\\([^;]*?'${action}'`).test(text);
  }
  const [table, column] = place.split('.');
  const named = `(?:only\\s+)?(?:"?public"?\\.)?"?${table}"?`;
  const inserts = [...text.matchAll(new RegExp(`insert\\s+into\\s+${named}\\s*\\(([^)]*)\\)`, 'gi'))].some((m) => new RegExp(`\\b${column}\\b`).test(m[1]));
  const updates = [...text.matchAll(new RegExp(`update\\s+${named}(?:\\s+(?:as\\s+)?[a-z]+)?\\s+set\\b([\\s\\S]*?)(?:\\bwhere\\b|\\breturning\\b|\\bfrom\\b|\`)`, 'gi'))]
    .some((m) => new RegExp(`(?:^|[\\s,.])${column}\\s*=`).test(m[1]));
  return inserts || updates;
}

/** The methods allowed to record no one, and why: a new one is a change here too (W2.20). */
const NO_ACTOR = {
  system: ['drainOutbox', 'listen', 'open', 'startWorker', 'webPushVapid'],
  unsigned: ['abandonAuthorization', 'beginAuthorization', 'declineAuthorization', 'oauthClient', 'pruneClients', 'registerClient', 'restartIdentification'],
};

test('every public method of konnect that writes says where it records who made the write, and none is listed that no longer writes', () => {
  expect(writingMethods()).toStrictEqual(Object.keys(WRITE_ACTORS).sort());
  // The helpers whose writes are konnect's own are still there to be skipped.
  const src = readFileSync(new URL('../src/konnect.ts', import.meta.url), 'utf8');
  for (const name of SYSTEM_WRITES) expect([name, new RegExp(`private async ${name}\\(`).test(src)]).toStrictEqual([name, true]);
});

test('only the methods listed here record no one, each for one of the reasons NO_ACTOR_REASONS names', () => {
  for (const kind of ['system', 'unsigned'] as const) {
    const listed = Object.entries(WRITE_ACTORS).filter(([, how]) => kind in how);
    expect(listed.map(([m]) => m).sort()).toStrictEqual(NO_ACTOR[kind]);
    for (const [method, how] of listed) {
      const reason = (how as Record<string, string>)[kind];
      expect([method, reason, reason in NO_ACTOR_REASONS[kind]]).toStrictEqual([method, reason, true]);
    }
  }
});

test('each place WRITE_ACTORS names is a column of the schema, or an action of the audit log, and the SQL its method reaches writes it', async () => {
  const konnect = await openKonnect();
  const columns = new Set((await konnect.db.query<{ c: string }>(
    `select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public'`)).rows.map((r) => r.c));
  const { reach } = units();
  for (const [method, how] of Object.entries(WRITE_ACTORS)) {
    if (!('recorded' in how)) continue;
    expect([method, how.recorded.length > 0]).toStrictEqual([method, true]);
    const bodies = reach(`this.${method}`);
    for (const place of how.recorded) {
      const known = place.startsWith('audit_event:') ? (AUDIT_ACTIONS as readonly string[]).includes(place.slice('audit_event:'.length)) : columns.has(place);
      expect([method, place, known, writesPlace(bodies, place)]).toStrictEqual([method, place, true, true]);
    }
  }
  // The check can fail: a method that writes none of a place isn't taken as writing it.
  expect(writesPlace(reach('this.sendMessage'), 'audit_event:grant.set')).toBe(false);
  expect(writesPlace(reach('this.linkIdentity'), 'session.opened_by')).toBe(false);
});

test('no SQL write is outside konnect.ts, where the scan reads it; no production code uses TestKonnect or subclasses konnect; and konnect has no method the scan would miss', () => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  // Each project's own tests, end-to-end tests and dev scripts, at its root, and the migrations.
  const skipped = /^(apps|libs)\/[^/]+\/(test|e2e|scripts)$|^libs\/db\/src\/migrations$/;
  const sources = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    const rel = p.slice(repo.length);
    if (['node_modules', 'dist', '.svelte-kit', 'build'].includes(f) || skipped.test(rel)) return [];
    return statSync(p).isDirectory() ? sources(p) : /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(f) ? [p] : [];
  });
  const files = ['apps', 'libs'].flatMap((d) => sources(join(repo, d))).map((p) => ({ path: p.slice(repo.length), text: readFileSync(p, 'utf8') }));
  // The migration runner writes only its own bookkeeping. A module beside the engine (Lee, 2026-12-16:
  // konnect is forked and changed, so its features are modules of their own) writes its own tables
  // alone, each named here, whose rows record who wrote them (made_by, deleted_by and the like) with
  // what they did in the audit log (Konnect.recordAudit); konnect.ts writes everything else.
  const MODULE_TABLES: Record<string, string[]> = {
    'libs/engine/src/settings.ts': ['installation_setting'],
    'libs/artifacts/src/artifacts.ts': ['artifact', 'artifact_version', 'artifact_purge'],
    'libs/uploads/src/uploads.ts': ['upload', 'upload_purge'],
    'libs/pins/src/pins.ts': ['pin'],
  };
  expect(files.filter((f) => WRITE.test(f.text)).map((f) => f.path).sort())
    .toStrictEqual(['libs/db/src/migrate.ts', 'libs/engine/src/konnect.ts', ...Object.keys(MODULE_TABLES)].sort());
  for (const [path, tables] of Object.entries(MODULE_TABLES)) {
    const text = files.find((f) => f.path === path)!.text;
    const written = [...text.matchAll(/\b(?:insert\s+into|delete\s+from|update|merge\s+into|truncate(?:\s+table)?)\s+(?:only\s+)?([\w."]+|\$\{[^}]+\})(?=\s*(?:\(|set\b|where\b|values\b|using\b|as\b|\w+\s+set\b|`|$))/gim)]
      .map((m) => m[1].replace(/^public\./, '').replace(/"/g, ''));
    expect([path, [...new Set(written)].filter((t) => !tables.includes(t))]).toStrictEqual([path, []]);
  }
  // TestKonnect acts as the admin token when a write names no one: only tests and scripts may use it,
  // and nothing else may give konnect defaults of its own by extending it.
  expect(files.filter((f) => /['"]@konjir\/engine\/testing['"]|['"][./]*testing(\.js)?['"]/.test(f.text)).map((f) => f.path)
    .filter((p) => p !== 'libs/engine/src/testing.ts')).toStrictEqual([]);
  expect(files.filter((f) => /\bextends\s+Konnect\b/.test(f.text)).map((f) => f.path)).toStrictEqual(['libs/engine/src/testing.ts']);
  // A method written as a property, `name = async (...) =>`, has no header the scan finds.
  expect(units().lines.filter((l) => /^ {2}(?:(?:private|protected|public|readonly|static)\s+)*\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/.test(l))).toStrictEqual([]);
});

test('the scan finds a write through a top-level helper, a schema-qualified or template table, a merge or truncate, or a method passed by reference', () => {
  const src = readFileSync(KONNECT_TS, 'utf8');
  const probes: Record<string, { method: string; helper?: string }> = {
    probeHelper: { method: `  async probeHelper() { await sneaky(this.db); }`, helper: `const sneaky = async (q: Q) => q.query(\`delete from node where id = 'x'\`);` },
    probeQualified: { method: `  async probeQualified() { await this.db.query(\`update public.node set title = 'x' where id = 'x'\`); }` },
    probeTemplate: { method: `  async probeTemplate(t: string) { await this.db.query(\`update \${t} set title = 'x'\`); }` },
    probeMerge: { method: `  async probeMerge() { await this.db.query(\`merge into node n using node m on n.id = m.id when matched then do nothing\`); }` },
    probeTruncate: { method: `  async probeTruncate() { await this.db.query(\`truncate outbox\`); }` },
    probeReference: { method: `  async probeReference() { await this.inTransaction(this.probeWrites); }\n  private async probeWrites(tx: Q) { await tx.query(\`delete from node where id = 'x'\`); }` },
  };
  const base = writingMethods();
  for (const [name, p] of Object.entries(probes)) {
    const at = src.indexOf('\n  // ---- actors and sessions');
    expect(at).toBeGreaterThan(0);
    const probed = (p.helper ? `${p.helper}\n` : '') + src.slice(0, at) + `\n${p.method}\n` + src.slice(at);
    expect([name, writingMethods(probed)]).toStrictEqual([name, [...base, name].sort()]);
  }
});

test('the database refuses a row that names no one, and a session ended without saying by whom', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice');
  const s = await konnect.openSession('alice');
  const nobody = /must name who made this write/;
  expect(await rejection(konnect.db.query(`insert into account(id, kind, name) values ('zed', 'user', 'Zed')`))).toMatch(nobody);
  expect(await rejection(konnect.db.query(`insert into team(id, owner_id, title) values ('k2', 'test-org', 'K')`))).toMatch(nobody);
  expect(await rejection(konnect.db.query(`insert into org_team(id, org_id, name) values ('test-org/t', 'test-org', 't')`))).toMatch(nobody);
  expect(await rejection(konnect.db.query(`update session set ended_at = now() where id = $1`, [sessionKey(s)]))).toMatch(nobody);
  // Nor one that names someone blank.
  expect(await rejection(konnect.db.query(`insert into org_team(id, org_id, name, created_by) values ('test-org/t', 'test-org', 't', '  ')`))).toMatch(nobody);
  // No actor or account may be called admin, system or kolab, in any case: they name the admin token and konnect, now and before 0070.
  expect(await rejection(konnect.addActor('Admin'))).toMatch(/"admin" is reserved/);
  expect(await rejection(konnect.addActor('KOLAB'))).toMatch(/"kolab" is reserved/);
  expect(await rejection(konnect.addOrganization('Admin'))).toMatch(/TenancyError: "admin" is reserved/);
  expect(await rejection(konnect.addOrganization('Kolab'))).toMatch(/TenancyError: "kolab" is reserved/);
  expect(await rejection(konnect.addActor('System'))).toMatch(/"system" is reserved/);
  expect(await rejection(konnect.addOrganization('system'))).toMatch(/TenancyError: "system" is reserved/);
  expect(await rejection(konnect.db.query(`insert into actor(id, name, kind, created_by) values ('SYSTEM', 'x', 'person', 'admin')`))).toMatch(/actor_not_doer/);
  expect(await rejection(konnect.db.query(`insert into actor(id, name, kind, created_by) values ('admin', 'x', 'person', 'admin')`))).toMatch(/actor_not_doer/);
  expect(await rejection(konnect.db.query(`insert into account(id, kind, name, created_by) values ('Kolab', 'organization', 'x', 'admin')`))).toMatch(/account_not_doer/);
  expect(await rejection(konnect.db.query(`insert into account(id, kind, name, created_by) values ('System', 'organization', 'x', 'admin')`))).toMatch(/account_not_doer/);
});

test('konnect makes every caller name who made its write: none is taken as the admin or as konnect, and a blank name is no one', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob']);
  const audited = async () => (await konnect.db.query<{ n: number }>(`select count(*)::int as n from audit_event`)).rows[0].n;
  const before = await audited();
  // konnect itself, as a server or a script calls it, with no `by` (TestKonnect fills one in for tests).
  const bare = Konnect.prototype as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const nobody = /a write must name who made it/;
  for (const [name, args] of [
    ['addActor', ['cy', {}]], ['addOrganization', ['acme', {}]], ['createTeam', ['k2', { owner: 'test-org' }]], ['openSession', ['bob', 'engineer', {}]],
    ['endSession', [{ actor: 'alice' }, {}]], ['linkIdentity', ['bob', { provider: 'github', subject: '9' }, {}]], ['addMember', ['test-org', 'bob', 'member', {}]],
    ['removeMember', ['test-org', 'bob', {}]], ['addOrgTeam', ['test-org', 'ops', {}]], ['addOrgTeamMember', ['test-org/ops', 'bob', {}]],
    ['removeOrgTeamMember', ['test-org/ops', 'bob', {}]], ['grant', [TEST_TEAM, 'bob', 'read', {}]], ['revoke', [TEST_TEAM, 'bob', {}]],
    ['archive', [{ actor: 'bob' }, {}]], ['unarchive', [{ actor: 'bob' }, {}]], ['retryOutboxJob', ['01JOB', {}]],
  ] as const) {
    expect([name, await rejection(bare[name].call(konnect, ...args))]).toStrictEqual([name, expect.stringMatching(nobody)]);
    expect([name, await rejection(bare[name].call(konnect, ...(args as readonly unknown[]).slice(0, -1), { by: ' ' }))])
      .toStrictEqual([name, expect.stringMatching(nobody)]);
  }
  // Nothing was written.
  expect(await audited()).toBe(before);
  expect(await konnect.listActors()).not.toContainEqual(expect.objectContaining({ id: 'cy' }));
});

test('the database refuses a change of access whose transaction adds no audit row for it', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob']);
  await konnect.addMember('test-org', 'alice');
  await konnect.addOrgTeam('test-org', 'ops');
  const unaudited = /a change of access to \S+ must be recorded in the audit log/;
  for (const sql of [
    `update team_grant set level = 'read' where user_id = 'bob'`,
    `delete from team_grant where user_id = 'bob'`,
    `insert into team_grant(team_id, org_team_id, level) values ('${TEST_TEAM}', 'test-org/ops', 'read')`,
    `update org_member set role = 'owner' where user_id = 'alice'`,
    `delete from org_member where user_id = 'alice'`,
    `insert into org_team_member(org_team_id, user_id) values ('test-org/ops', 'alice')`,
  ]) expect([sql, await rejection(konnect.db.query(sql))]).toStrictEqual([sql, expect.stringMatching(unaudited)]);
  // An audit row for someone else, or another team, or another kind of change, doesn't do.
  for (const [action, teamId, subject] of [['grant.set', TEST_TEAM, 'alice'], ['member.set', null, 'bob'], ['grant.set', null, 'bob']] as const) {
    expect(await rejection(konnect.db.transaction(async (tx) => {
      await tx.query(`insert into audit_event(action, team_id, subject, done_by) values ($1, $2, $3, 'ada')`, [action, teamId, subject]);
      await tx.query(`update team_grant set level = 'read' where user_id = 'bob'`);
    }))).toMatch(unaudited);
  }
  // The record must be of that operation, in that organization or team, and an update needs one for its old row too.
  const recorded = async (audits: [string, string | null, string, Record<string, unknown> | null][], sql: string) => rejection(konnect.db.transaction(async (tx) => {
    for (const [action, k, subject, detail] of audits) {
      await tx.query(`insert into audit_event(action, team_id, subject, detail, done_by) values ($1, $2, $3, $4, 'ada')`, [action, k, subject, detail && JSON.stringify(detail)]);
    }
    await tx.query(sql);
  }));
  await konnect.addOrganization('orgb');
  await konnect.addOrgTeam('orgb', 'ops');
  await konnect.addMember('orgb', 'alice');
  expect(await recorded([['grant.set', TEST_TEAM, 'bob', null]], `delete from team_grant where user_id = 'bob'`)).toMatch(unaudited);
  expect(await recorded([['grant.removed', TEST_TEAM, 'bob', null]], `update team_grant set level = 'read' where user_id = 'bob'`)).toMatch(unaudited);
  expect(await recorded([['member.removed', null, 'bob', { org: 'test-org' }]], `insert into org_member(org_id, user_id) values ('test-org', 'bob')`)).toMatch(unaudited);
  expect(await recorded([['member.set', null, 'bob', { org: 'test-org' }]], `insert into org_member(org_id, user_id) values ('orgb', 'bob')`)).toMatch(unaudited);
  expect(await recorded([['team_member.added', null, 'alice', { team: 'test-org/ops' }]], `insert into org_team_member(org_team_id, user_id) values ('orgb/ops', 'alice')`)).toMatch(unaudited);
  await konnect.addActor('cy');
  expect(await recorded([['grant.set', TEST_TEAM, 'cy', null]], `update team_grant set user_id = 'cy' where user_id = 'bob'`)).toMatch(unaudited);
  // The change and its record, in one transaction, in either order, commit.
  await konnect.db.transaction(async (tx) => {
    await tx.query(`update team_grant set level = 'read' where user_id = 'bob'`);
    await tx.query(`insert into audit_event(action, team_id, subject, done_by) values ('grant.set', $1, 'bob', 'ada')`, [TEST_TEAM]);
  });
  expect((await konnect.access('bob', TEST_TEAM)).level).toBe('read');
});

/** A person holding Admin in the test team, with a session there. */
async function adminSession(konnect: TestKonnect) {
  if (!(await konnect.listActors()).some((a) => a.id === 'ada')) {
    await konnect.addActor('ada');
    await konnect.grant(TEST_TEAM, 'ada', 'admin');
  }
  return konnect.openSession('ada');
}

const row = async (konnect: TestKonnect, sql: string, params: unknown[] = []) => (await konnect.db.query<Record<string, unknown>>(sql, params)).rows[0];

/** A grant removed by hand, as if by someone with the database's own login: recorded, since the database requires it. */
async function outsideTeamsVerbs(konnect: TestKonnect, sql: string, subject: string) {
  await konnect.db.transaction(async (tx) => {
    await tx.query(sql);
    await tx.query(`insert into audit_event(action, team_id, subject, done_by) values ('grant.removed', $1, $2, 'test')`, [TEST_TEAM, subject]);
  });
}

test('accounts, actors, teams, teams, identities and sessions record who made them: the admin, the person signing up, or the owner', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob']);
  expect(await row(konnect, `select created_by from account where id = 'test-org'`)).toStrictEqual({ created_by: ADMIN_DOER });
  expect(await row(konnect, `select a.created_by as actor, o.created_by as account from actor a join account o on o.id = a.id where a.id = 'alice'`)).toStrictEqual({ actor: ADMIN_DOER, account: ADMIN_DOER });
  expect(await row(konnect, `select created_by from team where id = $1`, [TEST_TEAM])).toStrictEqual({ created_by: ADMIN_DOER });
  // An admin who is a person (W2.22) passes who they are.
  await konnect.addOrgTeam('test-org', 'ops', { by: 'alice' });
  expect(await row(konnect, `select created_by from org_team where id = 'test-org/ops'`)).toStrictEqual({ created_by: 'alice' });
  await konnect.linkIdentity('alice', { provider: 'github', subject: '7' });
  expect(await row(konnect, `select linked_by from identity where actor_id = 'alice'`)).toStrictEqual({ linked_by: ADMIN_DOER });

  // A person signing up makes themselves, and the agents and team they make are theirs.
  const { actor: lee } = await konnect.signInWith({ provider: 'github', subject: '42', login: 'leen' });
  expect(await row(konnect, `select a.created_by as actor, o.created_by as account, i.linked_by from actor a join account o on o.id = a.id join identity i on i.actor_id = a.id where a.id = $1`, [lee]))
    .toStrictEqual({ actor: lee, account: lee, linked_by: lee });
  const agent = await konnect.addOwnAgent(lee, 'cli');
  expect(await row(konnect, `select created_by from actor where id = $1`, [agent])).toStrictEqual({ created_by: lee });
  await konnect.makeOwnTeam(lee, 'leens', 'Lee\'s');
  expect(await row(konnect, `select created_by from team where id = 'leens'`)).toStrictEqual({ created_by: lee });

  // Sessions: opened by the admin; ended by their own actor signing out, or by the admin.
  const a = await konnect.openSession('alice');
  const b = await konnect.openSession('bob');
  expect(await row(konnect, `select opened_by, ended_by from session where id = $1`, [sessionKey(a)])).toStrictEqual({ opened_by: ADMIN_DOER, ended_by: null });
  await konnect.endSession(a);
  await konnect.endSession({ actor: 'bob' }, { by: ADMIN_DOER });
  expect(await row(konnect, `select ended_by from session where id = $1`, [sessionKey(a)])).toStrictEqual({ ended_by: 'alice' });
  expect(await row(konnect, `select ended_by from session where id = $1`, [sessionKey(b)])).toStrictEqual({ ended_by: ADMIN_DOER });
  // Switching team or role: the person ends the old one and opens the new one.
  const c = await konnect.openSession('alice');
  const d = await konnect.switchSession(c, { team: TEST_TEAM });
  expect(await row(konnect, `select ended_by from session where id = $1`, [sessionKey(c)])).toStrictEqual({ ended_by: 'alice' });
  expect(await row(konnect, `select opened_by from session where id = $1`, [sessionKey(d)])).toStrictEqual({ opened_by: 'alice' });
  // A session that loses its access is ended by whoever took it, or by konnect when it finds out on its own.
  await konnect.revoke(TEST_TEAM, 'alice', { by: 'ada' });
  expect(await row(konnect, `select ended_by from session where id = $1`, [sessionKey(d)])).toStrictEqual({ ended_by: 'ada' });
  await konnect.grant(TEST_TEAM, 'alice', 'write');
  const e = await konnect.openSession('alice');
  await outsideTeamsVerbs(konnect, `delete from team_grant where user_id = 'alice'`, 'alice');
  await rejection(konnect.sessionInfo(e));
  expect(await row(konnect, `select ended_by from session where id = $1`, [sessionKey(e)])).toStrictEqual({ ended_by: SYSTEM_ACTOR });
});

test('changes of access, memberships and outbox retries leave no row of their own, so the audit log records them, with who made them', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice');
  await people(konnect, 'bob');
  // An outbox retry, by the admin.
  const s = await konnect.openSession('alice');
  await konnect.db.query(`insert into outbox(id, kind, team_id, payload, state, attempts) values ('01JOB', 'push', $1, '{}', 'dead', 10) on conflict do nothing`, [TEST_TEAM]);
  const job = (await konnect.outboxJobs({ state: 'dead' }))[0].id;
  expect(await konnect.retryOutboxJob(job)).toBe(true);
  expect(await konnect.auditLog({ team: TEST_TEAM, subject: job })).toMatchObject([{ action: 'outbox.retried', subject: job, by: ADMIN_DOER }]);

  await konnect.addActor('cy');
  await konnect.addMember('test-org', 'cy', 'member');
  await konnect.addOrgTeam('test-org', 'ops');
  await konnect.addOrgTeamMember('test-org/ops', 'cy');
  await konnect.grant(TEST_TEAM, 'test-org/ops', 'read');
  await konnect.removeOrgTeamMember('test-org/ops', 'cy');
  await konnect.removeMember('test-org', 'cy');
  await konnect.revoke(TEST_TEAM, 'test-org/ops');
  // A team's own Admin changes a grant there (W3.6).
  const ada = await adminSession(konnect);
  await konnect.changeGrant(ada, 'bob', 'read');
  await konnect.removeGrant(ada, 'bob');
  const log = (await konnect.auditLog()).reverse().map(({ action, team: k, subject, detail, by }) => ({ action, team: k, subject, detail, by }));
  expect(log.filter((e) => e.action !== 'outbox.retried' && (!['alice', 'bob', 'ada'].includes(e.subject) || e.by !== ADMIN_DOER))).toStrictEqual([
    { action: 'member.set', team: null, subject: 'cy', detail: { org: 'test-org', role: 'member' }, by: ADMIN_DOER },
    { action: 'team_member.added', team: null, subject: 'cy', detail: { team: 'test-org/ops' }, by: ADMIN_DOER },
    { action: 'grant.set', team: TEST_TEAM, subject: 'test-org/ops', detail: { level: 'read' }, by: ADMIN_DOER },
    { action: 'team_member.removed', team: null, subject: 'cy', detail: { team: 'test-org/ops' }, by: ADMIN_DOER },
    { action: 'member.removed', team: null, subject: 'cy', detail: { org: 'test-org' }, by: ADMIN_DOER },
    { action: 'grant.removed', team: TEST_TEAM, subject: 'test-org/ops', detail: null, by: ADMIN_DOER },
    { action: 'grant.set', team: TEST_TEAM, subject: 'bob', detail: { level: 'read' }, by: 'ada' },
    { action: 'grant.removed', team: TEST_TEAM, subject: 'bob', detail: null, by: 'ada' },
  ]);
  expect((await konnect.auditLog({ subject: 'cy' })).map((e) => e.action)).toStrictEqual(['member.removed', 'team_member.removed', 'team_member.added', 'member.set']);

  // The log is only ever added to, and no session reads it.
  expect(await rejection(konnect.db.query(`delete from audit_event`))).toMatch(/only ever added to/);
  expect(await rejection(konnect.db.query(`update audit_event set done_by = 'x'`))).toMatch(/only ever added to/);
  expect(await rejection(konnect.readAs(s, (q) => q.query(`select * from audit_event`)))).toMatch(/permission denied/);
});

test('an OAuth grant records who opened and ended its sessions, and who revoked it: its person, or konnect on a replay', async () => {
  const konnect = await openKonnect();
  await people(konnect, 'alice');
  const s256 = (x: string) => createHash('sha256').update(x).digest('base64url');
  const signIn = async (given?: string) => {
    const client = given ?? (await konnect.registerClient({ redirectUris: ['http://127.0.0.1:9/cb'] })).id;
    const verifier = randomBytes(32).toString('base64url');
    const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri: 'http://127.0.0.1:9/cb', codeChallenge: s256(verifier) });
    const { csrf } = await konnect.identifyAuthorization(binding, state, 'alice');
    const { code } = await konnect.consent(binding, csrf, { team: TEST_TEAM, as: { kind: 'self' } });
    const exchange = () => konnect.exchangeCode({ code, clientId: client, redirectUri: 'http://127.0.0.1:9/cb', codeVerifier: verifier });
    return { client, tokens: await exchange(), exchange };
  };
  const first = await signIn();
  expect(await row(konnect, `select opened_by from session where id = $1`, [first.tokens.session])).toStrictEqual({ opened_by: 'alice' });
  // Through another client, another machine: the first stands (D103).
  const elsewhere = await signIn();
  expect(await row(konnect, `select ended_by from session where id = $1`, [first.tokens.session])).toStrictEqual({ ended_by: null });
  const second = await signIn(first.client);
  // Signing in again on the same machine replaces its session: alice ended the first by signing in again.
  expect(await row(konnect, `select ended_by from session where id = $1`, [first.tokens.session])).toStrictEqual({ ended_by: 'alice' });
  expect(await row(konnect, `select ended_by from session where id = $1`, [elsewhere.tokens.session])).toStrictEqual({ ended_by: null });
  expect(await konnect.revokeToken(second.tokens.refreshToken)).toBe(true);
  expect(await row(konnect, `select g.revoked_by, s.ended_by from session s join oauth_grant g on g.id = s.grant_id where s.id = $1`, [second.tokens.session]))
    .toStrictEqual({ revoked_by: 'alice', ended_by: 'alice' });
  // A code used twice revokes the grant it opened: konnect does that, not the person.
  const third = await signIn();
  await rejection(third.exchange());
  expect(await row(konnect, `select g.revoked_by, s.ended_by from session s join oauth_grant g on g.id = s.grant_id where s.id = $1`, [third.tokens.session]))
    .toStrictEqual({ revoked_by: SYSTEM_ACTOR, ended_by: SYSTEM_ACTOR });
});

test('the audit log pages back with before', async () => {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob', 'cy']);
  const all = await konnect.auditLog({ team: TEST_TEAM });
  expect(all.length).toBe(3);
  const first = await konnect.auditLog({ team: TEST_TEAM, limit: 2 });
  const rest = await konnect.auditLog({ team: TEST_TEAM, limit: 2, before: first[1].id });
  expect([...first, ...rest]).toStrictEqual(all);
  expect(await rejection(konnect.auditLog({ before: -1 }))).toMatch(/before is the id of an audit event/);
});

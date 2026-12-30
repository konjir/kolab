// Versioned migrations (DAT2): a fresh database and one made before migrations began both reach
// the current schema through the files, each migration runs once and in order, and Kolab
// processes opening one database together don't trip over each other.
//
// These cases share their undo scripts, so they are one file, and took CI ten minutes in one worker.
// migrations-1.test.ts to migrations-4.test.ts each run a quarter of them (migrations.part.ts):
// `jest migrations` runs them all, and `jest migrations -t <name>` the one named.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect } from '@jest/globals';
import { test } from './migrations.part.js';
import {
  BASELINE, MIGRATIONS, checkMigrations, checksum, loadMigrations, migrate, openDb, statements, type Db, type Migration,
} from '@konjir/db';
import { Konnect, sessionKey } from '@konjir/engine';
import { people, persistentStore, rejection, testStore, thrown, type Store, TestKonnect, UNDO_0060_SCHEMA } from '@konjir/engine/testing';
import {
  ARCHIVABLE, AUDIT_ACTIONS, ACCESS_LEVELS, ACCOUNT_KINDS, ACTOR_KINDS, INVITE_LEVELS, ORG_ROLES, OUTBOX_KINDS, OUTBOX_STATES,
  ACT_FOR, NOTIFICATION_LEVELS, VISIBILITIES,
} from '@konjir/types';

const versions = MIGRATIONS.map((m) => m.version);

/** Undoes 0060 on a database at 0060: its schema (the engine's UNDO_0060_SCHEMA), and its record. */
const UNDO_0060 = `${UNDO_0060_SCHEMA}
  delete from kj_migration where version = 60;`;

/**
 * How many migrations take a database to 0068. 0069 drops Kolab's tables, which no undo puts back,
 * so a case that undoes migrations from today's schema starts at 0068 instead: migrated there
 * (migrate's `migrations`), or filled with a database's rows that today's Kolab wrote (at0068).
 */
const AT_0068 = 68;

/**
 * 0070 renames konnect's tables and columns (and an organization's teams to org teams). A case of
 * an older migration stops at 0069, the schema the names its rows use belong to, and compares what
 * it reached with a fresh database at 0069 (schemaAt0069).
 */
const TO_0069 = { migrations: MIGRATIONS.slice(0, 69) };

/** The schema a fresh database reaches through the files up to 0069. */
async function schemaAt0069() {
  return withDb(async (db) => { await migrate(db, TO_0069); return schemaOf(db); });
}

/** Up to 0070: 0071 drops the role and the layers, which the case of 0070 still fills and reads. */
const TO_0070 = { migrations: MIGRATIONS.slice(0, 70) };

/** The schema a fresh database reaches through the files up to 0070. */
async function schemaAt0070() {
  return withDb(async (db) => { await migrate(db, TO_0070); return schemaOf(db); });
}

/** Up to 0071: 0072 drops what only Sign in with Apple used. */
const TO_0071 = { migrations: MIGRATIONS.slice(0, 71) };

/** The schema a fresh database reaches through the files up to 0071. */
async function schemaAt0071() {
  return withDb(async (db) => { await migrate(db, TO_0071); return schemaOf(db); });
}

/**
 * What 0070 renamed, as at0068 copies a database at today's schema into one at 0068: each table's
 * old name by its new one, each column's old name by its table's new name and its own (and every
 * team_id was a kolab_id), and the values whose words it changed, back as they were.
 */
const RENAMED_0070: Record<string, string> = {
  org_team: 'team', org_team_member: 'team_member',
  team: 'kolab', team_chat: 'kolab_chat', team_chat_agent: 'kolab_chat_agent', team_grant: 'kolab_grant', team_host: 'kolab_host',
  team_host_request: 'kolab_host_request', team_invitation: 'kolab_invitation', team_lease: 'kolab_lease',
};
const RENAMED_COLUMNS_0070: Record<string, Record<string, string>> = {
  org_team_member: { org_team_id: 'team_id' },
  team_grant: { org_team_id: 'team_id', team_id: 'kolab_id' },
  oauth_code: { team: 'kolab' },
  oauth_setup: { team: 'kolab', team_made: 'kolab_made' },
};
/** A column's value at 0068, as SQL, from today's column `c` of table `t`. */
const valueAt0068 = (t: string, c: string, now: string) =>
  t === 'archive_event' && c === 'target_kind' ? `case "${now}" when 'team' then 'kolab' else "${now}" end`
  : t === 'audit_event' && c === 'action' ? `case "${now}" when 'team.erased' then 'kolab.erased' else "${now}" end`
  : /_by$/.test(c) ? `case "${now}" when 'system' then 'kolab' else "${now}" end`
  : `"${now}"`;

/**
 * What 0071 dropped, as at0068 fills it from a row at today's schema, by each table's name at 0068:
 * a session's role (an agent's was engineer, a person's product), a code's role, and a grant's
 * layers (Write and above covered both, Read and Triage neither).
 */
const DROPPED_0071: Record<string, Record<string, string>> = {
  session: { active_role: `case when exists (select 1 from actor a where a.id = session.actor_id and a.kind = 'agent') then 'engineer' else 'product' end` },
  oauth_code: { role: `'product'` },
  kolab_grant: { functional: `level not in ('read', 'triage')`, technical: `level not in ('read', 'triage')` },
};

/**
 * Makes `into` a database at 0068 holding every row of `from`, a database at today's schema that a
 * case filled through Kolab: 0069 dropped nothing konnect's tables hold, so each of them is copied
 * as it is, parents first, with the tables' own triggers off as it runs (the database's foreign
 * keys still check every row), and their sequences moved past what was copied. What 0071 dropped is
 * filled in (DROPPED_0071).
 */
async function at0068(from: Store, into: Store) {
  await withDb(async (src) => withDb(async (dst) => {
    await migrate(dst, { migrations: MIGRATIONS.slice(0, AT_0068) });
    const names = async (db: Db) => new Set((await db.query<{ t: string }>(`select tablename as t from pg_tables where schemaname = 'public' and tablename <> 'kj_migration'`)).rows.map((r) => r.t));
    // Each table at 0068 by its name today (RENAMED_0070), and each of its columns.
    const today = new Map(Object.entries(RENAMED_0070).map(([now, then]) => [then, now]));
    const nowName = (t: string) => today.get(t) ?? t;
    const nowColumn = (t: string, c: string) => Object.entries(RENAMED_COLUMNS_0070[nowName(t)] ?? {}).find(([, then]) => then === c)?.[0] ?? (c === 'kolab_id' ? 'team_id' : c);
    const have = await names(src);
    const tables = [...await names(dst)].filter((t) => have.has(nowName(t))).sort();
    const refs = (await dst.query<{ t: string; ref: string }>(
      `select conrelid::regclass::text as t, confrelid::regclass::text as ref from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`)).rows;
    const ordered: string[] = [];
    const visit = (t: string, seen: string[] = []) => {
      if (ordered.includes(t) || seen.includes(t)) return;
      for (const r of refs) if (r.t === t && r.ref !== t && tables.includes(r.ref)) visit(r.ref, [...seen, t]);
      ordered.push(t);
    };
    for (const t of tables) visit(t);
    await dst.transaction(async (tx) => {
      for (const t of ordered) await tx.exec(`alter table ${t} disable trigger user`);
      for (const t of ordered) {
        const cols = (await tx.query<{ c: string }>(
          `select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'`, [t])).rows.map((r) => r.c);
        const srcCols = (await src.query<{ c: string; type: string }>(`select column_name as c, data_type as type from information_schema.columns where table_schema = 'public' and table_name = $1`, [nowName(t)])).rows;
        const there = new Set(srcCols.map((r) => r.c));
        const text = new Set(srcCols.filter((r) => r.type === 'text').map((r) => r.c));
        const filled = DROPPED_0071[t] ?? {};
        const copied = cols.filter((c) => there.has(nowColumn(t, c)) || c in filled);
        const list = copied.map((c) => `"${c}"`).join(', ');
        const valueOf = (c: string) => (c in filled && !there.has(nowColumn(t, c)) ? filled[c]
          : text.has(nowColumn(t, c)) ? valueAt0068(t, c, nowColumn(t, c)) : `"${nowColumn(t, c)}"`);
        const rows = (await src.query<{ rows: unknown[] }>(
          `select coalesce(json_agg(x), '[]'::json) as rows from (select ${copied.map((c) => `${valueOf(c)} as "${c}"`).join(', ')} from ${nowName(t)}) x`)).rows[0].rows;
        if (rows.length) await tx.query(`insert into ${t} (${list}) overriding system value select ${list} from json_populate_recordset(null::${t}, $1)`, [JSON.stringify(rows)]);
        for (const c of cols) {
          const seq = (await tx.query<{ s: string | null }>(`select pg_get_serial_sequence($1, $2) as s`, [t, c])).rows[0].s;
          if (seq && rows.length) await tx.query(`select setval($1, (select max("${c}") from ${t}))`, [seq]);
        }
      }
      for (const t of ordered) await tx.exec(`alter table ${t} enable trigger user`);
    });
  }, into), from);
}

/** Undoes 0068 on a database at 0068: team sessions' column, indexes and trigger. */
const UNDO_0068 = String.raw`drop trigger session_end_teams on session;
  drop function kj_session_end_teams();
  drop index one_open_team_session;
  drop index one_open_session_per_machine;
  create unique index one_open_session_per_machine on session(actor_id, machine_key) where ended_at is null;
  alter table session drop constraint session_team_of_not_own;
  alter table session drop column team_of;
  delete from kj_migration where version = 68;`;
/** Undoes 0067 on a database at 0067: web push's two tables, and the audit log's action. */
const UNDO_0067 = String.raw`drop table web_push_subscription;
  drop table web_push_vapid;
  create or replace function kj_audit_subject_is_actor(p_action text) returns boolean
  language sql immutable as $$
  select p_action in ('grant.set', 'grant.removed', 'member.set', 'member.removed', 'team_member.added', 'team_member.removed',
                      'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'push_device.unregistered', 'host.ended',
                      'account.deleted')
$$;
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
  ('grant.set', 'grant.removed', 'member.set', 'member.removed',
   'team_member.added', 'team_member.removed', 'outbox.retried',
   'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
   'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
   'host.ended', 'kolab.erased', 'push_device.unregistered', 'account.deleted'));
  delete from kj_migration where version = 67;`;
/** Undoes 0066 on a database at 0066. */
const UNDO_0066 = String.raw`drop table doc_link_removal;
  drop table doc_mark;
  drop table doc_link;
  drop table doc_statement_rev;
  drop table doc_statement;
  drop table doc_version;
  drop table doc;
  delete from kj_migration where version = 66;`;
/** Undoes 0065 on a database at 0065 whose rows are all the base's. */
const UNDO_0065 = String.raw`alter table agent_profile_version drop constraint agent_profile_version_owner_layer_name_fkey;
  alter table agent_note_version drop constraint agent_note_version_owner_layer_profile_name_fkey;
  alter table agent_profile_version drop constraint agent_profile_version_pkey, drop column kolab_id;
  alter table agent_profile_version drop column layer, add primary key (owner, name, version);
  alter table agent_note_version drop constraint agent_note_version_pkey, drop column kolab_id;
  alter table agent_note_version drop column layer, add primary key (owner, profile, name, version);
  alter table agent_profile drop constraint agent_profile_pkey, drop column kolab_id, drop column sets;
  alter table agent_profile drop column layer, add primary key (owner, name);
  alter table agent_note drop constraint agent_note_pkey, drop column kolab_id;
  alter table agent_note drop column layer, add primary key (owner, profile, name);
  alter table agent_profile_version add foreign key (owner, name) references agent_profile(owner, name) on update cascade on delete cascade;
  alter table agent_note_version add foreign key (owner, profile, name) references agent_note(owner, profile, name) on update cascade on delete cascade;
  delete from kj_migration where version = 65;`;
/** Undoes 0064 on a database at 0064. */
const UNDO_0064 = String.raw`drop index message_body_search;
  drop index channel_message_body_search;
  drop index channel_message_kolab;
  delete from kj_migration where version = 64;`;
/** Undoes 0063 on a database at 0063. */
const UNDO_0063 = String.raw`drop table agent_question;
  drop function kj_agent_question_asker();
  delete from kj_migration where version = 63;`;
/** Undoes 0062 on a database at 0062. */
const UNDO_0062 = String.raw`drop table agent_note_version;
  drop table agent_note;
  drop table agent_profile_version;
  drop table agent_profile;
  drop function kj_agent_config_writer();
  delete from kj_migration where version = 62;`;
/** Undoes 0061 on a database at 0061. */
const UNDO_0061 = String.raw`alter table oauth_request drop constraint oauth_request_pending_or_person, drop column pending_subject;
  delete from kj_migration where version = 61;`;

/**
 * The SCHEMA string of main before migrations, frozen: what the test server's RDS database and
 * the PGlite data directories of 0.5 and later were made from.
 */
const BEFORE_MIGRATIONS = readFileSync(new URL('./fixtures/schema-before-migrations.sql', import.meta.url), 'utf8');

/** A raw database on a fresh store, closed when `fn` ends. */
async function withDb<T>(fn: (db: Db, store: Store) => Promise<T>, store?: Store): Promise<T> {
  const s = store ?? (await testStore());
  const db = openDb(s);
  try { return await fn(db, s); } finally { await db.close(); }
}

/** Everything about the schema that Kolab depends on, as sorted lines, to compare two databases. */
async function schemaOf(db: Db): Promise<string[]> {
  const r = await db.query<{ line: string }>(`
    select 'column ' || table_name || '.' || column_name || ' ' || data_type || ' null=' || is_nullable
           || ' default=' || coalesce(column_default, '') as line
      from information_schema.columns where table_schema = 'public'
    union all
    select 'constraint ' || conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid)
      from pg_constraint where connamespace = 'public'::regnamespace
    union all
    select 'index ' || indexdef from pg_indexes where schemaname = 'public'
    union all
    select 'rls ' || relname || ' ' || relrowsecurity
      from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
    union all
    select 'policy ' || tablename || ' ' || policyname || ' ' || cmd || ' ' || array_to_string(roles, ',')
           || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '')
      from pg_policies where schemaname = 'public'
    union all
    select 'grant ' || grantee || ' ' || table_name || ' ' || privilege_type
      from information_schema.role_table_grants
     where table_schema = 'public' and grantee in ('kj_agent', 'kj_system')
    union all
    select 'function ' || pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace`);
  return r.rows.map((x) => x.line).sort();
}

async function recorded(db: Db) {
  return (await db.query<{ version: number; name: string; checksum: string; baselined: boolean }>(
    `select version, name, checksum, baselined from kj_migration order by version`)).rows;
}

/** The schema a fresh database reaches through the files, to compare the other paths with. */
async function currentSchema() {
  return withDb(async (db) => { await migrate(db); return schemaOf(db); });
}

test('the migrations are numbered from 0001 with no gaps, and 0001 is the core schema', () => {
  expect(versions).toStrictEqual(versions.map((_, i) => i + 1));
  expect(MIGRATIONS[0].name).toBe('schema');
});

test('a fresh database reaches the current schema through the files, and Kolab works on it', async () => {
  const store = await persistentStore();
  await withDb(async (db) => {
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions });
    expect(await recorded(db)).toStrictEqual(MIGRATIONS.map((m) => ({ version: m.version, name: m.name, checksum: checksum(m.sql), baselined: false })));
    // Nothing reaches the record but Kolab's own login.
    expect((await schemaOf(db)).filter((l) => l.startsWith('grant') && l.includes(' kj_migration '))).toStrictEqual([]);
  }, store);

  const konnect = await TestKonnect.open(store);
  try {
    await people(konnect, 'alice');
    const product = await konnect.openSession('alice');
    await konnect.sendChannelMessage(product, 'general', 'Orders can be cancelled.');
  } finally { await konnect.close(); }
});

test("the database's value lists are @konjir/types' ACTOR_KINDS, ACCOUNT_KINDS, ORG_ROLES, ACCESS_LEVELS, VISIBILITIES, OUTBOX_KINDS, OUTBOX_STATES, ARCHIVABLE, AUDIT_ACTIONS, INVITE_LEVELS, NOTIFICATION_LEVELS and ACT_FOR", async () => {
  // A new value in either list needs a migration that redefines the check (README.md, "Changing the schema").
  await withDb(async (db) => {
    await migrate(db);
    const check = async (name: string) => {
      const r = await db.query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = $1`, [name]);
      return [...r.rows[0].def.matchAll(/'([^']*)'/g)].map((m) => m[1]).sort();
    };
    expect(await check('actor_kind_check')).toStrictEqual([...ACTOR_KINDS].sort());
    expect(await check('account_kind_check')).toStrictEqual([...ACCOUNT_KINDS].sort());
    expect(await check('org_member_role_check')).toStrictEqual([...ORG_ROLES].sort());
    expect(await check('team_grant_level_check')).toStrictEqual([...ACCESS_LEVELS].sort());
    expect(await check('team_base_permission_check')).toStrictEqual([...ACCESS_LEVELS].sort());
    expect(await check('team_visibility_check')).toStrictEqual([...VISIBILITIES].sort());
    expect(await check('outbox_kind_check')).toStrictEqual([...OUTBOX_KINDS].sort());
    expect(await check('outbox_state_check')).toStrictEqual([...OUTBOX_STATES].sort());
    expect(await check('archive_event_kind_check')).toStrictEqual([...ARCHIVABLE].sort());
    expect(await check('audit_event_action_check')).toStrictEqual([...AUDIT_ACTIONS].sort());
    expect(await check('team_invitation_level_check')).toStrictEqual([...INVITE_LEVELS].sort());
    expect(await check('notification_pref_level_check')).toStrictEqual([...NOTIFICATION_LEVELS].sort());
    expect(await check('agent_profile_act_for_check')).toStrictEqual([...ACT_FOR].sort());
  });
});

test("a database made by today's SCHEMA, with no migration record, is baselined and reaches the current schema", async () => {
  const current = await currentSchema();
  await withDb(async (db) => {
    // What the test server's RDS database is: main's SCHEMA, with no migration record.
    await db.exec(BEFORE_MIGRATIONS);
    await db.query(`insert into actor(id, name) values ('alice', 'Alice')`);

    expect(await migrate(db)).toStrictEqual({ baselined: true, applied: versions.slice(1) });
    expect((await recorded(db))[0]).toStrictEqual({ version: 1, name: 'schema', checksum: checksum(MIGRATIONS[0].sql), baselined: true });
    expect(await schemaOf(db)).toStrictEqual(current);
    expect((await db.query(`select id from actor`)).rows).toStrictEqual([{ id: 'alice' }]);
    // And again: nothing left to do.
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [] });
  });
});

test('a database from release 0.5, before the query columns, is baselined and reaches the current schema', async () => {
  const current = await currentSchema();
  await withDb(async (db) => {
    await db.exec(BEFORE_MIGRATIONS);
    await db.exec(`
      alter table query drop constraint query_kind_check;
      alter table query drop column selector, drop column kind, drop column from_version_id,
                        drop column from_element_id, drop column answered_by, drop column created_at;
      alter table invalidation drop constraint invalidation_reason_check;
      alter table invalidation add constraint invalidation_reason_check check (reason in
        ('changed','fuzzy_reanchor','orphaned','override_stale','override_orphaned',
         'upstream_dirty','review_failed','role_boundary'));`);

    expect((await migrate(db)).baselined).toBe(true);
    expect(await schemaOf(db)).toStrictEqual(current);
  });
});

test('a database at 0001 reaches 0002: its actors become persons, their sessions hold, and they can own agents', async () => {
  const store = await persistentStore();
  await withDb(async (db) => {
    // What the test server's RDS database is before this release: 0001, with people, a session and a version.
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, 1) })).toStrictEqual({ baselined: false, applied: [1] });
    await db.exec(`
      insert into actor(id, name) values ('lee', 'Lee'), ('eng-1', 'eng-1'), ('Pat Smith', 'Pat');   -- an id 0002 wouldn't accept now
      insert into session(id, actor_id, active_role) values ('kjs_old', 'lee', 'product');
      insert into node(id, kind, layer, title) values ('orders', 'functional_spec', 'functional', 'Orders');
      insert into version(id, node_id, seq, layer, state, actor_id, active_role)
        values ('v1', 'orders', 1, 'functional', 'committed', 'lee', 'product');
      insert into element(version_id, element_id, ord, text, fingerprint) values ('v1', 'R1', 0, 'Orders can be cancelled.', 'x');`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(1) });
    expect((await db.query(`select id, kind, owner_id from actor order by id collate "C"`)).rows).toStrictEqual([
      { id: 'Pat Smith', kind: 'person', owner_id: null },
      { id: 'eng-1', kind: 'person', owner_id: null },
      { id: 'lee', kind: 'person', owner_id: null },
    ]);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const konnect = await TestKonnect.open(store);
  try {
    expect(await konnect.sessionInfo('kjs_old')).toStrictEqual({
      session: sessionKey('kjs_old'), actor: 'lee', kind: 'person', owner: null,
      team: 'kolab', access: { level: 'write' },   // 0006
    });
    await konnect.addActor('lee-pm', { owner: 'lee' });
    await konnect.grant('kolab', 'lee-pm', 'write');
    const token = await konnect.openSession('lee-pm');   // beside Lee's own open session
    // Lee's agent and Lee's own session, from before 0002, both work.
    await konnect.sendMessage(token, 'lee', 'Orders can be cancelled within an hour.');
    expect((await konnect.readMessages('kjs_old')).messages.map((m) => m.message)).toStrictEqual(['Orders can be cancelled within an hour.']);
  } finally { await konnect.close(); }
});

test('a database at 0005 reaches 0006: its data becomes the kolab `kolab` of the organization konjir, and everyone keeps working in it', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'accounts_kolabs');
  await withDb(async (db) => {
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at) })).toStrictEqual({ baselined: false, applied: versions.slice(0, at) });
    // The test server before this release: the mirror's people and agents, an open session each,
    // a spec and a binding linked to it, a mark, a question, a precedent and a direct ruling.
    await db.exec(`
      insert into actor(id, name) values ('lee', 'Lee'), ('mirror-product', 'mirror-product'), ('pat', 'Pat');
      insert into actor(id, name, kind, owner_id) values ('lee-pm', 'lee-pm', 'agent', 'lee');
      insert into session(id, actor_id, active_role) values ('kjs_lee', 'lee', 'product'), ('kjs_pm', 'lee-pm', 'product');
      insert into node(id, kind, layer, title) values
        ('kolab', 'functional_spec', 'functional', 'Kolab'), ('kolab-binding', 'technical_binding', 'technical', 'Binding');
      insert into version(id, node_id, seq, layer, state, actor_id, active_role) values
        ('s1', 'kolab', 1, 'functional', 'committed', 'mirror-product', 'product'),
        ('b1', 'kolab-binding', 1, 'technical', 'committed', 'mirror-product', 'engineer');
      insert into element(version_id, element_id, ord, text, fingerprint) values
        ('s1', 'TEN1', 0, 'Konjir is one hosted service.', 'x'), ('b1', 'DEP1', 0, 'One Kolab service on AWS.', 'y');
      insert into delta(id, version_id, element_id, kind, text) values ('d1', 's1', 'TEN1', 'add', 'Konjir is one hosted service.');
      insert into edge(id, kind, source_version_id, source_element_id, target_version_id, target_element_id, target_fingerprint)
        values ('e1', 'dependency', 'b1', 'DEP1', 's1', 'TEN1', 'x');
      insert into invalidation(id, version_id, element_id, edge_id, triggered_by, reason) values ('m1', 'b1', 'DEP1', 'e1', 's1', 'changed');
      insert into query(id, version_id, element_id, question, raised_by) values ('q1', 's1', 'TEN1', 'One per region?', 'lee-pm');
      insert into precedent(id, base_fingerprint, parent_fingerprint, child_fingerprint, resolution, ruled_by)
        values ('p1', 'a', 'b', 'c', 'reaffirm', 'lee');
      insert into ruling(id, actor_id, version_id, text) values ('d12', 'lee', 's1', 'Konjir is one hosted service.');
      insert into invalidation(id, version_id, triggered_by, reason) values ('m2', 'b1', 's1', 'upstream_dirty');
      insert into invalidation_cause(mark_id, cause_id) values ('m2', 'm1');
      insert into case_file(id, version_id, element_id) values ('c1', 's1', 'TEN1');
      insert into position(id, case_file_id, actor_id, claim, evidence) values ('p1', 'c1', 'lee', 'One service.', '[]');
      insert into ruling(id, case_file_id, actor_id, text) values ('r1', 'c1', 'lee', 'It stands.');`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(at) });
    expect((await db.query(`select id, owner_id, title, visibility from team`)).rows).toStrictEqual([{ id: 'kolab', owner_id: 'konjir', title: 'Kolab', visibility: 'private' }]);
    expect((await db.query(`select id, kind from account order by id collate "C"`)).rows).toStrictEqual([
      { id: 'konjir', kind: 'organization' }, { id: 'lee', kind: 'user' }, { id: 'mirror-product', kind: 'user' }, { id: 'pat', kind: 'user' },
    ]);
    expect((await db.query(`select user_id, role from org_member where org_id = 'konjir' order by user_id collate "C"`)).rows).toStrictEqual([
      { user_id: 'lee', role: 'member' }, { user_id: 'mirror-product', role: 'member' }, { user_id: 'pat', role: 'member' },
    ]);
    expect((await db.query(`select coalesce(user_id, agent_id) as who, level from team_grant order by coalesce(user_id, agent_id) collate "C"`)).rows).toStrictEqual([
      { who: 'lee', level: 'write' }, { who: 'lee-pm', level: 'write' }, { who: 'mirror-product', level: 'write' }, { who: 'pat', level: 'write' },
    ]);
    // Every row is keyed by it (Kolab's own tables, which 0069 drops, as well).
    for (const t of ['session']) {
      expect(`${t}: ${JSON.stringify((await db.query(`select distinct team_id from ${t}`)).rows)}`).toBe(`${t}: [{"team_id":"kolab"}]`);
    }
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const konnect = await TestKonnect.open(store);
  try {
    // Open sessions keep working, in kolab, with the access everyone had before.
    expect(await konnect.sessionInfo('kjs_pm')).toMatchObject({ actor: 'lee-pm', owner: 'lee', team: 'kolab', access: { level: 'write' } });
    // Everyone is a member, so lee-pm, say, writes to pat.
    const pat = await konnect.openSession('pat');
    await konnect.sendMessage('kjs_pm', 'pat', 'Konjir is one hosted service that every account shares.');
    expect((await konnect.readMessages(pat)).messages.map((m) => m.from)).toStrictEqual(['lee-pm']);
    // An agent of the organization now, which a person's agent couldn't be before.
    await konnect.addActor('konjir-bot', { owner: 'konjir' });
    await konnect.grant('kolab', 'konjir-bot', 'read');
    expect(await konnect.access('konjir-bot', 'kolab')).toStrictEqual({ level: 'read' });
    // Lee's grant can shrink like anyone's: her agent's open session narrows to it.
    await konnect.grant('kolab', 'lee', 'triage');
    expect((await konnect.sessionInfo('kjs_pm')).access).toStrictEqual({ level: 'triage' });
    const ended: string[] = [];
    konnect.onEvent((e) => { if ('session' in e) ended.push(e.id); });
    // With no grant, and no base permission for members, Lee reaches nothing: her session ends, and so does her agent's.
    expect(await konnect.revoke('kolab', 'lee')).toStrictEqual({ ended: 2 });
    expect(ended.sort()).toStrictEqual([sessionKey('kjs_lee'), sessionKey('kjs_pm')].sort());
  } finally { await konnect.close(); }
});

test("0006 refuses a database where an actor named konjir would take the organization's id", async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'accounts_kolabs');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into actor(id, name) values ('konjir', 'Konjir the person')`);
    expect(await rejection(migrate(db))).toMatch(/0006_accounts_kolabs\.sql failed: .*an actor named konjir exists/);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual(versions.slice(0, at));
  });
  // An agent named konjir is refused too.
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into actor(id, name) values ('lee', 'Lee'); insert into actor(id, name, kind, owner_id) values ('konjir', 'konjir', 'agent', 'lee')`);
    expect(await rejection(migrate(db))).toMatch(/an actor named konjir exists/);
  });
});

test('a database at 0010 reaches 0011: each session is stored by the hash of its token, and every token handed out keeps working', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'hashed_session_tokens');
  const lee = 'kjs_lee-token-from-before-hashing', pm = 'kjs_pm-token-from-before-hashing', old = 'kjs_ended-before-hashing';
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // The test server before this release: Konjir's own kolab, Lee and her agent each with an open
    // session, whose ids are their bearer tokens, and an ended session.
    await db.exec(`
      insert into account(id, kind, name) values ('konjir', 'organization', 'Konjir'), ('lee', 'user', 'Lee');
      insert into actor(id, name) values ('lee', 'Lee');
      insert into actor(id, name, kind, owner_id) values ('lee-pm', 'lee-pm', 'agent', 'lee');
      insert into kolab(id, owner_id, title) values ('kolab', 'konjir', 'Kolab');
      insert into kolab_grant(kolab_id, user_id, level, functional, technical) values ('kolab', 'lee', 'write', true, true);
      insert into kolab_grant(kolab_id, agent_id, level, functional, technical) values ('kolab', 'lee-pm', 'write', true, false);
      insert into session(id, actor_id, active_role, kolab_id) values
        ('${lee}', 'lee', 'engineer', 'kolab'), ('${pm}', 'lee-pm', 'product', 'kolab');
      insert into session(id, actor_id, active_role, kolab_id, ended_at) values ('${old}', 'lee', 'product', 'kolab', now());`);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(at) });
    // Only the hashes are left, each the session's sessionKey: no token is stored.
    expect((await db.query<{ id: string }>(`select id from session order by started_at, id`)).rows.map((r) => r.id).sort())
      .toStrictEqual([sessionKey(lee), sessionKey(pm), sessionKey(old)].sort());
    expect((await db.query(`select 1 from session where id like 'kjs_%'`)).rows).toStrictEqual([]);
    // And none can be stored again.
    expect(await rejection(db.query(`insert into session(id, actor_id, team_id, expires_at) values ('kjs_plain', 'lee', 'kolab', now() + interval '1 day')`)))
      .toMatch(/session_id_is_key/);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const konnect = await TestKonnect.open(store);
  try {
    // Both open tokens still work, the agent's included; whoami names each by its key, never its token.
    expect(await konnect.sessionOpen(lee)).toBe(true);
    expect(await konnect.sessionInfo(pm)).toMatchObject({ session: sessionKey(pm), actor: 'lee-pm', owner: 'lee', team: 'kolab' });
    expect(JSON.stringify(await konnect.sessionInfo(pm))).not.toContain(pm);
    expect(await konnect.sessionOpen(old)).toBe(false);
    // The hash itself is no token.
    expect(await konnect.sessionOpen(sessionKey(pm))).toBe(false);
    expect(await konnect.sessionInfo(lee)).toMatchObject({ session: sessionKey(lee), actor: 'lee' });
    // Lee's session ends by her actor, since an admin who didn't keep a token can't name it by one.
    expect(await konnect.endSession({ actor: 'lee' })).toBe(sessionKey(lee));
    expect(await konnect.sessionOpen(lee)).toBe(false);
    // The agent writes with its old token.
    await konnect.sendChannelMessage(pm, 'general', 'Konjir is one hosted service.');
    // Ending a migrated session by its token tells listeners by the same key.
    const ended: string[] = [];
    konnect.onEvent((e) => { if ('session' in e) ended.push(e.id); });
    expect(await konnect.endSession(pm)).toBe(sessionKey(pm));
    expect(ended).toStrictEqual([sessionKey(pm)]);
    expect(await konnect.sessionOpen(pm)).toBe(false);
  } finally { await konnect.close(); }
});

test('a database reaches the archiving migration: nothing is archived, open sessions keep working, and an archive then ends them', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'archive_accounts');
  const lee = 'kjs_lee-token-before-archiving';
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`
      insert into account(id, kind, name) values ('konjir', 'organization', 'Konjir'), ('lee', 'user', 'Lee');
      insert into actor(id, name) values ('lee', 'Lee');
      insert into kolab(id, owner_id, title) values ('kolab', 'konjir', 'Kolab');
      insert into kolab_grant(kolab_id, user_id, level, functional, technical) values ('kolab', 'lee', 'write', true, true);
      insert into session(id, actor_id, active_role, kolab_id) values ('${sessionKey(lee)}', 'lee', 'product', 'kolab');`);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(at) });
    expect((await db.query(`select 1 from team where archived_at is not null union all select 1 from account where archived_at is not null`)).rows).toStrictEqual([]);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const konnect = await TestKonnect.open(store);
  try {
    expect(await konnect.sessionInfo(lee)).toMatchObject({ actor: 'lee', team: 'kolab', access: { level: 'write' } });
    expect((await konnect.listTeams()).map((k) => k.id)).toStrictEqual(['kolab']);
    expect(await konnect.archive({ organization: 'konjir' })).toMatchObject({ teams: ['kolab'], ended: 1 });
    expect(await konnect.sessionOpen(lee)).toBe(false);
  } finally { await konnect.close(); }
});

test('a database reaches the write-actors migration: rows made before it keep no actor, nothing is guessed, and every write after names one', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'write_actors');
  expect(at).toBe(MIGRATIONS.findIndex((x) => x.name === 'questions_in_review') + 1);
  const lee = 'kjs_lee-token-before-write-actors';
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`
      insert into account(id, kind, name) values ('konjir', 'organization', 'Konjir'), ('lee', 'user', 'Lee');
      insert into actor(id, name) values ('lee', 'Lee');
      insert into kolab(id, owner_id, title) values ('kolab', 'konjir', 'Kolab');
      insert into kolab_grant(kolab_id, user_id, level, functional, technical) values ('kolab', 'lee', 'write', true, true);
      insert into node(id, name, kind, layer, title, kolab_id) values ('kolab', 'kolab', 'functional_spec', 'functional', 'Kolab', 'kolab');
      insert into session(id, actor_id, active_role, kolab_id) values ('${sessionKey(lee)}', 'lee', 'product', 'kolab');`);
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [versions[at]] });
    expect((await db.query(`select n.created_by as node, n.created_at, k.created_by as kolab, a.created_by as actor, o.created_by as account, s.opened_by
                              from node n, kolab k, actor a, account o, session s where o.id = 'lee'`)).rows)
      .toStrictEqual([{ node: null, created_at: null, kolab: null, actor: null, account: null, opened_by: null }]);
    expect((await db.query(`select count(*)::int as n from audit_event`)).rows).toStrictEqual([{ n: 0 }]);
    expect((await migrate(db)).applied).toStrictEqual(versions.slice(at + 1));
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const konnect = await TestKonnect.open(store);
  try {
    // A session opened before it still works, and ending it records who did.
    expect(await konnect.sessionInfo(lee)).toMatchObject({ actor: 'lee', team: 'kolab' });
    await konnect.endSession(lee);
    expect((await konnect.db.query(`select opened_by, ended_by from session where id = $1`, [sessionKey(lee)])).rows).toStrictEqual([{ opened_by: null, ended_by: 'lee' }]);
    // Archiving an old actor or kolab still works: nothing about it is checked again.
    await konnect.archive({ team: 'kolab' });
    await konnect.unarchive({ team: 'kolab' });
  } finally { await konnect.close(); }
});

test("0024 refuses a database where an actor or account is named admin or kolab in any case, naming it", async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'write_actors');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name) values ('Admin', 'user', 'A'), ('KOLAB', 'organization', 'K');
                   insert into actor(id, name) values ('Admin', 'A');`);
    expect(await rejection(migrate(db))).toMatch(/0024_write_actors\.sql failed: .*Admin, KOLAB names an actor or account, but 'admin' and 'kolab' are reserved/);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual(versions.slice(0, at));
  });
});

// ---- the runner, with migrations of the test's own ---------------------------------

const m = (version: number, sql: string): Migration => ({ version, name: `m${version}`, sql });
const m1 = m(1, `create table t (n int not null)`);
const m2 = m(2, `insert into t values (2)`);
const m3 = m(3, `insert into t values (3)`);

test('migrations are applied in version order, and each only once', async () => {
  await withDb(async (db) => {
    // Listed out of order: 0002 needs the table 0001 makes.
    expect(await migrate(db, { migrations: [m2, m1] })).toStrictEqual({ baselined: false, applied: [1, 2] });
    expect(await migrate(db, { migrations: [m1, m2] })).toStrictEqual({ baselined: false, applied: [] });
    expect(await migrate(db, { migrations: [m1, m2, m3] })).toStrictEqual({ baselined: false, applied: [3] });
    expect((await db.query(`select n from t order by n`)).rows).toStrictEqual([{ n: 2 }, { n: 3 }]);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual([1, 2, 3]);
  });
});

test('a migration that fails leaves the database as it was', async () => {
  await withDb(async (db) => {
    await migrate(db, { migrations: [m1] });
    expect(await rejection(migrate(db, { migrations: [m1, m2, m(3, `insert into nowhere values (1)`)] }))).toMatch(/^Error: migration 0003_m3\.sql failed: .*nowhere/);
    expect((await db.query(`select n from t`)).rows).toStrictEqual([]);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual([1]);
  });
});

test('a fresh database whose first migration fails gets no record at all', async () => {
  await withDb(async (db) => {
    await rejection(migrate(db, { migrations: [m(1, `select nonsense from nowhere`)] }));
    expect((await db.query<{ t: string | null }>(`select to_regclass('public.kj_migration')::text as t`)).rows[0].t).toBeNull();
  });
});

test('Kolab refuses a database that a newer release has migrated', async () => {
  await withDb(async (db) => {
    await migrate(db, { migrations: [m1, m2] });
    expect(await rejection(migrate(db, { migrations: [m1] }))).toMatch(/has migration 0002_m2\.sql, which this release of konnect doesn't know/);
  });
});

test('checkMigrations passes a database at exactly these migrations, and refuses one migrate would change, writing nothing', async () => {
  await withDb(async (db) => {
    expect(await rejection(checkMigrations(db, { migrations: [m1] }))).toMatch(/no migration record \(kj_migration\)/);
    expect((await db.query<{ t: string | null }>(`select to_regclass('public.kj_migration')::text as t`)).rows[0].t).toBeNull();
    await migrate(db, { migrations: [m1] });
    await checkMigrations(db, { migrations: [m1] });
    expect(await rejection(checkMigrations(db, { migrations: [m1, m2] }))).toMatch(/lacks 0002_m2\.sql, which this release would apply/);
    expect((await db.query(`select n from t`)).rows).toStrictEqual([]);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual([1]);
    await migrate(db, { migrations: [m1, m2] });
    expect(await rejection(checkMigrations(db, { migrations: [m1] }))).toMatch(/has migration 0002_m2\.sql, which this release of konnect doesn't know/);
    expect(await rejection(checkMigrations(db, { migrations: [m1, m(2, `insert into t values (3)`)] }))).toMatch(/migration 0002_m2\.sql has changed/);
  });
});

test('Kolab opened without migrating refuses a database that needs a migration, and opens a current one unchanged', async () => {
  const fresh = await persistentStore();
  expect(await rejection(Konnect.open({ ...fresh, migrate: false }))).toMatch(/no migration record/);
  await withDb(async (db) => {
    expect((await db.query<{ t: string | null }>(`select to_regclass('public.kj_migration')::text as t`)).rows[0].t).toBeNull();
  }, fresh);

  const store = await persistentStore();
  await withDb((db) => migrate(db), store);
  const konnect = await Konnect.open({ ...store, migrate: false });
  try {
    expect((await recorded(konnect.db)).map((r) => r.version)).toStrictEqual(versions);
  } finally {
    await konnect.close();
  }
});

test('the baseline runs only on a database that has Kolab tables', async () => {
  await withDb(async (db) => {
    // No node table: fresh, so no baseline even though one is given.
    expect(await migrate(db, { migrations: [m1], baseline: `select nonsense from nowhere` })).toStrictEqual({ baselined: false, applied: [1] });
  });
  expect(BASELINE).toMatch(/add column if not exists/);
});

test('Kolab processes opening one database at once migrate it once', async () => {
  const store = await persistentStore();
  if (store.databaseUrl) {
    // Separate pools, as separate processes would have: the advisory lock makes the others wait.
    const opened = await Promise.all([1, 2, 3, 4].map(() => TestKonnect.open(store)));
    try {
      expect((await recorded(opened[0].db)).map((r) => r.version)).toStrictEqual(versions);
      await opened[1].addActor('alice');
      expect((await opened[3].db.query(`select id from actor`)).rows).toStrictEqual([{ id: 'alice' }]);
    } finally { for (const k of opened) await k.close(); }
  } else {
    // PGlite is one process's database, so the race is within one connection's queue.
    await withDb(async (db) => {
      const results = await Promise.all([migrate(db), migrate(db), migrate(db)]);
      expect(results.map((r) => r.applied)).toStrictEqual([versions, [], []]);
      expect((await recorded(db)).map((r) => r.version)).toStrictEqual(versions);
    }, store);
  }
});

// ---- review findings: misnamed files, edited files, grants, transaction control -------

/**
 * A migrations folder of the test's own. Every .sql file is pinned in checksums.json, as the
 * loader requires, unless `pins` says otherwise.
 */
function migrationsDir(files: Record<string, string>, pins?: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'konjir-migrations-'));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  const pinned = pins ?? Object.fromEntries(Object.entries(files).filter(([f]) => /\.sql$/i.test(f)).map(([f, sql]) => [f, checksum(sql)]));
  writeFileSync(join(dir, 'checksums.json'), JSON.stringify(pinned));
  return { url: pathToFileURL(`${dir}/`), done: () => rmSync(dir, { recursive: true, force: true }) };
}

function loadFrom(files: Record<string, string>, pins?: Record<string, string>) {
  const dir = migrationsDir(files, pins);
  try { return loadMigrations(dir.url); } finally { dir.done(); }
}

test('a misnamed .sql file in the migrations directory is an error, not skipped', () => {
  for (const bad of ['0002_add-query-kind-index.sql', '0002_AddIndex.sql', '0002_add_index.SQL', '2_add_index.sql']) {
    const dir = migrationsDir({ '0001_first.sql': 'create table t (n int)', 'baseline.sql': 'select 1', [bad]: 'select 1', 'notes.txt': 'not sql' });
    try {
      expect(() => loadMigrations(dir.url)).toThrow(`${bad} isn't named NNNN_lower_snake_case.sql`);
    } finally { dir.done(); }
  }
  const good = migrationsDir({ '0001_first.sql': 'select 1', '0002_second_one.sql': 'select 2', 'baseline.sql': 'select 0', 'notes.txt': '' });
  try {
    expect(loadMigrations(good.url).map((m) => `${m.version} ${m.name}`)).toStrictEqual(['1 first', '2 second_one']);
  } finally { good.done(); }
});

test('Kolab refuses a database whose applied migration has since been edited, naming the file', async () => {
  await withDb(async (db) => {
    await migrate(db, { migrations: [m1, m2] });
    const edited = m(1, `create table t (n int not null, email text)`);
    expect(await rejection(migrate(db, { migrations: [edited, m2] })))
      .toMatch(/migration 0001_m1\.sql has changed since it was applied to this database/);
  });
});

test('editing the shipped 0001 is caught on a baselined database too', async () => {
  await withDb(async (db) => {
    await db.exec(BEFORE_MIGRATIONS);
    await migrate(db);
    const edited = { ...MIGRATIONS[0], sql: `${MIGRATIONS[0].sql}\nalter table actor add column email text;` };
    expect(await rejection(migrate(db, { migrations: [edited, ...MIGRATIONS.slice(1)] }))).toMatch(/0001_schema\.sql has changed/);
  });
});

test('a later migration granting on all tables leaves kj_migration alike on fresh and upgraded databases', async () => {
  const grantAll = m(versions.length + 1, `grant select on all tables in schema public to kj_agent, kj_system`);
  const later = [...MIGRATIONS, grantAll];
  const acl = async (db: Db) => (await db.query<{ acl: string | null }>(
    `select relacl::text as acl from pg_class where oid = 'kj_migration'::regclass`)).rows[0].acl ?? '';
  const fresh = await withDb(async (db) => { await migrate(db, { migrations: later }); return { acl: await acl(db), schema: await schemaOf(db) }; });
  const upgraded = await withDb(async (db) => {
    await migrate(db);
    expect((await migrate(db, { migrations: later })).applied).toStrictEqual([grantAll.version]);
    return { acl: await acl(db), schema: await schemaOf(db) };
  });
  expect(upgraded).toStrictEqual(fresh);
  expect(fresh.acl).not.toMatch(/kj_agent|kj_system|[{,]=/);
});

test('a migration that controls the transaction is refused before anything runs', async () => {
  for (const sql of [
    'create table t (n int); commit; create table u (n int)',
    'BEGIN; create table t (n int)',
    'create table t (n int);\n  rollback',
    'savepoint s; create table t (n int)',
    'release s',
    'end',
    'start transaction',
  ]) {
    await withDb(async (db) => {
      expect(await rejection(migrate(db, { migrations: [m(1, sql)] }))).toMatch(/0001_m1\.sql controls the transaction/);
      expect((await db.query<{ t: string | null }>(`select to_regclass('public.t')::text as t`)).rows[0].t).toBeNull();
    });
  }
  const dir = migrationsDir({ '0001_first.sql': 'create table t (n int);\ncommit;' });
  try { expect(() => loadMigrations(dir.url)).toThrow('0001_first.sql controls the transaction'); } finally { dir.done(); }
});

test('begin, end and commit inside comments, strings and dollar-quoted bodies are not transaction control', () => {
  expect(statements(`
    -- commit; begin;
    /* rollback; */
    do $$ begin create role r; exception when others then null; end $$;
    create function f() returns text language sql as $body$ select 'commit;' $body$;
    insert into t values ('it''s; commit'), ("end;");
  `).map((s) => s.split(/\s+/)[0])).toStrictEqual(['do', 'create', 'insert']);
  // The shipped files pass, which loading them at import already proved.
  expect(MIGRATIONS.length).toBeGreaterThan(0);
  expect(BASELINE.length).toBeGreaterThan(0);
});

test('every shipped migration file matches its pinned checksum, and every file is pinned', () => {
  // Databases already record these files' checksums. Changing a pin means every one of them
  // stops opening, so a new migration adds a pin and never changes one (README.md, "Changing the schema").
  const dir = new URL('../../db/src/migrations/', import.meta.url);
  const pinned = JSON.parse(readFileSync(new URL('checksums.json', dir), 'utf8')) as Record<string, string>;
  const files = readdirSync(dir).filter((f) => /\.sql$/i.test(f)).sort();
  expect(Object.keys(pinned).sort()).toStrictEqual(files);
  for (const file of files) {
    expect(`${file} ${checksum(readFileSync(new URL(file, dir), 'utf8'))}`).toBe(`${file} ${pinned[file]}`);
  }
  expect(pinned['0001_schema.sql']).toBe('a2cc436568d0741b06261fe0f79e2b389f5a490668cebd731c66105bcf664947');
});

test("an escape string's backslashed quote doesn't hide transaction control", () => {
  expect(statements(String.raw`select E'\''; commit; select 'x';`).map((s) => s.split(/\s+/)[0])).toStrictEqual(['select', 'commit', 'select']);
  expect(statements(String.raw`select e'a\\'; commit`).map((s) => s.split(/\s+/)[0])).toStrictEqual(['select', 'commit']);
  // An identifier ending in e, followed by a plain string, is not an escape string.
  expect(statements(String.raw`select name'\'; commit; select '\'`).map((s) => s.split(/\s+/)[0])).toStrictEqual(['select', 'commit', 'select']);
});

test("a $ inside an identifier doesn't start a dollar quote that hides transaction control", () => {
  expect(statements('select 1 as q$t$; commit; select 1 as r$t$;').map((s) => s.split(/\s+/)[0])).toStrictEqual(['select', 'commit', 'select']);
  expect(statements('select $t$ a; commit $t$; commit').map((s) => s.split(/\s+/)[0])).toStrictEqual(['select', 'commit']);
});

test('nested block comments are skipped whole', () => {
  expect(statements('/* outer /* inner */ still a comment; commit; */ select 1').map((s) => s.split(/\s+/)[0])).toStrictEqual(['select']);
});

test('Kolab loads only files pinned in checksums.json, and only as pinned', () => {
  const files = { '0001_first.sql': 'select 1', '0002_add_x.sql': 'select 2', 'baseline.sql': 'select 0' };
  const pins = Object.fromEntries(Object.entries(files).map(([f, sql]) => [f, checksum(sql)]));
  expect(loadFrom(files, pins).map((m) => m.version)).toStrictEqual([1, 2]);

  // A draft left in the working tree, which the release would zip.
  const { '0002_add_x.sql': _draft, ...shipped } = pins;
  expect(thrown(() => loadFrom(files, shipped))).toMatch(/0002_add_x\.sql isn't in checksums\.json; add its sha256 there to ship it/);
  // A shipped file edited, even by a comment, and an edited baseline.
  expect(thrown(() => loadFrom({ ...files, '0001_first.sql': 'select 1 -- tidied' }, pins))).toMatch(/0001_first\.sql doesn't match its sha256 in checksums\.json/);
  expect(thrown(() => loadFrom({ ...files, 'baseline.sql': 'select 00' }, pins))).toMatch(/baseline\.sql doesn't match its sha256/);
  // A shipped file deleted, and no pins at all.
  const { '0002_add_x.sql': _gone, ...fewer } = files;
  expect(thrown(() => loadFrom(fewer, pins))).toMatch(/checksums\.json pins 0002_add_x\.sql, which is missing/);
  const bare = mkdtempSync(join(tmpdir(), 'konjir-migrations-'));
  try { expect(thrown(() => loadMigrations(pathToFileURL(`${bare}/`)))).toMatch(/can't read checksums\.json/); } finally { rmSync(bare, { recursive: true }); }
});

test('two migrations with the same number are named, not reported as a gap', () => {
  expect(thrown(() => loadFrom({ '0001_a.sql': 'select 1', '0002_b.sql': 'select 2', '0002_c.sql': 'select 3' })))
    .toMatch(/0002_b\.sql and 0002_c\.sql share version 2; renumber the newer one/);
});

test('a failing baseline names baseline.sql, and keeps the cause', async () => {
  await withDb(async (db) => {
    await db.exec(BEFORE_MIGRATIONS);
    let error: Error | undefined;
    try { await migrate(db, { baseline: 'alter table nowhere add column x int' }); } catch (e) { error = e as Error; }
    expect(String(error)).toMatch(/^Error: migration baseline\.sql failed: .*nowhere/);
    expect(String(error!.cause)).toMatch(/nowhere/);
    expect((await db.query<{ t: string | null }>(`select to_regclass('public.kj_migration')::text as t`)).rows[0].t).toBeNull();
  });
});

test('a begin atomic function body is refused, with the dollar-quoted way to write it', async () => {
  const atomic = 'create function f() returns int language sql begin atomic select 1; end;';
  await withDb(async (db) => {
    expect(await rejection(migrate(db, { migrations: [m(1, atomic)] })))
      .toMatch(/0001_m1\.sql controls the transaction \(end\).*write the body dollar-quoted/);
    const quoted = 'create function f() returns int language sql as $$ select 1 $$;';
    expect((await migrate(db, { migrations: [m(1, quoted)] })).applied).toStrictEqual([1]);
  });
});

test('databases on one cluster each migrate, with the kj_ roles another one made', async () => {
  // On Postgres the roles are the cluster's: the first database made them, and the second finds them.
  const [a, b] = [await persistentStore(), await persistentStore()];
  await withDb(async (db) => { await migrate(db); }, a);
  await withDb(async (db) => {
    expect((await migrate(db)).applied).toStrictEqual(versions);
    // Kolab's login can still switch into both.
    await db.transaction(async (tx) => { await tx.exec('set local role kj_agent'); await tx.exec('set local role kj_system'); });
  }, b);
});

test('on Postgres, the suite runs as a login that is not a superuser, as on RDS', async () => {
  await withDb(async (db, store) => {
    if (!store.databaseUrl) return;   // PGlite: closed before its first query, which closes it all the same
    const r = await db.query<{ rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean }>(
      `select rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user`);
    expect(r.rows[0]).toStrictEqual({ rolsuper: false, rolcreaterole: true, rolcreatedb: true });
  });
});

// ---- 0027: typed konstruct kinds (W4.1; D77, D78, D79) ---------------------------------------


// ---- 0029: work-package fields (W5.1a; PLN1, PLN2, D98) ------------------------------------------

// ---- 0030: work state, events and the lease (W5.1b; PLN4, PLN5, PLN12–PLN15, D98) ----------------

// ---- 0031: submitting, reviewing and delivering work (W5.1c; PLN16, PLN18, VER17, D98) --------------

// ---- 0032: repositories, and evidence tied to them (W5.2a; KON7, D98 rulings 1 and 2) -----------------

// ---- 0033: work planned in the binding (W5.1d; KON5, PLN1, PLN2, PLN4, D104) -----------------------------

// ---- 0039: questions, marks and spec elements as job items (W5.11; JOB6, D108) -----------------

// ---- 0040: sessions per machine (W6.1; D103, ENF4, DEL7) -------------------------------------------

/** Takes a database at 0040 back to 0039 by hand, as 0040 found it: what 0040 adds dropped, and one_open_session_per_actor back. */
const UNDO_0040 = `drop index one_open_session_per_machine;
  drop trigger session_machine on session;
  drop function kj_session_machine();
  alter table session drop constraint session_machine_open;
  alter table session drop column machine_key, drop column place, drop column last_used_at;
  create unique index one_open_session_per_actor on session(actor_id) where ended_at is null;
  delete from kj_migration where version = 40;`;

test('a database at 0039 with open and ended sessions reaches 0040: each open one is given its machine, agents\' all `agent`, and everyone stays signed in (D103)', async () => {
  const store = await persistentStore();
  const seeded = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'machine_sessions');
  expect(MIGRATIONS[at].version).toBe(40);
  let konnect = await TestKonnect.open(seeded);
  const s = { alice: '', bob: '', agent: '', carol: '', client: '' };
  try {
    await people(konnect, 'alice');
    await people(konnect, ['bob', 'carol']);
    await konnect.addActor('alice-pm', { owner: 'alice' });
    await konnect.grant('test', 'alice-pm', 'write');
    // Alice signed in through an app; bob and her agent with tokens an admin opened; carol's ended.
    const { createHash, randomBytes } = await import('node:crypto');
    s.client = (await konnect.registerClient({ name: 'konjir CLI', redirectUris: ['http://127.0.0.1:9/cb'] })).id;
    const verifier = randomBytes(32).toString('base64url');
    const begun = await konnect.beginAuthorization({ provider: 'github', clientId: s.client, redirectUri: 'http://127.0.0.1:9/cb', codeChallenge: createHash('sha256').update(verifier).digest('base64url') });
    const { csrf } = await konnect.identifyAuthorization(begun.binding, begun.state, 'alice');
    const { code } = await konnect.consent(begun.binding, csrf, { as: { kind: 'self' }, team: 'test' });
    s.alice = (await konnect.exchangeCode({ code, clientId: s.client, redirectUri: 'http://127.0.0.1:9/cb', codeVerifier: verifier })).accessToken;
    s.bob = await konnect.openSession('bob');
    s.agent = await konnect.openSession('alice-pm');
    s.carol = await konnect.openSession('carol');
    await konnect.endSession(s.carol);
  } finally { await konnect.close(); }
  await at0068(seeded, store);

  await withDb(async (db) => {
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    await db.exec(UNDO_0055);
    await db.exec(UNDO_0054);
    await db.exec(UNDO_0053);
    await db.exec(UNDO_0052);
    await db.exec(UNDO_0051);
    await db.exec(UNDO_0050);
    await db.exec(UNDO_0049);
    await db.exec(UNDO_0048);
    await db.exec(UNDO_0047);
    await db.exec(UNDO_0046);
    await db.exec(UNDO_0045);
    await db.exec(UNDO_0044);
    await db.exec(UNDO_0043);
    await db.exec(UNDO_0042);
    await db.exec(UNDO_0041);
    await db.exec(UNDO_0040);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83] });
    expect((await db.query(`select actor_id, machine_key, place, last_used_at from session order by actor_id`)).rows).toStrictEqual([
      { actor_id: 'alice', machine_key: `client:${s.client}`, place: null, last_used_at: null },
      { actor_id: 'alice-pm', machine_key: 'agent', place: null, last_used_at: null },
      { actor_id: 'bob', machine_key: 'token', place: null, last_used_at: null },
      { actor_id: 'carol', machine_key: null, place: null, last_used_at: null },
    ]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0040_machine_sessions\.sql, which this release of konnect doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  // Everyone is still signed in; each machine's next sign-in replaces only its own.
  konnect = await TestKonnect.open(store);
  try {
    for (const t of [s.alice, s.bob, s.agent]) expect(await konnect.sessionOpen(t)).toBe(true);
    expect(await rejection(konnect.openSession('alice-pm'))).toMatch(/already has an open session/);
    expect(await rejection(konnect.openSession('bob'))).toMatch(/already has an open session/);
    const more = await konnect.openSession('alice');   // a token beside her sign-in through the app: another machine
    for (const t of [s.alice, s.bob, more]) expect(await konnect.sessionOpen(t)).toBe(true);
  } finally { await konnect.close(); }
});

// ---- 0041: a kolab's autonomy policy (W6.2; AUT1–AUT5, AUT7, VER13; POL1–POL4) --------------------

/** Takes a database at 0041 back to 0040 by hand, as 0041 found it: what 0041 adds dropped, and what it replaces as 0032 and 0007 wrote it. */
const UNDO_0041 = `drop table kolab_policy;
  alter table query drop column answer_cites;
  drop index one_open_request_per_reviewer;
  alter table review_request drop constraint review_request_product;
  alter table review_request drop column product;
  create unique index one_open_request_per_reviewer on review_request(version_id, reviewer_id) where state = 'open';
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
    ('grant.set', 'grant.removed', 'member.set', 'member.removed',
     'team_member.added', 'team_member.removed', 'outbox.retried',
     'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
     'work_lease.set', 'repository.registered', 'repository.archived'));
  delete from kj_migration where version = 41;`;

// ---- 0042: a ruling's ref, and when it was recorded (W6.3; D15, D104, D109) --------------------------

/** Takes a database at 0042 back to 0041 by hand, as 0042 found it. */
const UNDO_0042 = `drop index ruling_ref_per_kolab;
  alter table ruling drop constraint ruling_ruled_since;
  alter table ruling drop column ref;
  alter table ruling drop column recorded_at;
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
    ('grant.set', 'grant.removed', 'member.set', 'member.removed',
     'team_member.added', 'team_member.removed', 'outbox.retried',
     'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
     'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set'));
  delete from kj_migration where version = 42;`;

// ---- 0043: an admin's own session runs the admin verbs, with no raising (W6.5; D111) ---------------

/** Takes a database at 0043 back to 0042 by hand, as 0043 found it: what it drops, as 0026 wrote it. */
const UNDO_0043 = `alter table session add column admin_until timestamptz;
  create table admin_raise (
    id           text primary key check (id ~ '^[A-Za-z0-9_-]{43}$'),
    session_id   text not null references session(id),
    actor_id     text not null references actor(id),
    created_at   timestamptz not null default clock_timestamp(),
    expires_at   timestamptz not null,
    completed_at timestamptz,
    cancelled_at timestamptz,
    constraint admin_raise_used_once check (completed_at is null or cancelled_at is null)
  );
  create index admin_raise_expires on admin_raise(expires_at);
  alter table admin_raise enable row level security;
  revoke all on admin_raise from public;
  revoke all on admin_raise from kj_agent, kj_system;
  alter table oauth_request add column raise_id text references admin_raise(id) on delete cascade;
  delete from kj_migration where version = 43;`;

test('a database at 0042 with raised sessions, raise requests and past raises in its audit log reaches 0043: what raising stored goes, a raise\'s sign-in with it, and everything else is kept (W6.5, D111)', async () => {
  const store = await persistentStore();
  const seeded = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'admins_without_raising');
  expect(MIGRATIONS[at].version).toBe(43);
  let konnect = await TestKonnect.open(seeded);
  try {
    await people(konnect, 'lee');
    await konnect.makeAdmin('lee');
    await konnect.openSession('lee');
    await konnect.beginAuthorization({ provider: 'github', clientId: 'konjir-web', redirectUri: 'http://127.0.0.1:9/cb', codeChallenge: 'c'.repeat(43) });
    await konnect.db.query(`insert into audit_event(action, subject, detail, done_by) values ('admin.elevated', 'lee', '{"session":"s"}', 'lee'), ('admin.lowered', 'lee', '{"session":"s"}', 'lee')`);
  } finally { await konnect.close(); }
  await at0068(seeded, store);

  await withDb(async (db) => {
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    await db.exec(UNDO_0055);
    await db.exec(UNDO_0054);
    await db.exec(UNDO_0053);
    await db.exec(UNDO_0052);
    await db.exec(UNDO_0051);
    await db.exec(UNDO_0050);
    await db.exec(UNDO_0049);
    await db.exec(UNDO_0048);
    await db.exec(UNDO_0047);
    await db.exec(UNDO_0046);
    await db.exec(UNDO_0045);
    await db.exec(UNDO_0044);
    await db.exec(UNDO_0043);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    const session = (await db.query<{ id: string }>(`select id from session where actor_id = 'lee' and ended_at is null`)).rows[0].id;
    await db.query(`update session set admin_until = now() + interval '10 minutes' where id = $1`, [session]);
    await db.query(`insert into admin_raise(id, session_id, actor_id, expires_at) values ($1, $2, 'lee', now() + interval '10 minutes')`, ['r'.repeat(43), session]);
    await db.query(`insert into oauth_request(id, state_key, provider, client_id, redirect_uri, code_challenge, expires_at, raise_id)
      values ($1, $2, 'github', 'konjir-raise', 'http://127.0.0.1:9/oauth/raise', $3, now() + interval '10 minutes', $4)`, ['b'.repeat(43), 's'.repeat(43), 'c'.repeat(43), 'r'.repeat(43)]);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83] });
    expect((await db.query(`select client_id from oauth_request`)).rows).toStrictEqual([{ client_id: 'konjir-web' }]);
    expect((await db.query(`select to_regclass('admin_raise') as t`)).rows).toStrictEqual([{ t: null }]);
    for (const [table, column] of [['session', 'admin_until'], ['oauth_request', 'raise_id']]) {
      expect((await db.query(`select 1 from information_schema.columns where table_name = $1 and column_name = $2`, [table, column])).rows).toStrictEqual([]);
    }
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0043_admins_without_raising\.sql, which this release of konnect doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  konnect = await TestKonnect.open(store);
  try {
    expect((await konnect.auditLog({ subject: 'lee' })).filter((e) => e.action === 'admin.elevated' || e.action === 'admin.lowered').map((e) => e.action).sort()).toStrictEqual(['admin.elevated', 'admin.lowered']);
    expect(await konnect.isAdmin('lee')).toBe(true);
  } finally { await konnect.close(); }
});

const UNDO_0044 = `delete from kj_migration where version = 44;`;

const UNDO_0045 = `alter table delta drop column top_level;
  delete from kj_migration where version = 45;`;

const UNDO_0046 = `alter table query drop column handed_off_at, drop column handed_off_job_id;
  delete from kj_migration where version = 46;`;

/** 0047 undone: kj_work_valid as 0033 wrote it, and no approved, release evidence or release_recorded event. */
const UNDO_0047 = String.raw`create or replace function kj_work_valid(w jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog, public, pg_temp as $$
declare d date;
begin
  if w is null then return true; end if;
  if jsonb_typeof(w) <> 'object' then return false; end if;
  if exists (select 1 from jsonb_object_keys(w) k
              where k not in ('done_when', 'depends_on', 'size', 'milestone', 'target_date', 'repo')) then
    return false;
  end if;
  if w ? 'done_when' and (jsonb_typeof(w->'done_when') <> 'string' or char_length(w->>'done_when') not between 1 and 4000) then
    return false;
  end if;
  if w ? 'depends_on' then
    if jsonb_typeof(w->'depends_on') <> 'array' or jsonb_array_length(w->'depends_on') not between 1 and 50 then return false; end if;
    if exists (select 1 from jsonb_array_elements(w->'depends_on') x where jsonb_typeof(x) <> 'string' or x #>> '{}' = '') then
      return false;
    end if;
    if (select count(distinct x #>> '{}') from jsonb_array_elements(w->'depends_on') x) <> jsonb_array_length(w->'depends_on') then
      return false;
    end if;
  end if;
  if w ? 'size' and (jsonb_typeof(w->'size') <> 'string' or w->>'size' not in ('S', 'M', 'L')) then
    return false;
  end if;
  if w ? 'milestone' and w->'milestone' <> 'true'::jsonb then return false; end if;
  if w ? 'repo' and (jsonb_typeof(w->'repo') <> 'string' or char_length(w->>'repo') not between 1 and 200) then
    return false;
  end if;
  if w ? 'target_date' then
    if not w ? 'milestone' or jsonb_typeof(w->'target_date') <> 'string' or w->>'target_date' !~ '^\d{4}-\d{2}-\d{2}$' then
      return false;
    end if;
    begin
      d := (w->>'target_date')::date;
    exception when others then
      return false;
    end;
    if to_char(d, 'YYYY-MM-DD') <> w->>'target_date' then return false; end if;
  end if;
  return true;
end
$$;
  drop trigger work_approved on work_package;
  drop function kj_work_approved();
  alter table work_package drop constraint work_package_approved, drop column approved;
  alter table evidence drop constraint evidence_release, drop constraint evidence_kind_check;
  alter table evidence add constraint evidence_kind_check check (kind in ('commit', 'pull_request', 'test_run'));
  alter table work_event drop constraint work_event_kind_check;
  alter table work_event add constraint work_event_kind_check check (kind in
    ('added', 'removed', 'restored', 'pulled', 'released', 'reassigned', 'lapsed',
     'evidence', 'submitted', 'approved', 'changes_requested', 'done_unreviewed', 'reopened', 'confirmed',
     'milestone_done', 'milestone_reopened', 'at_risk'));
  delete from kj_migration where version = 47;`;

/** Takes a database at 0048 back to 0047: evidence carries no acceptance checks. */
const UNDO_0048 = String.raw`create or replace function kj_evidence_fixed() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_user = 'kj_system' and old.redacted_at is null and new.redacted_at is not null
     and new.redacted_by is not null and btrim(new.redacted_by) <> '' and new.title is null and new.files is null
     and (new.id, new.kolab_id, new.binding_node_id, new.element_id, new.event_id, new.kind, new.ref, new.url, new.recorded_by, new.at,
          new.repository_id, new.before_repositories)
         is not distinct from
         (old.id, old.kolab_id, old.binding_node_id, old.element_id, old.event_id, old.kind, old.ref, old.url, old.recorded_by, old.at,
          old.repository_id, old.before_repositories) then
    return new;
  end if;
  raise exception 'evidence: evidence is never edited or removed (PLN5); only Kolab redacts its text' using errcode = 'check_violation';
end
$$;
  alter table evidence drop constraint evidence_checks, drop column checks;
  drop function kj_evidence_checks_valid(jsonb);
  delete from kj_migration where version = 48;`;

/** Takes a database at 0052 back to 0051: no channels, and a new kolab gets none. */
const UNDO_0052 = String.raw`drop trigger kolab_general on kolab;
  drop function kj_kolab_general();
  drop table channel_read;
  drop table channel_mention;
  drop table channel_message;
  drop table channel_follow;
  drop table kolab_chat;
  drop table message_run;
  drop table kolab_chat_agent;
  drop table channel;
  drop function kj_channel_fixed();
  delete from kj_migration where version = 52;`;

test('a database at 0051 with kolabs, one archived, reaches 0052: each has general, made with no maker, and a kolab made after gets its own', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'channels');
  expect(MIGRATIONS[at].version).toBe(52);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    await db.exec(UNDO_0055);
    await db.exec(UNDO_0054);
    await db.exec(UNDO_0053);
    await db.exec(UNDO_0052);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.query(`insert into account(id, kind, name, created_by) values ('acme', 'organization', 'Acme', 'admin')`);
    await db.query(`insert into kolab(id, owner_id, title, created_by, archived_at) values ('hub', 'acme', 'Hub', 'admin', null), ('old', 'acme', 'Old', 'admin', now())`);

    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select id, kolab_id, name, made_by from channel order by kolab_id`)).rows).toStrictEqual([
      { id: 'general:hub', kolab_id: 'hub', name: 'general', made_by: null },
      { id: 'general:old', kolab_id: 'old', name: 'general', made_by: null },
    ]);
    await db.query(`insert into kolab(id, owner_id, title, created_by) values ('new', 'acme', 'New', 'admin')`);
    expect((await db.query(`select name from channel where kolab_id = 'new'`)).rows).toStrictEqual([{ name: 'general' }]);
    // Each kolab has its count of agent messages in a row, at none, and the default cap.
    expect((await db.query(`select kolab_id, person_seq::int as person_seq, agent_reply_cap, cap_set_by from kolab_chat order by kolab_id`)).rows).toStrictEqual(
      ['hub', 'new', 'old'].map((kolab_id) => ({ kolab_id, person_seq: 0, agent_reply_cap: 100, cap_set_by: null })));
    // Only general is made by no one.
    expect(await rejection(db.query(`insert into channel(id, kolab_id, name) values ('c', 'hub', 'other')`))).toMatch(/channel_made_by/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0052_channels\.sql, which this release of konnect doesn't know/);
  });
});

/** Takes a database at 0051 back to 0050: no work package is found built. */
const UNDO_0051 = String.raw`alter table work_package drop constraint work_package_found_built;
  drop trigger work_found_built on work_package;
  drop function kj_work_found_built();
  alter table work_package drop column found_built;
  delete from kj_migration where version = 51;`;

/** Takes a database at 0050 back to 0049: no messages, and the rate budget counts asks and drafts alone, as 0025 made it. */
const UNDO_0050 = String.raw`drop table message_receipt;
  drop table message;
  drop function kj_message_fixed();
  alter table rate_event drop constraint rate_event_kind_check;
  alter table rate_event add constraint rate_event_kind_check check (kind in ('ask', 'draft'));
  create or replace function kj_rate_use(p_hold text) returns void
language plpgsql volatile security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_parts text[] := regexp_match(p_hold, '^(ask|draft):(.+):[0-9a-f]{32}$');
begin
  if v_parts is null then raise exception 'not a rate hold: %', p_hold; end if;
  insert into public.rate_event(id, owner_id, kind, held) values (p_hold, v_parts[2], v_parts[1], false)
    on conflict (id) do update set held = false;
end $$;
  delete from kj_migration where version = 50;`;

/** Takes a database at 0049 back to 0048: no node_name, and a node's id and name fixed as 0008 wrote it. */
const UNDO_0049 = String.raw`drop trigger node_named on node;
  drop function kj_node_named();
  drop table node_name;
  drop function kj_node_name_kept();
  create or replace function kj_node_name_fixed() returns trigger
language plpgsql as $$
begin
  if new.name is distinct from old.name or new.id is distinct from old.id then
    raise exception 'node: a node''s id and name never change once written' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
  alter table node add constraint node_id_name_check check (id = name or id ~ '^~[0-9A-HJKMNP-TV-Z]{26}$');
  delete from kj_migration where version = 49;`;

/** Takes a database at 0053 back to 0052: no invitations by account. */
const UNDO_0053 = String.raw`drop table kolab_invitation;
  delete from kj_migration where version = 53;`;

test('a database at 0052 reaches 0053: invitations by account, a new table, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'kolab_invitations');
  expect(MIGRATIONS[at].version).toBe(53);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    await db.exec(UNDO_0055);
    await db.exec(UNDO_0054);
    await db.exec(UNDO_0053);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    // At most one of accepted, declined and withdrawn, each with who did it.
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    const add = (id: string, extra = '') => db.exec(`insert into kolab_invitation(id, kolab_id, provider, subject, login, level, invited_by${extra ? `, ${extra.split('=')[0]}` : ''})
      values ('${id}', 'anns', 'github', '22', 'bob', 'read', 'ann'${extra ? `, ${extra.split('=')[1]}` : ''})`);
    await add('ivt_aaaaaaaaaaaaaaaa');
    expect(await rejection(add('ivt_bbbbbbbbbbbbbbbb'))).toMatch(/kolab_invitation_open/);
    expect(await rejection(add('ivt_cccccccccccccccc', 'accepted_at=now()'))).toMatch(/kolab_invitation_accepted/);
    expect(await rejection(db.exec(`update kolab_invitation set declined_at = now(), declined_by = 'ann', withdrawn_at = now(), withdrawn_by = 'ann'`))).toMatch(/kolab_invitation_once/);
    expect(await rejection(add('nope'))).toMatch(/kolab_invitation_id_check/);
  });
});

const UNDO_0054 = String.raw`drop table kolab_lease;
  delete from kj_migration where version = 54;`;

test('a database at 0053 reaches 0054: leases, a new table, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'kolab_leases');
  expect(MIGRATIONS[at].version).toBe(54);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    await db.exec(UNDO_0055);
    await db.exec(UNDO_0054);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    const add = (name: string, extra = '') => db.exec(`insert into kolab_lease(kolab_id, name, holder, expires_at${extra ? `, ${extra.split('=')[0]}` : ''})
      values ('anns', '${name}', 'ann', now() + interval '1 minute'${extra ? `, ${extra.split('=')[1]}` : ''})`);
    await add('apps/server/src/x.ts');
    // One row per name in a kolab: of two claimants of a free name, one wins.
    expect(await rejection(add('apps/server/src/x.ts'))).toMatch(/kolab_lease_pkey/);
    expect(await rejection(add('a b'))).toMatch(/kolab_lease_name_check/);
    expect(await rejection(add('x'.repeat(201)))).toMatch(/kolab_lease_name_check/);
    expect(await rejection(add('n', `note='${'x'.repeat(201)}'`))).toMatch(/kolab_lease_note_check/);
    expect(await rejection(add('e', 'ended_at=now()'))).toMatch(/kolab_lease_ended/);
  });
});

const UNDO_0055 = String.raw`drop table kolab_host_request;
  drop table kolab_host;
  drop function kj_host_labels_valid(text[]);
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
    ('grant.set', 'grant.removed', 'member.set', 'member.removed',
     'team_member.added', 'team_member.removed', 'outbox.retried',
     'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
     'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated'));
  delete from kj_migration where version = 55;`;

test('a database at 0054 reaches 0055: hosts, two new tables, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'kolab_hosts');
  expect(MIGRATIONS[at].version).toBe(55);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    await db.exec(UNDO_0055);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    const key = 'k'.repeat(43);
    const host = (owner: string, name: string, set: Record<string, string> = {}) => {
      const cols: Record<string, string> = { kolab_id: `'anns'`, owner: `'${owner}'`, name: `'${name}'`, instance: `'${'a'.repeat(16)}'`, public_key: `'${key}'`, started_at: 'now()', seen_at: 'now()', ...set };
      return db.exec(`insert into kolab_host(${Object.keys(cols).join(', ')}) values (${Object.values(cols).join(', ')})`);
    };
    await host('ann', 'laptop');
    // One host per person and name in a kolab; another person's of the same name is another host.
    expect(await rejection(host('ann', 'laptop'))).toMatch(/kolab_host_pkey/);
    await host('bo', 'laptop');
    expect(await rejection(host('ann', 'Laptop'))).toMatch(/kolab_host_name_check/);
    expect(await rejection(host('ann', 'x'.repeat(41)))).toMatch(/kolab_host_name_check/);
    expect(await rejection(host('ann', 'i', { instance: `'XYZ'` }))).toMatch(/kolab_host_instance_check/);
    expect(await rejection(host('ann', 'k', { public_key: `'short'` }))).toMatch(/kolab_host_public_key_check/);
    expect(await rejection(host('ann', 'f', { folder: `E'two\\nlines'` }))).toMatch(/kolab_host_folder_check/);
    expect(await rejection(host('ann', 'f', { folder: `'${'f'.repeat(401)}'` }))).toMatch(/kolab_host_folder_check/);
    expect(await rejection(host('ann', 'a', { agents: `array['Claude']` }))).toMatch(/kolab_host_agents_check/);
    expect(await rejection(host('ann', 'a', { agents: `array['a', null]` }))).toMatch(/kolab_host_agents_check/);
    expect(await rejection(host('ann', 'a', { running: `array_fill('a'::text, array[101])` }))).toMatch(/kolab_host_running_check/);
    await host('ann', 'full', { agents: `array_fill('a'::text, array[100])`, folder: `'/home/ann'` });

    const request = (id: string, set: Record<string, string> = {}) => {
      const cols: Record<string, string> = { id: `'${id}'`, kolab_id: `'anns'`, owner: `'ann'`, host: `'laptop'`, kind: `'start'`, body: `'b'`, created_at: 'now()', expires_at: `now() + interval '1 minute'`, ...set };
      return db.exec(`insert into kolab_host_request(${Object.keys(cols).join(', ')}) values (${Object.values(cols).join(', ')})`);
    };
    await request('a'.repeat(32));
    await request('c'.repeat(32), { kind: `'hello'` });
    expect(await rejection(request('nothex'))).toMatch(/kolab_host_request_id_check/);
    expect(await rejection(request('b'.repeat(32), { kind: `'restart'` }))).toMatch(/kolab_host_request_kind_check/);
    expect(await rejection(request('b'.repeat(32), { body: `repeat('x', 98305)` }))).toMatch(/kolab_host_request_body_check/);
    // A request is to one of its owner's own hosts.
    expect(await rejection(request('b'.repeat(32), { host: `'nowhere'` }))).toMatch(/foreign key/);
    // Answered only once taken, with ok and who answered, and its body emptied.
    expect(await rejection(db.exec(`update kolab_host_request set done_at = now(), ok = true, answered_by = 'ann', body = ''`))).toMatch(/kolab_host_request_done/);
    expect(await rejection(db.exec(`update kolab_host_request set taken_at = now(), done_at = now(), ok = true, answered_by = 'ann'`))).toMatch(/kolab_host_request_done/);
    expect(await rejection(db.exec(`update kolab_host_request set taken_at = now(), done_at = now(), body = ''`))).toMatch(/kolab_host_request_done/);
    expect(await rejection(db.exec(`update kolab_host_request set result = repeat('r', 16385)`))).toMatch(/kolab_host_request_result_check/);
    await db.exec(`update kolab_host_request set taken_at = now(), done_at = now(), ok = true, answered_by = 'ann', body = '', result = 'r'`);
    // A host's requests go with it.
    await db.exec(`delete from kolab_host where owner = 'ann' and name = 'laptop'`);
    expect((await db.query(`select count(*)::int as n from kolab_host_request`)).rows[0]).toStrictEqual({ n: 0 });
    // The audit log takes host.ended.
    await db.exec(`insert into audit_event(action, kolab_id, subject, detail, done_by) values ('host.ended', 'anns', 'ann', '{"host": "laptop"}', 'ann')`);
  });
});

const UNDO_0056 = String.raw`create or replace function kj_channel_fixed() returns trigger
language plpgsql as $$
begin
  raise exception '%: a channel, its messages and their mentions are never edited or removed', tg_table_name using errcode = 'check_violation';
end
$$;
create or replace function kj_message_fixed() returns trigger
language plpgsql as $$
begin
  raise exception '%: a message and its receipt are never edited or removed', tg_table_name using errcode = 'check_violation';
end
$$;
  drop function kj_erasing(text);
  alter table audit_event add constraint audit_event_kolab_id_fkey foreign key (kolab_id) references kolab(id);
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
    ('grant.set', 'grant.removed', 'member.set', 'member.removed',
     'team_member.added', 'team_member.removed', 'outbox.retried',
     'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
     'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
     'host.ended'));
  delete from kj_migration where version = 56;`;

test('a database at 0055 reaches 0056: messages may be deleted only while their kolab is erased, and the audit log outlives a kolab', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'erase_kolab');
  expect(MIGRATIONS[at].version).toBe(56);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    await db.exec(UNDO_0056);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query<{ e: boolean }>(`select kj_erasing('anns') as e`)).rows[0].e).toBe(false);
  });
});

const UNDO_0057 = String.raw`drop index message_to_from;
  drop index message_from_to;
  delete from kj_migration where version = 57;`;

test('a database at 0056 with messages reaches 0057: two indexes for conversations, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'conversations');
  expect(MIGRATIONS[at].version).toBe(57);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    await db.exec(UNDO_0057);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    await db.exec(`insert into message(id, kolab_id, sent_by, sent_to, body) values ('m1', 'anns', 'ann', 'bo', 'hi'), ('m2', 'anns', 'bo', 'ann', 'hello')`);
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select id, sent_by from message order by id`)).rows).toStrictEqual([{ id: 'm1', sent_by: 'ann' }, { id: 'm2', sent_by: 'bo' }]);
  });
});

test('a database at 0059 reaches 0060: a person\'s account may be deleted, for good, re-keyed to an opaque id that every row carries, its old names retired, and a deleted account\'s rows kept as a tombstone', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'delete_account');
  expect(MIGRATIONS[at].version).toBe(60);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    // People and an agent from before, none deleted; a kolab of Bo's, archived, with what they said there.
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'Ann A.', 'ann'), ('bo', 'user', 'Bo B.', 'bo'), ('acme', 'organization', 'Acme', 'admin')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'Ann A.', 'person', 'ann'), ('bo', 'Bo B.', 'person', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('bo-claude', 'bo-claude', 'agent', 'bo', 'bo')`);
    await db.exec(`insert into identity(provider, subject, actor_id, login, linked_by) values ('github', '22', 'bo', 'bo', 'bo')`);
    await db.exec(`insert into kolab(id, owner_id, title, created_by) values ('bos', 'bo', 'Bo''s', 'bo')`);
    await db.exec(`insert into message(id, kolab_id, sent_by, sent_to, body) values ('01M1', 'bos', 'bo', 'ann', 'Hi Ann'), ('01M2', 'bos', 'bo-claude', 'ann', 'Hi from the agent')`);
    await db.exec(`insert into audit_event(action, kolab_id, subject, detail, done_by) values ('grant.removed', 'bos', 'bo-claude', '{"owner": "bo"}', 'bo')`);
    await db.exec(`insert into notification_pref(kolab_id, actor_id, level) values ('bos', 'bo', 'all'), ('bos', 'ann', 'all')`);
    await db.exec(`update kolab set archived_at = now() where id = 'bos'`);
    // And a live kolab of Ann's, where Bo wrote "bo", and Ann wrote to him.
    await db.exec(`insert into kolab(id, owner_id, title, created_by) values ('anns', 'ann', 'Ann''s', 'ann')`);
    await db.exec(`insert into message(id, kolab_id, sent_by, sent_to, body) values ('01M3', 'anns', 'bo', 'ann', 'bo'), ('01M4', 'anns', 'ann', 'bo', 'Hi Bo')`);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select id, deleted_at from account order by id`)).rows).toStrictEqual([
      { id: 'acme', deleted_at: null }, { id: 'ann', deleted_at: null }, { id: 'bo', deleted_at: null },
    ]);
    expect((await db.query(`select kj_actor_deleted('bo') as bo, kj_actor_deleted('bo-claude') as agent, kj_actor_deleted('nobody') as nobody`)).rows).toStrictEqual([{ bo: false, agent: false, nobody: false }]);
    // Each foreign key to an actor or an account carries a change of its id, but those that hold a
    // generated kind; a person's actor's to their account may wait for the transaction's end.
    const fks = (await db.query<{ fk: string; cascades: boolean; deferrable: boolean }>(
      `select conrelid::regclass::text || '.' || conname as fk, confupdtype = 'c' as cascades, condeferrable as deferrable from pg_constraint
        where contype = 'f' and confrelid in ('actor'::regclass, 'account'::regclass) order by 1`)).rows;
    expect(fks.filter((f) => !f.cascades).map((f) => f.fk)).toStrictEqual([
      'actor.actor_person_is_user', 'kolab_grant.kolab_grant_agent_id_agent_kind_fkey', 'kolab_grant.kolab_grant_user_id_user_kind_fkey',
      'org_member.org_member_org_id_org_kind_fkey', 'org_member.org_member_user_id_user_kind_fkey', 'team.team_org_id_org_kind_fkey',
      'team_member.team_member_user_id_user_kind_fkey',
    ]);
    expect(fks.filter((f) => f.cascades).length).toBeGreaterThan(40);
    expect(fks.filter((f) => f.deferrable).map((f) => f.fk)).toStrictEqual(['actor.actor_person_is_user']);
    // Deleted only with archived, and only a user's account.
    expect(await rejection(db.exec(`update account set deleted_at = now() where id = 'ann'`))).toMatch(/account_deleted_check/);
    expect(await rejection(db.exec(`update account set archived_at = now(), deleted_at = now() where id = 'acme'`))).toMatch(/account_deleted_check/);
    // Rows that are never edited, and an archived kolab's, change only by a re-key, by Kolab's own login.
    expect(await rejection(db.exec(`update message set sent_by = 'ann', sent_to = 'bo' where id = '01M1'`))).toMatch(/never edited or removed/);
    expect(await rejection(db.exec(`begin; select set_config('kj.rekey', '{"bo": "deleted-0123456789ab"}', true); update message set body = 'Edited' where id = '01M1'; commit`))).toMatch(/never edited or removed|nothing in it changes but by the re-key/);
    await db.exec(`rollback`).catch(() => undefined);
    expect(await rejection(db.exec(`begin; select set_config('kj.rekey', '{"bo": "deleted-0123456789ab"}', true); set local role kj_system; update message set sent_by = 'ann' where id = '01M1'; commit`))).toMatch(/never edited|permission denied/);
    await db.exec(`rollback`).catch(() => undefined);
    // Under a re-key, a row changes only in a column that names an actor, and only from an old id
    // to exactly the new one it maps to: no content changes with it, no id goes to another's new
    // one, no other actor's row is touched; an archived kolab takes no insert, and loses only what
    // the deletion scrubs of the person; an id changes by the re-key alone; and a re-key must map
    // to deleted ids.
    const rekey = JSON.stringify({ bo: 'deleted-0123456789ab', 'bo-claude': 'deleted-0123456789ab-1' });
    const underRekey = async (sql: string) => {
      const r = await rejection(db.exec(`begin; select set_config('kj.rekey', '${rekey}', true); ${sql}; commit`));
      await db.exec(`rollback`).catch(() => undefined);
      return r;
    };
    for (const [sql, refused] of [
      // A content column: the body that read "bo" never becomes the new id, with the sender or without.
      [`update message set sent_by = 'bo-claude', body = 'deleted-0123456789ab' where id = '01M3'`, /never edited or removed/],
      [`update audit_event set done_by = 'deleted-0123456789ab', detail = '{"owner": "deleted-0123456789ab", "x": 1}'`, /only ever added to/],
      // The wrong pair: Bo's id to his agent's new one.
      [`update audit_event set done_by = 'deleted-0123456789ab-1'`, /only ever added to/],
      [`update audit_event set detail = '{"owner": "deleted-0123456789ab-1"}'`, /only ever added to/],
      // Another actor's row: Ann's message, Ann's id.
      [`update message set sent_by = 'deleted-0123456789ab' where id = '01M4'`, /never edited or removed/],
      [`update message set sent_to = 'deleted-0123456789ab' where id = '01M3'`, /never edited or removed/],
      // An archived kolab: no insert, no update but a re-key's, no delete of another's row.
      [`insert into message(id, kolab_id, sent_by, sent_to, body) values ('01M9', 'bos', 'ann', 'bo', 'x')`, /kolab bos is archived/],
      [`update notification_pref set level = 'none' where kolab_id = 'bos' and actor_id = 'ann'`, /kolab bos is archived/],
      [`delete from notification_pref where kolab_id = 'bos' and actor_id = 'ann'`, /kolab bos is archived/],
      [`delete from message where kolab_id = 'bos'`, /never edited or removed|kolab bos is archived/],
      // An id changes only to exactly the new id it maps to.
      [`update actor set id = 'deleted-0123456789ab-1' where id = 'bo'`, /id never changes/],
      [`update actor set id = 'deleted-0123456789ab' where id = 'ann'`, /id never changes/],
      [`update account set id = 'bob' where id = 'bo'`, /id never changes/],
      // A re-key that maps to anything but a deleted id is none.
      [`select set_config('kj.rekey', '{"ann": "bob"}', true); update message set sent_by = 'bob' where id = '01M4'`, /kj.rekey must map/],
    ] as const) {
      expect([sql, await underRekey(sql)]).toStrictEqual([sql, expect.stringMatching(refused)]);
    }
    // What the deletion scrubs of Bo in the archived kolab goes, under the re-key only.
    await db.exec(`begin; select set_config('kj.rekey', '${rekey}', true); delete from notification_pref where kolab_id = 'bos' and actor_id = 'bo'; rollback`);
    expect(await rejection(db.exec(`delete from notification_pref where kolab_id = 'bos' and actor_id = 'bo'`))).toMatch(/kolab bos is archived/);
    // No role changes an actor's or an account's id otherwise, Kolab's own login included.
    expect(await rejection(db.exec(`update actor set id = 'ann2' where id = 'ann'`))).toMatch(/id never changes/);
    expect(await rejection(db.exec(`update account set id = 'acme2' where id = 'acme'`))).toMatch(/id never changes/);
    expect(await rejection(db.exec(`begin; set local role kj_system; update actor set id = 'bo-x' where id = 'bo-claude'; commit`))).toMatch(/id never changes|permission denied/);
    await db.exec(`rollback`).catch(() => undefined);
    // No one takes a deleted account's kind of name.
    expect(await rejection(db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('deleted-x', 'x', 'agent', 'ann', 'admin')`))).toMatch(/a deleted account's, and no one else's/);

    // Bo's account deleted, as Kolab deletes it: the identity, the re-key, the names, then the account.
    await db.exec(`begin;
      set constraints all immediate;
      insert into retired_name(digest) select kj_name_digest(n) from unnest(array['bo', 'bo-claude']) n;
      select set_config('kj.rekey', '{"bo": "deleted-0123456789ab", "bo-claude": "deleted-0123456789ab-1"}', true);
      delete from identity where actor_id = 'bo';
      set constraints actor_person_is_user deferred;
      update account set id = 'deleted-0123456789ab' where id = 'bo';
      update actor set id = 'deleted-0123456789ab' where id = 'bo';
      set constraints actor_person_is_user immediate;
      update actor set id = 'deleted-0123456789ab-1' where id = 'bo-claude';
      update audit_event set subject = 'deleted-0123456789ab-1', done_by = 'deleted-0123456789ab', detail = '{"owner": "deleted-0123456789ab"}';
      update actor set name = id where id like 'deleted-%';
      update account set name = id, archived_at = now(), deleted_at = now() where id = 'deleted-0123456789ab';
      select set_config('kj.rekey', '', true);
      commit`);
    const gone = 'deleted-0123456789ab';
    // Every row carries the new id: the kolab's owner, the messages, the agent's owner, the audit row.
    expect((await db.query(`select owner_id as owner from kolab where id = 'bos'`)).rows).toStrictEqual([{ owner: gone }]);
    expect((await db.query(`select sent_by, sent_to, body from message order by id`)).rows).toStrictEqual([
      { sent_by: gone, sent_to: 'ann', body: 'Hi Ann' }, { sent_by: `${gone}-1`, sent_to: 'ann', body: 'Hi from the agent' },
      { sent_by: gone, sent_to: 'ann', body: 'bo' }, { sent_by: 'ann', sent_to: gone, body: 'Hi Bo' },
    ]);
    expect((await db.query(`select id, name, owner_id as owner from actor where id like 'deleted-%' order by id`)).rows)
      .toStrictEqual([{ id: gone, name: gone, owner: null }, { id: `${gone}-1`, name: `${gone}-1`, owner: gone }]);
    expect((await db.query(`select subject, done_by, detail from audit_event`)).rows).toStrictEqual([{ subject: `${gone}-1`, done_by: gone, detail: { owner: gone } }]);
    expect((await db.query(`select kj_actor_deleted($1) as bo, kj_actor_deleted($2) as agent, kj_actor_deleted('ann') as ann`, [gone, `${gone}-1`])).rows).toStrictEqual([{ bo: true, agent: true, ann: false }]);
    // The old names are retired, as digests: never taken again, in any case, nor `<old>-x`.
    expect((await db.query(`select kj_name_retired('bo') as a, kj_name_retired('BO') as b, kj_name_retired('bo-x') as c, kj_name_retired('bob') as d, kj_name_retired('ann-bo') as e`)).rows)
      .toStrictEqual([{ a: true, b: true, c: true, d: false, e: false }]);
    expect(await rejection(db.exec(`insert into account(id, kind, name, created_by) values ('Bo', 'user', 'Bo', 'admin')`))).toMatch(/never given to anyone again/);
    expect(await rejection(db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('bo-y', 'bo-y', 'agent', 'ann', 'admin')`))).toMatch(/never given to anyone again/);
    expect(await rejection(db.exec(`delete from retired_name`))).toMatch(/never removed/);
    // Nothing names an old id again where no foreign key would refuse it, but where a row names no
    // actor: an audit row about a kolab that happens to be called bo.
    expect(await rejection(db.exec(`insert into audit_event(action, subject, done_by) values ('policy.set', 'anns', 'bo')`))).toMatch(/audit_event.done_by: bo was a deleted account's/);
    expect(await rejection(db.exec(`insert into audit_event(action, subject, done_by) values ('grant.set', 'bo-claude', 'ann')`))).toMatch(/audit_event.subject: bo-claude was a deleted account's/);
    expect(await rejection(db.exec(`insert into audit_event(action, subject, detail, done_by) values ('grant.set', 'ann', '{"owner": "bo"}', 'ann')`))).toMatch(/audit_event.detail: bo was a deleted account's/);
    await db.exec(`insert into audit_event(action, subject, done_by) values ('policy.set', 'bo', 'ann')`);
    // Never back, never renamed, re-keyed, re-owned or removed, never linked again.
    for (const sql of [`update account set archived_at = null where id = '${gone}'`, `update account set deleted_at = null where id = '${gone}'`, `update account set name = 'Bo B.' where id = '${gone}'`]) {
      expect([sql, await rejection(db.exec(sql))]).toStrictEqual([sql, expect.stringMatching(/a deleted account never changes again/)]);
    }
    expect(await rejection(db.exec(`delete from account where id = '${gone}'`))).toMatch(/a deleted account is kept/);
    expect(await rejection(db.exec(`update actor set name = 'Bo B.' where id = '${gone}'`))).toMatch(/kept as they are/);
    expect(await rejection(db.exec(`update actor set owner_id = 'acme' where id = '${gone}-1'`))).toMatch(/kept as they are/);
    expect(await rejection(db.exec(`delete from actor where id = '${gone}-1'`))).toMatch(/kept as they are/);
    expect(await rejection(db.exec(`insert into identity(provider, subject, actor_id, login, linked_by) values ('github', '22', '${gone}', 'bo', 'admin')`))).toMatch(/deleted their account/);
    // Everyone else's rows change as before.
    await db.exec(`update actor set name = 'Ann' where id = 'ann'`);
    await db.exec(`update account set archived_at = now() where id = 'ann'`);
    await db.exec(`update account set archived_at = null where id = 'ann'`);
    expect(await rejection(db.exec(`update actor set owner_id = 'acme' where id = 'ann'`))).toMatch(/kind and owner never change|actor_owner_check/);
    // The audit log takes account.deleted.
    await db.exec(`insert into audit_event(action, kolab_id, subject, detail, done_by) values ('account.deleted', null, '${gone}', '{"left": 1}', '${gone}')`);
  });
});

test('0060 refuses a database where an actor\'s or account\'s id starts with deleted-, naming each; it changes nothing', async () => {
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(`insert into account(id, kind, name, created_by) values ('Deleted-ann', 'user', 'Ann', 'admin'), ('acme', 'organization', 'Acme', 'admin')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('Deleted-ann', 'Ann', 'person', 'admin')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('deleted-bot', 'bot', 'agent', 'acme', 'admin')`);
    expect(await rejection(migrate(db))).toMatch(/migration 0060: an actor's or account's id starts with deleted-, which after 0060 names a deleted account only: account Deleted-ann, actor Deleted-ann, actor deleted-bot\. Rename each first/);
    expect((await db.query(`select max(version) as v from kj_migration`)).rows).toStrictEqual([{ v: 59 }]);
  });
});

test('a database at 0069 reaches 0070: a kolab is a team and an organization\'s teams are org teams, row for row; konnect\'s own work is by system; access, archives and the audit log still hold', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'team_rename');
  expect(MIGRATIONS[at].version).toBe(70);
  await withDb(async (db) => {
    await migrate(db, TO_0069);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo'), ('acme', 'organization', 'Acme', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-pm', 'ann-pm', 'agent', 'ann', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('hub', 'acme', 'hub', 'private', 'ann'), ('old', 'ann', 'old', 'private', 'ann')`);
    await db.transaction(async (tx) => {
      await tx.exec(`insert into org_member(org_id, user_id, role) values ('acme', 'bo', 'member')`);
      await tx.exec(`insert into team(id, org_id, name, created_by) values ('acme/ops', 'acme', 'ops', 'ann')`);
      await tx.exec(`insert into team_member(team_id, user_id) values ('acme/ops', 'bo')`);
      await tx.exec(`insert into kolab_grant(kolab_id, team_id, level, functional, technical) values ('hub', 'acme/ops', 'write', true, false)`);
      await tx.exec(`insert into kolab_grant(kolab_id, agent_id, level, functional, technical) values ('old', 'ann-pm', 'write', true, false)`);
      await tx.exec(`insert into audit_event(action, subject, detail, done_by) values ('member.set', 'bo', '{"org":"acme"}', 'ann'), ('team_member.added', 'bo', '{"team":"acme/ops"}', 'ann')`);
      await tx.exec(`insert into audit_event(action, kolab_id, subject, done_by) values ('grant.set', 'hub', 'acme/ops', 'ann'), ('grant.set', 'old', 'ann-pm', 'ann')`);
    });
    // konnect's own work, as 0069 recorded it: by kolab.
    await db.transaction(async (tx) => {
      await tx.exec(`insert into konjir_admin(actor_id, granted_by) values ('ann', 'kolab')`);
      await tx.exec(`insert into audit_event(action, subject, detail, done_by) values ('admin.granted', 'ann', '{"initial_admin":true}', 'kolab')`);
    });
    await db.exec(`insert into audit_event(action, kolab_id, subject, done_by) values ('kolab.erased', 'gone', 'gone', 'ann')`);
    await db.exec(`insert into message(id, kolab_id, sent_by, sent_to, body) values ('m1', 'hub', 'ann', 'bo', 'hi')`);
    await db.exec(`update kolab set archived_at = now() where id = 'old'`);
    await db.exec(`insert into archive_event(target_kind, target_id, archived, done_by) values ('kolab', 'old', true, 'ann')`);
    const access = `select rank, functional, technical from kj_access('bo', 'hub')`;
    const before = (await db.query(access)).rows;
    expect(before).toStrictEqual([{ rank: 3, functional: true, technical: false }]);
    expect(await migrate(db, TO_0070)).toStrictEqual({ baselined: false, applied: [70] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0070());
    // Every table, column, index, constraint, trigger and function is named for teams and org teams.
    expect((await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relname ~ 'kolab'`)).rows).toStrictEqual([]);
    expect((await db.query(`select table_name, column_name from information_schema.columns where table_schema = 'public' and column_name ~ 'kolab'`)).rows).toStrictEqual([]);
    expect((await db.query(`select conname from pg_constraint where connamespace = 'public'::regnamespace and conname ~ 'kolab'`)).rows).toStrictEqual([]);
    expect((await db.query(`select tgname from pg_trigger where not tgisinternal and tgname ~ 'kolab'`)).rows).toStrictEqual([]);
    expect((await db.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace and (proname ~ 'kolab' or prosrc ~ 'kolab' or array_to_string(proargnames, ' ') ~ 'kolab')`)).rows).toStrictEqual([]);
    expect((await db.query(`select id, org_id, name, created_by from org_team`)).rows).toStrictEqual([{ id: 'acme/ops', org_id: 'acme', name: 'ops', created_by: 'ann' }]);
    expect((await db.query(`select org_team_id, user_id from org_team_member`)).rows).toStrictEqual([{ org_team_id: 'acme/ops', user_id: 'bo' }]);
    expect((await db.query(`select team_id, org_team_id, agent_id, level from team_grant order by team_id`)).rows).toStrictEqual([
      { team_id: 'hub', org_team_id: 'acme/ops', agent_id: null, level: 'write' }, { team_id: 'old', org_team_id: null, agent_id: 'ann-pm', level: 'write' }]);
    expect((await db.query(`select id, owner_id from team order by id`)).rows).toStrictEqual([{ id: 'hub', owner_id: 'acme' }, { id: 'old', owner_id: 'ann' }]);
    expect((await db.query(`select id, team_id from message`)).rows).toStrictEqual([{ id: 'm1', team_id: 'hub' }]);
    expect((await db.query(`select team_id from team_chat order by team_id`)).rows).toStrictEqual([{ team_id: 'hub' }, { team_id: 'old' }]);
    for (const t of ['kolab', 'kolab_grant', 'team_member']) expect((await db.query<{ t: string | null }>(`select to_regclass($1) as t`, [t])).rows[0].t).toBeNull();
    // The words in the rows.
    expect((await db.query(`select granted_by from konjir_admin`)).rows).toStrictEqual([{ granted_by: 'system' }]);
    expect((await db.query(`select action, done_by from audit_event where action in ('admin.granted', 'team.erased', 'kolab.erased') order by action`)).rows)
      .toStrictEqual([{ action: 'admin.granted', done_by: 'system' }, { action: 'team.erased', done_by: 'ann' }]);
    expect((await db.query(`select target_kind, target_id from archive_event`)).rows).toStrictEqual([{ target_kind: 'team', target_id: 'old' }]);
    expect(await rejection(db.exec(`insert into archive_event(target_kind, target_id, archived, done_by) values ('kolab', 'hub', true, 'ann')`))).toMatch(/archive_event_kind_check/);
    expect(await rejection(db.exec(`insert into audit_event(action, subject, done_by) values ('kolab.erased', 'x', 'ann')`))).toMatch(/audit_event_action_check/);
    // The logs are never edited, still.
    expect(await rejection(db.exec(`update audit_event set done_by = 'bo' where action = 'admin.granted'`))).toMatch(/audit/);
    // Neither system nor kolab can be an actor's or an account's name.
    for (const id of ['system', 'System', 'kolab']) {
      expect(await rejection(db.exec(`insert into actor(id, name, kind, created_by) values ('${id}', 'x', 'person', 'ann')`))).toMatch(/actor_not_doer|actor_id_check/);
      expect(await rejection(db.exec(`insert into account(id, kind, name, created_by) values ('${id}', 'user', 'x', 'ann')`))).toMatch(/account_not_doer|account_id_check/);
    }
    // The org team still gives its members access, an agent its grant, and a change of either is still audited.
    expect((await db.query(access)).rows).toStrictEqual(before);
    expect(await rejection(db.exec(`insert into org_team_member(org_team_id, user_id) values ('acme/ops', 'ann')`))).toMatch(/org_team_member: a change of access to ann must be recorded in the audit log/);
    expect(await rejection(db.exec(`insert into team_grant(team_id, user_id, level, functional, technical) values ('hub', 'ann', 'read', false, false)`))).toMatch(/team_grant: a change of access to ann must be recorded in the audit log/);
    // An archived team is kept as it is: nothing opens or changes in it.
    expect((await db.query(`select kj_team_archived('old') as a, kj_team_archived('hub') as b`)).rows).toStrictEqual([{ a: true, b: false }]);
    expect((await db.query(`select rank from kj_access('ann-pm', 'old')`)).rows).toStrictEqual([{ rank: 0 }]);
    expect(await rejection(db.exec(`insert into message(id, team_id, sent_by, sent_to, body) values ('m2', 'old', 'ann', 'bo', 'hi')`))).toMatch(/team old is archived/);
    // A new team gets its chat and its #general, and a message in it is kept as written.
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('lab', 'ann', 'lab', 'private', 'system')`);
    expect((await db.query(`select id, team_id, name from channel where team_id = 'lab'`)).rows).toStrictEqual([{ id: 'general:lab', team_id: 'lab', name: 'general' }]);
    await db.exec(`insert into message(id, team_id, sent_by, sent_to, body) values ('m3', 'lab', 'ann', 'bo', 'hi')`);
    expect(await rejection(db.exec(`update message set team_id = 'hub' where id = 'm3'`))).toMatch(/never edited/);
    // Who may run the functions made again is as it was.
    const acl = async (f: string) => (await db.query<{ acl: string | null }>(`select proacl::text as acl from pg_proc where proname = $1`, [f])).rows[0].acl;
    expect(await acl('kj_access')).toMatch(/kj_system=X/);
    expect(await acl('kj_access')).not.toMatch(/(^|[{,])=X/);
    for (const f of ['kj_person_access', 'kj_agent_cap', 'kj_team_archived']) expect(await acl(f)).not.toMatch(/(^|[{,])=X/);
    expect(await acl('kj_session_team')).toMatch(/kj_agent=X/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0070_team_rename\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0070 reaches 0071: no session role, no code role, no write layers; access is the rank it was, and the functions that returned layers return the rank alone', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'drop_role_and_layers');
  expect(MIGRATIONS[at].version).toBe(71);
  await withDb(async (db) => {
    await migrate(db, TO_0070);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo'), ('cy', 'user', 'cy', 'cy')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo'), ('cy', 'cy', 'person', 'cy')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('bo-pm', 'bo-pm', 'agent', 'bo', 'bo')`);
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann')`);
    // Bo writes one layer, his agent the other, and Cy triages: each only as its level says, from now on.
    await db.transaction(async (tx) => {
      await tx.exec(`insert into team_grant(team_id, user_id, level, functional, technical) values ('hub', 'bo', 'write', true, false), ('hub', 'cy', 'triage', false, false)`);
      await tx.exec(`insert into team_grant(team_id, agent_id, level, functional, technical) values ('hub', 'bo-pm', 'write', false, true)`);
      await tx.exec(`insert into audit_event(action, team_id, subject, detail, done_by) values
        ('grant.set', 'hub', 'bo', '{"level":"write","layers":["functional"]}', 'ann'), ('grant.set', 'hub', 'cy', '{"level":"triage","layers":[]}', 'ann'),
        ('grant.set', 'hub', 'bo-pm', '{"level":"write","layers":["technical"]}', 'bo')`);
    });
    const key = (n: string) => n.padEnd(43, 'x');
    await db.exec(`insert into session(id, actor_id, active_role, team_id, expires_at, opened_by, machine_key) values
      ('${key('bo')}', 'bo', 'product', 'hub', now() + interval '1 day', 'bo', 'token'), ('${key('pm')}', 'bo-pm', 'engineer', 'hub', now() + interval '1 day', 'bo', 'agent')`);
    await db.exec(`insert into oauth_client(id, name, redirect_uris) values ('kjcl_${'c'.repeat(22)}', 'konjir CLI', '{http://127.0.0.1:9/cb}')`);
    await db.exec(`insert into oauth_code(key, client_id, redirect_uri, code_challenge, person_id, actor_id, team, role, scope, expires_at) values
      ('${key('code')}', 'kjcl_${'c'.repeat(22)}', 'http://127.0.0.1:9/cb', '${key('ch')}', 'bo', 'bo-pm', 'hub', 'engineer', 'konjir kolab:hub role:engineer agent:bo-pm', now() + interval '1 minute')`);
    await db.exec(`insert into oauth_setup(id, client_id, redirect_uri, code_challenge, person_id, team, team_made, agents, made_agents, code_expires_at) values
      ('${key('setup')}', 'kjcl_${'c'.repeat(22)}', 'http://127.0.0.1:9/cb', '${key('ch')}', 'bo', 'hub', false,
       '[{"label":"pm","agent":"bo-pm","role":"engineer","made":false},{"label":"dev","agent":"bo-dev","role":"product","made":true}]', 1, now() + interval '1 minute')`);
    const ranks = `select a.who, (select r.rank from kj_access(a.who, 'hub') r) as rank from unnest(array['ann', 'bo', 'bo-pm', 'cy']) a(who) order by 1`;
    const before = (await db.query<{ who: string; rank: number }>(ranks)).rows;
    expect(before).toStrictEqual([{ who: 'ann', rank: 5 }, { who: 'bo', rank: 3 }, { who: 'bo-pm', rank: 3 }, { who: 'cy', rank: 2 }]);
    const sessions = (await db.query(`select * from session order by id`)).rows as Record<string, unknown>[];

    expect(await migrate(db, TO_0071)).toStrictEqual({ baselined: false, applied: [71] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0071());
    // The columns, and the check that tied the layers to the level, are gone; every row is kept, as it was but for them.
    expect((await db.query(`select table_name, column_name from information_schema.columns where table_schema = 'public'
      and (column_name in ('active_role', 'functional', 'technical') or (table_name = 'oauth_code' and column_name = 'role')) order by 1, 2`)).rows).toStrictEqual([]);
    expect((await db.query(`select conname from pg_constraint where connamespace = 'public'::regnamespace and conname in ('team_grant_layers', 'session_active_role_check', 'oauth_code_role_check')`)).rows).toStrictEqual([]);
    expect((await db.query(`select * from session order by id`)).rows).toStrictEqual(sessions.map(({ active_role: _r, ...r }) => r));
    expect((await db.query(`select coalesce(user_id, agent_id) as who, level from team_grant order by 1`)).rows)
      .toStrictEqual([{ who: 'bo', level: 'write' }, { who: 'bo-pm', level: 'write' }, { who: 'cy', level: 'triage' }]);
    expect((await db.query(`select actor_id, team, scope from oauth_code`)).rows).toStrictEqual([{ actor_id: 'bo-pm', team: 'hub', scope: 'konjir kolab:hub role:engineer agent:bo-pm' }]);
    expect((await db.query(`select agents from oauth_setup`)).rows).toStrictEqual([{ agents: [{ label: 'pm', agent: 'bo-pm', made: false }, { label: 'dev', agent: 'bo-dev', made: true }] }]);
    // The audit log is kept as written, layers and all.
    expect((await db.query(`select detail from audit_event where subject = 'bo'`)).rows).toStrictEqual([{ detail: { level: 'write', layers: ['functional'] } }]);
    // Access is the rank it was; the functions return it alone, and the session helpers no role.
    expect((await db.query(ranks)).rows).toStrictEqual(before);
    for (const f of ['kj_access', 'kj_person_access', 'kj_agent_cap']) {
      expect((await db.query(`select pg_get_function_result(oid) as r from pg_proc where proname = $1`, [f])).rows).toStrictEqual([{ r: 'integer' }]);
    }
    expect((await db.query(`select proname from pg_proc where proname in ('kj_session_role', 'kj_session_belongs')`)).rows).toStrictEqual([]);
    // An agent is still capped at its owner's: Bo's agent, granted Write, holds Read when Bo does.
    await db.transaction(async (tx) => {
      await tx.exec(`update team_grant set level = 'read' where user_id = 'bo'`);
      await tx.exec(`insert into audit_event(action, team_id, subject, detail, done_by) values ('grant.set', 'hub', 'bo', '{"level":"read"}', 'ann')`);
    });
    expect((await db.query(`select rank from kj_access('bo-pm', 'hub')`)).rows).toStrictEqual([{ rank: 1 }]);
    // A grant of any level is simply its level now, and a change of one is still audited.
    expect(await rejection(db.exec(`insert into team_grant(team_id, user_id, level) values ('hub', 'ann', 'read')`))).toMatch(/team_grant: a change of access to ann must be recorded in the audit log/);
    // Who may run the functions made again is as it was.
    const acl = async (f: string) => (await db.query<{ acl: string | null }>(`select proacl::text as acl from pg_proc where proname = $1`, [f])).rows[0].acl;
    expect(await acl('kj_access')).toMatch(/kj_system=X/);
    expect(await acl('kj_access')).not.toMatch(/(^|[{,])=X/);
    for (const f of ['kj_person_access', 'kj_agent_cap']) expect(await acl(f)).not.toMatch(/(^|[{,])=X/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0071_drop_role_and_layers\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0071 reaches 0072: Apple\'s identities go, their people stay, and a sign-in no longer waits for a username', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'drop_apple_sign_in');
  expect(MIGRATIONS[at].version).toBe(72);
  await withDb(async (db) => {
    await migrate(db, TO_0071);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    // Ann signs in with GitHub and Apple, Bo with Apple alone.
    const apple = (n: string) => `00123${n}.0123456789abcdef0123456789abcdef.1234`;
    await db.transaction(async (tx) => {
      await tx.exec(`insert into identity(provider, subject, actor_id, login, linked_by) values
        ('github', '101', 'ann', 'ann', 'ann'), ('apple', '${apple('4')}', 'ann', 'ann', 'ann'), ('apple', '${apple('5')}', 'bo', 'bo', 'bo')`);
    });
    // A first Apple sign-in waiting for its username, and a GitHub sign-in.
    await db.exec(`insert into oauth_request(id, state_key, provider, client_id, redirect_uri, code_challenge, expires_at, pending_subject)
      values ('${'a'.repeat(43)}', '${'b'.repeat(43)}', 'apple', 'kjcl_x', 'http://127.0.0.1:9/cb', '${'c'.repeat(43)}', now() + interval '10 minutes', '${apple('6')}')`);
    await db.exec(`insert into oauth_request(id, state_key, provider, client_id, redirect_uri, code_challenge, expires_at)
      values ('${'d'.repeat(43)}', '${'e'.repeat(43)}', 'github', 'kjcl_x', 'http://127.0.0.1:9/cb', '${'c'.repeat(43)}', now() + interval '10 minutes')`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select provider, subject, actor_id from identity order by 1, 2`)).rows).toStrictEqual([{ provider: 'github', subject: '101', actor_id: 'ann' }]);
    // The people stay, Bo with no identity left.
    expect((await db.query(`select id from actor order by 1`)).rows).toStrictEqual([{ id: 'ann' }, { id: 'bo' }]);
    expect((await db.query(`select column_name from information_schema.columns where table_schema = 'public' and column_name = 'pending_subject'`)).rows).toStrictEqual([]);
    expect((await db.query(`select conname from pg_constraint where conname = 'oauth_request_pending_or_person'`)).rows).toStrictEqual([]);
    // Both sign-ins are kept, to expire as any does.
    expect((await db.query(`select provider, actor_id from oauth_request order by 1`)).rows).toStrictEqual([{ provider: 'apple', actor_id: null }, { provider: 'github', actor_id: null }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0072_drop_apple_sign_in\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0077 with replies reaches 0078: each channel message says whose message it answers, the ones there given theirs and each new one its own, read from one index range', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'reply_to_by');
  expect(MIGRATIONS[at].version).toBe(78);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann')`);
    const general = (await db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'general'`)).rows[0].id;
    await db.query(`insert into channel_message(id, team_id, channel_id, sent_by, body, agent_run, reply_to) values
      ('c1', 'hub', $1, 'ann', 'Deployed', 0, null), ('c2', 'hub', $1, 'bo', 'thanks', 0, 'c1'), ('c3', 'hub', $1, 'ann', 'np', 0, 'c2')`, [general]);
    // An archived team's messages are given theirs too: the update is the migration's alone.
    await db.exec(`update team set archived_at = now() where id = 'hub'`);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [78, 79, 80, 81, 82, 83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select id, reply_to_by from channel_message order by id`)).rows)
      .toStrictEqual([{ id: 'c1', reply_to_by: null }, { id: 'c2', reply_to_by: 'ann' }, { id: 'c3', reply_to_by: 'bo' }]);
    await db.exec(`update team set archived_at = null where id = 'hub'`);
    // A new message is given its own, whatever its insert says; and messages stay unedited.
    await db.query(`insert into channel_message(id, team_id, channel_id, sent_by, body, agent_run, reply_to, reply_to_by) values ('c4', 'hub', $1, 'bo', 'again', 0, 'c3', 'bo')`, [general]);
    expect((await db.query(`select reply_to_by from channel_message where id = 'c4'`)).rows).toStrictEqual([{ reply_to_by: 'ann' }]);
    expect(await rejection(db.exec(`update channel_message set reply_to_by = 'bo' where id = 'c4'`))).toMatch(/never edited or removed/);
    // Activity's reply arm reads the answers to one member, newest first, from one index range.
    await db.exec(`set enable_seqscan = off`);
    const plan = (await db.query<{ 'QUERY PLAN': string }>(`explain select m.id from channel_message m where m.reply_to_by = 'ann' and m.team_id = 'hub' and m.sent_by <> 'ann' and m.id < 'z' order by m.id desc limit 21`))
      .rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toMatch(/Index Scan Backward using channel_message_replies_to on channel_message m\s/);
    expect(plan).toMatch(/Index Cond: \(\(reply_to_by = 'ann'::text\) AND \(team_id = 'hub'::text\) AND \(id < 'z'::text\)\)/);
    expect(plan).not.toMatch(/Sort/);
    await db.exec(`reset enable_seqscan`);
  });
});

test('a database at 0078 with pins reaches 0079: a pin has no end date, and a pin that had one, ended or not, is there after it, pinned', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'pin_no_end_date');
  expect(MIGRATIONS[at].version).toBe(79);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann')`);
    const general = (await db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'general'`)).rows[0].id;
    await db.query(`insert into channel_message(id, team_id, channel_id, sent_by, body, agent_run) values
      ('c1', 'hub', $1, 'ann', 'Runbook', 0), ('c2', 'hub', $1, 'ann', 'Standup moved', 0), ('c3', 'hub', $1, 'ann', 'Freeze', 0)`, [general]);
    // One pinned for good, one whose end date passed before a sweep came, one ending next week.
    await db.query(`insert into pin(id, team_id, channel_id, channel_message_id, label, pinned_by, until) values
      ('p1', 'hub', $1, 'c1', 'Runbook', 'ann', null), ('p2', 'hub', $1, 'c2', null, 'ann', now() - interval '1 hour'),
      ('p3', 'hub', $1, 'c3', 'Freeze', 'ann', now() + interval '7 days')`, [general]);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [79, 80, 81, 82, 83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'pin' and column_name = 'until'`)).rows).toStrictEqual([]);
    expect((await db.query(`select indexname from pg_indexes where indexname = 'pin_until'`)).rows).toStrictEqual([]);
    expect((await db.query(`select id, channel_message_id, label from pin order by id`)).rows).toStrictEqual([
      { id: 'p1', channel_message_id: 'c1', label: 'Runbook' }, { id: 'p2', channel_message_id: 'c2', label: null }, { id: 'p3', channel_message_id: 'c3', label: 'Freeze' }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0079_pin_no_end_date\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0079 with artifacts reaches 0080: an artifact may be a table, every one kept stays as it was, and a kind outside the list is still refused', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'artifact_tables');
  expect(MIGRATIONS[at].version).toBe(80);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann')`);
    const general = (await db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'general'`)).rows[0].id;
    const insert = (id: string, kind: string) => db.query(`insert into artifact(id, team_id, channel_id, title, kind, made_by) values ($1, 'hub', $2, $1, $3, 'ann')`, [id, general, kind]);
    await insert('A1', 'markdown');
    await insert('A2', 'code');
    // Before 0080, no table.
    expect(await rejection(insert('A3', 'table'))).toMatch(/artifact_kind_check/);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [80, 81, 82, 83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    await insert('A3', 'table');
    expect(await rejection(insert('A4', 'spreadsheet'))).toMatch(/artifact_kind_check/);
    expect((await db.query(`select id, kind from artifact order by id`)).rows).toStrictEqual([{ id: 'A1', kind: 'markdown' }, { id: 'A2', kind: 'code' }, { id: 'A3', kind: 'table' }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0080_artifact_tables\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0080 with layers reaches 0081: each team a person is tied to holds one copy of their instructions, profiles and memory, folded as an agent there read them; tools is edits; an agent named as a profile has it', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'agent_config_one_copy');
  expect(MIGRATIONS[at].version).toBe(81);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    const q = (sql: string, args: unknown[] = []) => db.query(sql, args);
    // People: ann; bo, archived; cy, a member of the organization acme; dan, whose instructions fold over the limit.
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo'), ('cy', 'user', 'cy', 'cy'), ('dan', 'user', 'dan', 'dan'), ('acme', 'organization', 'acme', 'cy')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo'), ('cy', 'cy', 'person', 'cy'), ('dan', 'dan', 'person', 'dan')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-researcher', 'researcher', 'agent', 'ann', 'ann'), ('ann-review-2', 'review-2', 'agent', 'ann', 'ann'), ('ann-claude', 'claude', 'agent', 'ann', 'ann')`);
    // hub and lab are ann's; old is hers and archived; left is bo's, where ann had a layer and holds nothing now; pub is bo's,
    // public, where ann has nothing; bobs is bo's own; intra is acme's, internal, and secret acme's, private.
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann'), ('lab', 'ann', 'lab', 'private', 'ann'), ('old', 'ann', 'old', 'private', 'ann'),
      ('left', 'bo', 'left', 'private', 'bo'), ('pub', 'bo', 'pub', 'public', 'bo'), ('bobs', 'bo', 'bobs', 'private', 'bo'), ('intra', 'acme', 'intra', 'internal', 'cy'), ('secret', 'acme', 'secret', 'private', 'cy'),
      ('dteam', 'dan', 'dteam', 'private', 'dan')`);
    await db.transaction(async (tx) => {
      await tx.exec(`insert into org_member(org_id, user_id, role) values ('acme', 'cy', 'member')`);
      await tx.exec(`insert into team_grant(team_id, agent_id, level) values ('hub', 'ann-researcher', 'write'), ('lab', 'ann-researcher', 'write'), ('hub', 'ann-review-2', 'write'), ('hub', 'ann-claude', 'write')`);
      await tx.exec(`insert into audit_event(action, subject, detail, done_by) values ('member.set', 'cy', '{"org":"acme"}', 'cy')`);
      await tx.exec(`insert into audit_event(action, team_id, subject, done_by) values ('grant.set', 'hub', 'ann-researcher', 'ann'), ('grant.set', 'lab', 'ann-researcher', 'ann'), ('grant.set', 'hub', 'ann-review-2', 'ann'), ('grant.set', 'hub', 'ann-claude', 'ann')`);
    });
    const t0 = '2026-12-01T00:00:00Z', t1 = '2026-12-10T00:00:00Z', t2 = '2026-12-15T00:00:00Z', long = '2026-10-01T00:00:00Z';
    const profile = (o: { owner?: string; layer: string; name: string; sets?: string[] | null; removed?: boolean; version: number; by?: string; at?: string } & Record<string, unknown>) => q(
      `insert into agent_profile(owner, layer, name, purpose, instructions, act_for, directed_by, wake_on, permissions, schedules, sets, removed, version, updated_by, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7::text[], $8::text[], $9::jsonb, $10::jsonb, $11::text[], $12, $13, $14, $15::timestamptz)`,
      [o.owner ?? 'ann', o.layer, o.name, o.purpose ?? '', o.instructions ?? '', o.act_for ?? null, o.directed_by ?? [], o.wake_on ?? [], o.permissions === undefined ? null : JSON.stringify(o.permissions),
        JSON.stringify(o.schedules ?? []), o.layer === '' ? null : o.sets ?? [], o.removed ?? false, o.version, o.by ?? o.owner ?? 'ann', o.at ?? t0]);
    const pv = (layer: string, name: string, version: number, content: object, by = 'ann', at = t0, owner = 'ann') => q(
      `insert into agent_profile_version(owner, layer, name, version, content, written_by, written_at) values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`, [owner, layer, name, version, JSON.stringify(content), by, at]);
    const note = (layer: string, scope: string, name: string, summary: string, version: number, removed = false, at = t0) => q(
      `insert into agent_note(owner, layer, profile, name, summary, body, removed, version, updated_by, updated_at) values ('ann', $1, $2, $3, $4, $4, $5, $6, 'ann', $7::timestamptz)`, [layer, scope, name, summary, removed, version, at]);
    const nv = (layer: string, scope: string, name: string, version: number, summary: string) => q(
      `insert into agent_note_version(owner, layer, profile, name, version, summary, body, written_by, written_at) values ('ann', $1, $2, $3, $4, $5, $5, 'ann', $6::timestamptz)`, [layer, scope, name, version, summary, t0]);

    // Ann's base.
    await profile({ layer: '', name: '', instructions: 'Be brief.', version: 2 });
    await pv('', '', 1, { instructions: 'Be.' }); await pv('', '', 2, { instructions: 'Be brief.' });
    const digest = { name: 'digest', every: '1d', words: 'Digest', last_run: '2026-12-14T09:00:00Z', last_run_by: 'ann-researcher' };
    await profile({ layer: '', name: 'researcher', purpose: 'Finds papers', instructions: 'Cite.', wake_on: ['papers'], permissions: { level: 'tools', allow: ['Bash(ls)'] }, schedules: [digest], version: 3, at: t1 });
    await pv('', 'researcher', 1, { purpose: 'Finds papers', permissions: { level: 'tools', allow: ['Bash(ls)'] } });
    await pv('', 'researcher', 2, { purpose: 'Finds papers', permissions: { level: 'ask' } });
    await pv('', 'researcher', 3, { purpose: 'Finds papers', instructions: 'Cite.', permissions: { level: 'tools', allow: ['Bash(ls)'] }, schedules: [{ name: 'digest', every: '1d', words: 'Digest' }] }, 'ann', t1);
    await profile({ layer: '', name: 'writer', instructions: 'Write well.', permissions: { level: 'all' }, version: 1 }); await pv('', 'writer', 1, { instructions: 'Write well.' });
    await profile({ layer: '', name: 'old-one', instructions: 'Gone.', removed: true, version: 2, at: long }); await pv('', 'old-one', 2, { removed: true });
    await profile({ layer: '', name: 'shadow', instructions: 'Base shadow.', version: 1 }); await pv('', 'shadow', 1, { instructions: 'Base shadow.' });
    await note('', '', 'style', 'Base style', 1); await nv('', '', 'style', 1, 'Base style');
    await note('', '', 'tone', 'Base tone', 2); await nv('', '', 'tone', 1, 'Tone'); await nv('', '', 'tone', 2, 'Base tone');
    await note('', '', 'back', 'Base back', 1); await nv('', '', 'back', 1, 'Base back');
    await note('', '', 'binned', 'Base binned', 2, true);
    await note('', 'researcher', 'sources', 'arXiv', 1); await nv('', 'researcher', 'sources', 1, 'arXiv');
    await note('', 'old-one', 'kept', 'Old', 1);

    // Hub's layer: its instructions, researcher's wake_on and schedules, shadow removed with a note, a note of its own for style,
    // a removed note the base has live (back), and a note of old-one with no profile of that name.
    await profile({ layer: 'hub', name: '', instructions: 'In hub, be briefer.', sets: ['instructions'], version: 1, by: 'ann-researcher', at: t2 });
    const hourly = { name: 'hourly', every: '1h', words: 'Check', last_run: '2026-12-15T08:00:00Z' };
    await profile({ layer: 'hub', name: 'researcher', wake_on: ['hub-papers'], schedules: [hourly], sets: ['wake_on', 'schedules'], version: 2, by: 'ann-researcher', at: t2 });
    await pv('hub', 'researcher', 1, { wake_on: ['x'] }); await pv('hub', 'researcher', 2, { wake_on: ['hub-papers'] }, 'ann-researcher', t2);
    await profile({ layer: 'hub', name: 'shadow', instructions: 'Hub shadow.', sets: ['instructions'], removed: true, version: 2 }); await pv('hub', 'shadow', 2, { instructions: 'Hub shadow.', removed: true });
    await note('hub', 'shadow', 'hidden', 'Hidden', 1);
    await note('hub', '', 'style', 'Hub style', 3); await nv('hub', '', 'style', 3, 'Hub style');
    await note('hub', '', 'back', 'Hub back', 2, true);
    await note('hub', 'old-one', 'stray', 'Stray', 1);
    // Lab's layer: old-one, which the base removed, is lab's alone.
    await profile({ layer: 'lab', name: 'old-one', instructions: 'Lab keeps it.', sets: ['instructions'], version: 1 });
    await note('lab', 'old-one', 'lab-kept', 'Lab kept', 1);
    // Left: ann's layer in a team she has since left sets researcher's purpose alone.
    await profile({ layer: 'left', name: 'researcher', purpose: 'Left purpose', sets: ['purpose'], version: 1 });
    // Bo, archived, and his own team; cy, through her organization's internal team; dan, over the limit.
    await profile({ owner: 'bo', layer: '', name: '', instructions: 'Bo.', version: 1 });
    await profile({ owner: 'cy', layer: '', name: '', instructions: 'Cy.', version: 1 });
    await profile({ owner: 'dan', layer: '', name: '', instructions: 'a'.repeat(16_000), version: 1 });
    await profile({ owner: 'dan', layer: 'dteam', name: '', instructions: 'b'.repeat(16_000), sets: ['instructions'], version: 1 });
    await db.exec(`update account set archived_at = now() where id = 'bo'; update team set archived_at = now() where id = 'old'`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [81, 82, 83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());

    const profiles = async (owner = 'ann') => (await q(`select team_id, name, purpose, instructions, wake_on, permissions, schedules, removed, version, updated_by from agent_profile where owner = $1 order by team_id, name`, [owner])).rows;
    const rows = await profiles();
    const of = (team: string, name: string) => rows.find((r) => (r as { team_id: string }).team_id === team && (r as { name: string }).name === name) as Record<string, unknown> | undefined;
    // No base: every row is a team's. Ann is tied to hub, lab and old (her own, archived or not) and to left (her layer there); not to pub.
    expect([...new Set(rows.map((r) => (r as { team_id: string }).team_id))]).toStrictEqual(['hub', 'lab', 'left', 'old']);
    // Her own instructions: the base's, a blank line, the team's; the base's alone where the team had none.
    expect(of('hub', '')).toMatchObject({ instructions: 'Be brief.\n\nIn hub, be briefer.', version: 3, updated_by: 'ann-researcher' });
    expect(of('lab', '')).toMatchObject({ instructions: 'Be brief.', version: 2, updated_by: 'ann' });
    // A profile live in both: each field from the layer that sets it, the schedules with their last runs; tools is edits.
    expect(of('hub', 'researcher')).toMatchObject({ purpose: 'Finds papers', instructions: 'Cite.', wake_on: ['hub-papers'], permissions: { level: 'edits' }, schedules: [hourly], version: 5, updated_by: 'ann-researcher' });
    expect(of('left', 'researcher')).toMatchObject({ purpose: 'Left purpose', instructions: 'Cite.', wake_on: ['papers'], schedules: [digest], version: 4 });
    // Live in the base alone: copied, with its version.
    expect(of('lab', 'researcher')).toMatchObject({ purpose: 'Finds papers', wake_on: ['papers'], permissions: { level: 'edits' }, schedules: [digest], version: 3 });
    expect(of('old', 'writer')).toMatchObject({ instructions: 'Write well.', permissions: { level: 'all' }, version: 1 });
    // Live in the base, removed in the team: the base's. Removed in the base, live in the team: the team's alone; nowhere else.
    expect(of('hub', 'shadow')).toMatchObject({ instructions: 'Base shadow.', removed: false, version: 1 });
    expect(of('lab', 'old-one')).toMatchObject({ instructions: 'Lab keeps it.', version: 1 });
    expect(rows.filter((r) => (r as { name: string }).name === 'old-one')).toHaveLength(1);
    // Others: bo's in his own team, archived as he is; cy's in her organization's internal team and not its private one; dan's whole, over the limit.
    expect((await profiles('bo')).map((r) => [(r as { team_id: string }).team_id, (r as { instructions: string }).instructions])).toStrictEqual([['bobs', 'Bo.'], ['left', 'Bo.'], ['pub', 'Bo.']]);
    expect((await profiles('cy')).map((r) => [(r as { team_id: string }).team_id, (r as { instructions: string }).instructions])).toStrictEqual([['intra', 'Cy.']]);
    expect(((await profiles('dan'))[0] as { instructions: string }).instructions).toHaveLength(32_002);

    // Versions: a fold is one version, by whoever wrote last; a copy keeps its history, tools as edits and no allow rules in any.
    const versions = async (team: string, name: string) => (await q(`select version, content, written_by from agent_profile_version where owner = 'ann' and team_id = $1 and name = $2 order by version`, [team, name])).rows;
    expect(await versions('hub', 'researcher')).toStrictEqual([{ version: 5, written_by: 'ann-researcher', content: { purpose: 'Finds papers', instructions: 'Cite.', act_for: null, directed_by: [], wake_on: ['hub-papers'], permissions: { level: 'edits' }, schedules: [{ name: 'hourly', every: '1h', words: 'Check' }] } }]);
    expect((await versions('lab', 'researcher')).map((v) => [(v as { version: number }).version, (v as { content: { permissions: unknown } }).content.permissions])).toStrictEqual([[1, { level: 'edits' }], [2, { level: 'ask' }], [3, { level: 'edits' }]]);
    expect((await versions('lab', '')).map((v) => (v as { version: number }).version)).toStrictEqual([1, 2]);

    // Notes: the team's over the base's of its name; the base's copied where its scope is shown; a team's removed note
    // the base has live is the base's; nothing of a profile removed from the team, nor of one the base removed.
    const notes = (await q(`select team_id, profile, name, summary, removed, version from agent_note where owner = 'ann' order by team_id, profile, name`)).rows;
    expect(notes.filter((n) => (n as { team_id: string }).team_id === 'hub')).toStrictEqual([
      { team_id: 'hub', profile: '', name: 'back', summary: 'Base back', removed: false, version: 1 },
      { team_id: 'hub', profile: '', name: 'style', summary: 'Hub style', removed: false, version: 3 },
      { team_id: 'hub', profile: '', name: 'tone', summary: 'Base tone', removed: false, version: 2 },
      { team_id: 'hub', profile: 'researcher', name: 'sources', summary: 'arXiv', removed: false, version: 1 },
    ]);
    expect(notes.filter((n) => (n as { team_id: string }).team_id === 'lab').map((n) => `${(n as { profile: string }).profile}/${(n as { name: string }).name}`)).toStrictEqual(['/back', '/style', '/tone', 'old-one/lab-kept', 'researcher/sources']);
    expect((await q(`select version, summary from agent_note_version where owner = 'ann' and team_id = 'lab' and profile = '' and name = 'tone' order by version`)).rows).toStrictEqual([{ version: 1, summary: 'Tone' }, { version: 2, summary: 'Base tone' }]);

    // The checks: no level but ask, edits and all; instructions over the limit refused in a write; the own instructions still words alone.
    expect(await rejection(q(`update agent_profile set permissions = '{"level":"tools"}' where owner = 'ann' and team_id = 'lab' and name = 'writer'`))).toMatch(/agent_profile_permissions_level/);
    expect(await rejection(q(`update agent_profile set instructions = repeat('x', 16001) where owner = 'ann' and team_id = 'lab' and name = 'writer'`))).toMatch(/agent_profile_instructions_check/);
    expect(await rejection(q(`update agent_profile set models = '{"claude":"opus"}' where owner = 'ann' and team_id = 'lab' and name = ''`))).toMatch(/agent_profile_own_is_words/);
    await q(`update agent_profile set mcp = '[{"name":"github","url":"https://api.github.com/mcp"}]', models = '{"codex":"gpt"}' where owner = 'ann' and team_id = 'lab' and name = 'writer'`);
    expect(await rejection(q(`insert into agent_profile(owner, team_id, name, version, updated_by) values ('ann', 'nowhere', 'x', 1, 'ann')`))).toMatch(/foreign key/);

    // The profile each agent runs with: the one named as it is, in each team it holds a grant in; none for a -<n> name or a name no profile has.
    expect((await q(`select team_id, agent_id, profile, set_by from agent_runs_with order by team_id, agent_id`)).rows).toStrictEqual([
      { team_id: 'hub', agent_id: 'ann-researcher', profile: 'researcher', set_by: 'ann' },
      { team_id: 'lab', agent_id: 'ann-researcher', profile: 'researcher', set_by: 'ann' },
    ]);
    expect(await rejection(q(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('hub', 'ann-claude', 'writer', 'bo')`))).toMatch(/no agent of bo's/);
    expect(await rejection(q(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('hub', 'ann-claude', 'writer', 'ann-researcher')`))).toMatch(/no agent of/);
    await q(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('hub', 'ann-claude', 'writer', 'ann')`);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0081_agent_config_one_copy\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0081 with teams reaches 0082: each team has guidance, empty at version 0 with nobody named, its agent_reply_cap as it was; the columns hold what a write gives them and refuse what one never would', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'team_guidance');
  expect(MIGRATIONS[at].version).toBe(82);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann'), ('side', 'ann', 'side', 'private', 'ann')`);
    await db.exec(`update team_chat set agent_reply_cap = 7, cap_set_by = 'ann', cap_set_at = now() where team_id = 'hub'`);
    // Before 0082, no guidance.
    expect((await db.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'team_chat' and column_name like 'guidance%'`)).rows).toStrictEqual([]);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [82, 83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    const rows = () => db.query(`select team_id, agent_reply_cap, cap_set_by, guidance, guidance_version, guidance_set_by, guidance_set_at from team_chat order by team_id`);
    expect((await rows()).rows).toStrictEqual([
      { team_id: 'hub', agent_reply_cap: 7, cap_set_by: 'ann', guidance: '', guidance_version: 0, guidance_set_by: null, guidance_set_at: null },
      { team_id: 'side', agent_reply_cap: 100, cap_set_by: null, guidance: '', guidance_version: 0, guidance_set_by: null, guidance_set_at: null },
    ]);
    // A team made after it has the same.
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('late', 'ann', 'late', 'private', 'ann')`);
    expect((await db.query(`select guidance, guidance_version, guidance_set_by from team_chat where team_id = 'late'`)).rows).toStrictEqual([{ guidance: '', guidance_version: 0, guidance_set_by: null }]);
    // A write, as konnect makes one: the text, its version counted up, who and when.
    await db.exec(`update team_chat set guidance = 'Open a pull request for every change.', guidance_version = guidance_version + 1, guidance_set_by = 'ann', guidance_set_at = now() where team_id = 'hub'`);
    expect((await db.query(`select guidance, guidance_version, guidance_set_by, guidance_set_at is not null as at from team_chat where team_id = 'hub'`)).rows)
      .toStrictEqual([{ guidance: 'Open a pull request for every change.', guidance_version: 1, guidance_set_by: 'ann', at: true }]);
    // The longest it holds is a person's instructions' length; a version names who wrote it and when, and one never written names nobody.
    await db.query(`update team_chat set guidance = $1 where team_id = 'hub'`, ['x'.repeat(16_000)]);
    expect(await rejection(db.query(`update team_chat set guidance = $1 where team_id = 'hub'`, ['x'.repeat(16_001)]))).toMatch(/team_chat_guidance_check/);
    expect(await rejection(db.exec(`update team_chat set guidance_version = -1 where team_id = 'hub'`))).toMatch(/team_chat_guidance_version_check/);
    expect(await rejection(db.exec(`update team_chat set guidance_version = 1 where team_id = 'side'`))).toMatch(/team_chat_guidance_set/);
    expect(await rejection(db.exec(`update team_chat set guidance_set_by = 'ann' where team_id = 'side'`))).toMatch(/team_chat_guidance_set/);
    expect(await rejection(db.exec(`update team_chat set guidance_version = 1, guidance_set_by = 'ann' where team_id = 'side'`))).toMatch(/team_chat_guidance_set/);
    expect(await rejection(db.exec(`update team_chat set guidance_version = 1, guidance_set_by = 'nobody', guidance_set_at = now() where team_id = 'side'`))).toMatch(/foreign key/);
    // An archived team's guidance changes no more, as nothing of its row does (0052's triggers).
    await db.exec(`update team set archived_at = now() where id = 'hub'`);
    expect(await rejection(db.exec(`update team_chat set guidance = 'After.' where team_id = 'hub'`))).toMatch(/archived/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0082_team_guidance\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0082 with a phone\'s device reaches 0083: push_device is gone, with its rows; a browser\'s subscription stays, still a person\'s alone; and the audit log keeps push_device.unregistered, and still takes it', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'drop_push_device');
  expect(MIGRATIONS[at].version).toBe(83);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-bot', 'ann-bot', 'agent', 'ann', 'ann')`);
    await db.exec(`insert into team(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann')`);
    // A phone konnect's app registered, a browser's subscription, and what the audit log kept of a phone unregistered.
    await db.exec(`insert into push_device(token, actor_id, platform) values ('ExponentPushToken[abc]', 'ann', 'ios')`);
    const sub = (endpoint: string, actor = 'ann') =>
      db.exec(`insert into web_push_subscription(endpoint, actor_id, p256dh, auth) values ('${endpoint}', '${actor}', '${'B'.repeat(87)}', '${'a'.repeat(22)}')`);
    await sub('https://fcm.googleapis.com/fcm/send/1');
    await db.exec(`insert into audit_event(action, team_id, subject, detail, done_by) values ('push_device.unregistered', 'hub', 'ann', '{"platform": "ios"}', 'ann')`);
    const kept = () => db.query(`select action, team_id, subject, detail, done_by from audit_event where action = 'push_device.unregistered' order by id`);
    const before = (await kept()).rows;
    expect(before).toStrictEqual([{ action: 'push_device.unregistered', team_id: 'hub', subject: 'ann', detail: { platform: 'ios' }, done_by: 'ann' }]);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [83] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    // The table is gone, and its index, trigger and policy with it.
    expect((await db.query(`select to_regclass('public.push_device') as t`)).rows).toStrictEqual([{ t: null }]);
    expect((await db.query(`select indexname from pg_indexes where tablename = 'push_device'`)).rows).toStrictEqual([]);
    expect((await db.query(`select policyname from pg_policies where tablename = 'push_device'`)).rows).toStrictEqual([]);
    expect((await db.query(`select tgname from pg_trigger where tgname = 'push_device_person'`)).rows).toStrictEqual([]);
    // The subscription is as it was, and kj_push_device_person(), which its trigger runs, stays: only a person holds one.
    expect((await db.query(`select endpoint, actor_id from web_push_subscription`)).rows).toStrictEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/1', actor_id: 'ann' }]);
    expect((await db.query(`select tgrelid::regclass::text as on, tgfoid::regproc::text as runs from pg_trigger where tgfoid = 'kj_push_device_person'::regproc`)).rows)
      .toStrictEqual([{ on: 'web_push_subscription', runs: 'kj_push_device_person' }]);
    await sub('https://fcm.googleapis.com/fcm/send/2');
    expect(await rejection(sub('https://fcm.googleapis.com/fcm/send/3', 'ann-bot'))).toMatch(/only a person registers a device/);
    expect(await rejection(db.exec(`update web_push_subscription set actor_id = 'ann-bot'`))).toMatch(/only a person registers a device/);
    // The audit log keeps the event it had, and its action is still one the log takes, its subject the person.
    expect((await kept()).rows).toStrictEqual(before);
    await db.exec(`insert into audit_event(action, team_id, subject, detail, done_by) values ('push_device.unregistered', 'hub', 'ann', '{"platform": "android"}', 'ann')`);
    expect((await kept()).rows).toHaveLength(2);
    expect((await db.query(`select kj_audit_subject_is_actor('push_device.unregistered') as a`)).rows).toStrictEqual([{ a: true }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0083_drop_push_device\.sql, which this release of konnect doesn't know/);
  });
});

test('0070 refuses a database where an actor or account is already called system, and changes nothing', async () => {
  await withDb(async (db) => {
    await migrate(db, TO_0069);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('System', 'user', 'x', 'ann')`);
    expect(await rejection(migrate(db))).toMatch(/0070_team_rename\.sql failed: .*an actor or account is called system/);
    expect((await db.query<{ t: string | null }>(`select to_regclass('kolab') as t`)).rows[0].t).toBe('kolab');
  });
});

test('a database at 0068 with Kolab\'s rows reaches 0069: Konnect\'s tables, its outbox jobs and its rate events go, and konnect\'s rows stay as they were', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'drop_kolab');
  expect(MIGRATIONS[at].version).toBe(69);
  expect(at).toBe(AT_0068);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by, work_lease_s) values ('anns', 'ann', 'anns', 'private', 'ann', 3600)`);
    await db.exec(`insert into message(id, kolab_id, sent_by, sent_to, body) values ('m1', 'anns', 'ann', 'bo', 'hi'), ('m2', 'anns', 'bo', 'ann', 'hello')`);
    // Kolab's: a spec, a committed version of it, its element, an invite link, a doc and a policy.
    await db.exec(`insert into node(id, name, kind, layer, title, kolab_id, created_by) values ('orders', 'orders', 'spec', 'functional', 'Orders', 'anns', 'ann')`);
    await db.exec(`insert into version(id, node_id, seq, layer, state, actor_id, active_role, kolab_id, submitted_by) values ('v1', 'orders', 1, 'functional', 'committed', 'ann', 'product', 'anns', 'ann')`);
    await db.exec(`insert into element(version_id, element_id, ord, text, fingerprint, kolab_id) values ('v1', 'R1', 0, 'Orders can be cancelled.', 'x', 'anns')`);
    await db.exec(`insert into kolab_invite(id, key, kolab_id, level, functional, technical, created_by, expires_at) values ('inv_${'a'.repeat(16)}', '${'k'.repeat(43)}', 'anns', 'read', false, false, 'ann', now() + interval '1 day')`);
    await db.exec(`insert into doc(id, kolab_id, name, owner, made_by) values ('d1', 'anns', 'notes', 'ann', 'ann')`);
    await db.exec(`insert into kolab_policy(kolab_id, updated_by) values ('anns', 'ann')`);
    // The outbox: a settle job of Kolab's and a push job of konnect's; rate events of both.
    await db.exec(`insert into outbox(id, kind, kolab_id, version_id) values ('o1', 'settle', 'anns', 'v1')`);
    await db.exec(`insert into outbox(id, kind, kolab_id, payload) values ('o2', 'push', 'anns', '{"message":"m1"}')`);
    await db.exec(`insert into rate_event(id, owner_id, kind) values ('r1', 'ann', 'ask'), ('r2', 'ann', 'draft'), ('r3', 'ann', 'message')`);
    const kept = async () => ({
      account: (await db.query(`select * from account order by id`)).rows,
      actor: (await db.query(`select * from actor order by id`)).rows,
      message: (await db.query(`select * from message order by id`)).rows,
      channel: (await db.query(`select * from channel order by id`)).rows,
      kolab: (await db.query(`select id, owner_id, title, visibility, created_by from kolab order by id`)).rows,
    });
    const before = await kept();
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect(await kept()).toStrictEqual(before);
    for (const t of ['node', 'version', 'element', 'edge', 'query', 'review_request', 'case_file', 'ruling', 'work_package', 'repository', 'job', 'doc', 'kolab_invite', 'kolab_policy', 'node_name']) {
      expect(`${t}: ${(await db.query<{ t: string | null }>(`select to_regclass($1) as t`, [t])).rows[0].t}`).toBe(`${t}: null`);
    }
    for (const [table, column] of [['outbox', 'version_id'], ['kolab', 'work_lease_s']]) {
      expect((await db.query(`select 1 from information_schema.columns where table_name = $1 and column_name = $2`, [table, column])).rows).toStrictEqual([]);
    }
    expect((await db.query(`select id, kind, payload from outbox`)).rows).toStrictEqual([{ id: 'o2', kind: 'push', payload: { message: 'm1' } }]);
    expect((await db.query(`select id from rate_event order by id`)).rows).toStrictEqual([{ id: 'r3' }]);
    expect(await rejection(db.exec(`insert into outbox(id, kind, kolab_id) values ('o3', 'settle', 'anns')`))).toMatch(/outbox_kind_check/);
    expect(await rejection(db.exec(`insert into rate_event(id, owner_id, kind) values ('r4', 'ann', 'ask')`))).toMatch(/rate_event_kind_check/);
    // No function the database keeps names a table 0069 dropped.
    expect((await db.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ '\m(node|version|element|edge|work_package|review_request|case_file|ruling|doc|job|repository)\M'`)).rows).toStrictEqual([]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0069_drop_kolab\.sql, which this release of konnect doesn't know/);
  });
});

test('a database at 0067 reaches 0068: a web session\'s team sessions, one per kolab, part of it and ended with it; nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'team_sessions');
  expect(MIGRATIONS[at].version).toBe(68);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann'), ('ops', 'ann', 'ops', 'private', 'ann')`);
    const insert = (id: string, kolab: string, machine: string, extra = '', values = '') => db.exec(
      `insert into session(id, actor_id, active_role, kolab_id, expires_at, opened_by, machine_key${extra}) values ('${id.padEnd(43, 'x')}', 'ann', 'product', '${kolab}', now() + interval '1 day', 'ann', '${machine}'${values})`);
    await insert('web', 'hub', 'web:one');
    const before = (await db.query(`select * from session order by id`)).rows;
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select * from session order by id`)).rows).toStrictEqual(before.map((r) => ({ ...r, team_of: null })));
    const web = 'web'.padEnd(43, 'x');
    // A team session is on its web session's machine, beside it; one open in each kolab.
    await insert('team1', 'ops', 'web:one', ', team_of', `, '${web}'`);
    expect(await rejection(insert('team2', 'ops', 'web:one', ', team_of', `, '${web}'`))).toMatch(/one_open_team_session/);
    expect(await rejection(insert('other', 'hub', 'web:one'))).toMatch(/one_open_session_per_machine/);
    expect(await rejection(insert('self', 'hub', 'web:two', ', team_of', `, '${'self'.padEnd(43, 'x')}'`))).toMatch(/session_team_of_not_own|session_team_of_fkey/);
    // Ending the web session ends its team sessions, by whoever ended it; ending a team session alone leaves the web session.
    await insert('team3', 'hub', 'web:one', ', team_of', `, '${web}'`);
    await db.exec(`update session set ended_at = now(), ended_by = 'ann' where id = '${'team3'.padEnd(43, 'x')}'`);
    expect((await db.query(`select left(id, 5) as id, ended_at is not null as ended from session order by id`)).rows)
      .toStrictEqual([{ id: 'team1', ended: false }, { id: 'team3', ended: true }, { id: 'webxx', ended: false }]);
    await db.exec(`update session set ended_at = now(), ended_by = 'admin' where id = '${web}'`);
    expect((await db.query(`select left(id, 5) as id, ended_by from session where ended_at is not null order by id`)).rows)
      .toStrictEqual([{ id: 'team1', ended_by: 'admin' }, { id: 'team3', ended_by: 'ann' }, { id: 'webxx', ended_by: 'admin' }]);
  });
});

test('a database at 0066 reaches 0067: web push\'s subscriptions and VAPID key, two new tables, and the audit log takes web_push.unregistered; nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'web_push');
  expect(MIGRATIONS[at].version).toBe(67);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('acme', 'organization', 'Acme', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-claude', 'claude', 'agent', 'ann', 'ann')`);
    const before = (await db.query(`select id, kind, owner_id from actor order by id`)).rows;
    expect(await rejection(db.exec(`insert into audit_event(action, subject, done_by) values ('web_push.unregistered', 'ann', 'ann')`))).toMatch(/audit_event_action_check/);
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select id, kind, owner_id from actor order by id`)).rows).toStrictEqual(before);
    const sub = (endpoint: string, actor = 'ann', p256dh = 'B'.repeat(87), auth = 'a'.repeat(22)) => db.exec(
      `insert into web_push_subscription(endpoint, actor_id, p256dh, auth) values ('${endpoint}', '${actor}', '${p256dh}', '${auth}')`);
    await sub('https://push.example/1');
    // One row per endpoint, a person's only, with keys of their sizes, at an http(s) endpoint.
    expect(await rejection(sub('https://push.example/1'))).toMatch(/web_push_subscription_pkey/);
    expect(await rejection(sub('https://push.example/2', 'ann-claude'))).toMatch(/person/);
    expect(await rejection(sub('https://push.example/2', 'ann', 'B'.repeat(86)))).toMatch(/web_push_subscription_p256dh_check/);
    expect(await rejection(sub('https://push.example/2', 'ann', 'B'.repeat(87), 'a'.repeat(21)))).toMatch(/web_push_subscription_auth_check/);
    expect(await rejection(sub('ftp://push.example/2'))).toMatch(/web_push_subscription_endpoint_check/);
    // One VAPID key pair, whose private key may be the server's alone.
    await db.exec(`insert into web_push_vapid(public_key, private_key) values ('${'B'.repeat(87)}', null)`);
    expect(await rejection(db.exec(`insert into web_push_vapid(id, public_key) values (2, '${'B'.repeat(87)}')`))).toMatch(/web_push_vapid_one/);
    // The audit log takes web_push.unregistered, whose subject is the person.
    await db.exec(`insert into audit_event(action, subject, done_by) values ('web_push.unregistered', 'ann', 'ann')`);
    expect((await db.query(`select kj_audit_subject_is_actor('web_push.unregistered') as a`)).rows).toStrictEqual([{ a: true }]);
  });
});

test('a database at 0064 reaches 0065: a layer for each team over instructions, profiles and memory, what is there now is the base, and erasing a kolab removes its layer', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'agent_config_layers');
  expect(MIGRATIONS[at].version).toBe(65);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-claude', 'claude', 'agent', 'ann', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann'), ('lab', 'ann', 'lab', 'private', 'ann')`);
    // Ann's, from before: her own instructions, a profile and a note, each with a version.
    await db.exec(`insert into agent_profile(owner, name, instructions, version, updated_by) values ('ann', '', 'Be brief.', 1, 'ann'), ('ann', 'researcher', 'Cite.', 1, 'ann-claude')`);
    await db.exec(`insert into agent_profile_version(owner, name, version, content, written_by) values ('ann', 'researcher', 1, '{"instructions":"Cite."}', 'ann-claude')`);
    await db.exec(`insert into agent_note(owner, profile, name, summary, body, version, updated_by) values ('ann', 'researcher', 'sources', 'Where to look', 'arXiv.', 1, 'ann-claude')`);
    await db.exec(`insert into agent_note_version(owner, profile, name, version, summary, body, written_by) values ('ann', 'researcher', 'sources', 1, 'Where to look', 'arXiv.', 'ann-claude')`);
    const tables = ['agent_profile', 'agent_profile_version', 'agent_note', 'agent_note_version'];
    const rows = async () => { const all: unknown[] = []; for (const t of tables) all.push((await db.query(`select * from ${t} order by 1, 2, 3`)).rows); return all; };
    const before = await rows();
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    // Nothing that was there changes: each row is the base's, and the base sets every field.
    const strip = (all: unknown[]) => all.map((t) => (t as Record<string, unknown>[]).map(({ layer, kolab_id, sets, ...r }) => {
      expect([layer, kolab_id, sets ?? null]).toStrictEqual(['', null, null]);
      return r;
    }));
    expect(strip(await rows())).toStrictEqual(before);

    // A team's layer: the same names again, keyed apart from the base's, and its versions with them.
    await db.exec(`insert into agent_profile(owner, layer, name, instructions, sets, version, updated_by) values ('ann', 'hub', '', 'In hub, be briefer.', '{instructions}', 1, 'ann'), ('ann', 'hub', 'researcher', '', '{wake_on}', 1, 'ann')`);
    await db.exec(`update agent_profile set wake_on = array['papers'] where layer = 'hub' and name = 'researcher'`);
    await db.exec(`insert into agent_profile_version(owner, layer, name, version, content, written_by) values ('ann', 'hub', 'researcher', 1, '{"wake_on":["papers"]}', 'ann')`);
    await db.exec(`insert into agent_note(owner, layer, profile, name, summary, body, version, updated_by) values ('ann', 'hub', 'researcher', 'sources', 'Where hub looks', 'Its wiki.', 1, 'ann-claude')`);
    await db.exec(`insert into agent_note_version(owner, layer, profile, name, version, summary, body, written_by) values ('ann', 'hub', 'researcher', 'sources', 1, 'Where hub looks', 'Its wiki.', 'ann-claude')`);
    expect((await db.query(`select layer, kolab_id, name from agent_profile order by layer, name`)).rows).toStrictEqual([
      { layer: '', kolab_id: null, name: '' }, { layer: '', kolab_id: null, name: 'researcher' }, { layer: 'hub', kolab_id: 'hub', name: '' }, { layer: 'hub', kolab_id: 'hub', name: 'researcher' }]);
    expect(await rejection(db.exec(`insert into agent_note(owner, layer, profile, name, summary, body, version, updated_by) values ('ann', 'hub', 'researcher', 'sources', 's', 'b', 1, 'ann')`))).toMatch(/agent_note_pkey/);
    // A layer is a kolab's; a team's layer says what it sets, and the base never does.
    expect(await rejection(db.exec(`insert into agent_profile(owner, layer, name, sets, version, updated_by) values ('ann', 'gone', 'x', '{}', 1, 'ann')`))).toMatch(/foreign key/);
    expect(await rejection(db.exec(`insert into agent_profile(owner, layer, name, version, updated_by) values ('ann', 'lab', 'x', 1, 'ann')`))).toMatch(/agent_profile_sets_layer/);
    expect(await rejection(db.exec(`update agent_profile set sets = '{purpose}' where layer = '' and name = 'researcher'`))).toMatch(/agent_profile_sets_layer/);
    expect(await rejection(db.exec(`update agent_profile set sets = '{colour}' where layer = 'hub' and name = 'researcher'`))).toMatch(/agent_profile_sets_check/);
    // The person's own instructions are words alone in every layer.
    expect(await rejection(db.exec(`update agent_profile set wake_on = array['general'] where layer = 'hub' and name = ''`))).toMatch(/agent_profile_own_is_words/);
    expect(await rejection(db.exec(`update agent_profile set sets = '{instructions,purpose}' where layer = 'hub' and name = ''`))).toMatch(/agent_profile_own_sets/);
    // A version belongs to its profile or note in its own layer.
    expect(await rejection(db.exec(`insert into agent_profile_version(owner, layer, name, version, content, written_by) values ('ann', 'lab', 'researcher', 1, '{}', 'ann')`))).toMatch(/foreign key/);
    expect(await rejection(db.exec(`insert into agent_note_version(owner, layer, profile, name, version, summary, body, written_by) values ('ann', 'lab', 'researcher', 'sources', 1, 's', 'b', 'ann')`))).toMatch(/foreign key/);
    expect(await rejection(db.exec(`insert into agent_profile(owner, layer, name, sets, version, updated_by) values ('ann', 'hub', 'x', '{}', 1, 'acme')`))).toMatch(/foreign key|is no person|neither ann/);

    // Erasing a kolab removes its layer and the layer's history; the base stays as it was.
    await db.exec(`select set_config('kj.erasing', 'hub', true); delete from channel where kolab_id = 'hub'; delete from kolab_chat where kolab_id = 'hub'; delete from kolab where id = 'hub'`);
    expect(strip(await rows())).toStrictEqual(before);
  });
});

test('a database at 0063 with messages reaches 0064: two indexes for searching messages by their words, which a search uses, and one of a kolab\'s channel messages by id, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'message_search');
  expect(MIGRATIONS[at].version).toBe(64);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    await db.exec(`insert into message(id, kolab_id, sent_by, sent_to, body) values ('m1', 'anns', 'ann', 'bo', 'The deploy failed'), ('m2', 'anns', 'bo', 'ann', 'hello')`);
    await db.exec(`insert into channel_message(id, kolab_id, channel_id, sent_by, body, agent_run) values ('c1', 'anns', 'general:anns', 'ann', 'Deployed it again', 0)`);
    const before = [(await db.query(`select * from message order by id`)).rows, (await db.query(`select * from channel_message order by id`)).rows];
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect([(await db.query(`select * from message order by id`)).rows, (await db.query(`select * from channel_message order by id`)).rows]).toStrictEqual(before);
    const idx = (await db.query<{ indexname: string; indexdef: string }>(`select indexname, indexdef from pg_indexes where indexname in ('message_body_search', 'channel_message_body_search') order by indexname`)).rows;
    expect(idx.map((i) => [i.indexname, /USING gin \(to_tsvector\('simple'::regconfig, body\)\)/.test(i.indexdef)])).toStrictEqual([['channel_message_body_search', true], ['message_body_search', true]]);
    expect((await db.query<{ indexdef: string }>(`select indexdef from pg_indexes where indexname = 'channel_message_kolab'`)).rows.map((i) => i.indexdef))
      .toStrictEqual([expect.stringMatching(/ON public\.channel_message USING btree \(kolab_id, id\)$/)]);
    // A search's own expression finds its words from the index.
    await db.exec(`set enable_seqscan = off`);
    for (const [table, index] of [['message', 'message_body_search'], ['channel_message', 'channel_message_body_search']]) {
      const plan = (await db.query<{ 'QUERY PLAN': string }>(`explain select id from ${table} where to_tsvector('simple', body) @@ to_tsquery('simple', 'deploy:*')`)).rows.map((r) => r['QUERY PLAN']).join('\n');
      expect([table, plan]).toStrictEqual([table, expect.stringContaining(`Bitmap Index Scan on ${index}`)]);
    }
    await db.exec(`reset enable_seqscan`);
    expect((await db.query(`select id from message where to_tsvector('simple', body) @@ to_tsquery('simple', 'deploy:*') union all select id from channel_message where to_tsvector('simple', body) @@ to_tsquery('simple', 'deploy:*') order by id`)).rows)
      .toStrictEqual([{ id: 'c1' }, { id: 'm1' }]);
  });
});

test('a database at 0062 reaches 0063: a question an agent asks its owner, sealed, one new table a person\'s alone, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'agent_question');
  expect(MIGRATIONS[at].version).toBe(63);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('bo', 'user', 'bo', 'bo'), ('acme', 'organization', 'acme', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann'), ('bo', 'bo', 'person', 'bo')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-claude', 'claude', 'agent', 'ann', 'ann'), ('bo-claude', 'claude', 'agent', 'bo', 'bo'), ('acme-bot', 'bot', 'agent', 'acme', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('hub', 'ann', 'hub', 'private', 'ann')`);
    const before = (await db.query(`select id, kind, owner_id from actor order by id`)).rows;
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select id, kind, owner_id from actor order by id`)).rows).toStrictEqual(before);
    expect((await db.query(`select 1 from agent_question`)).rows).toStrictEqual([]);

    const sealed = `k1.${'n'.repeat(16)}.QUJD.${'t'.repeat(22)}`;
    const ref = 'a'.repeat(32);
    const ask = (owner: string, agent: string, over: { host?: string; ref?: string; sealed?: string } = {}) => db.exec(
      `insert into agent_question(kolab_id, owner, agent, host, ref, sealed) values ('hub', '${owner}', '${agent}', '${over.host ?? 'studio'}', '${over.ref ?? ref}', '${over.sealed ?? sealed}')`);
    await ask('ann', 'ann-claude');
    // A person's, asked by an agent of theirs, under a ref of its own.
    expect(await rejection(ask('acme', 'acme-bot'))).toMatch(/acme is no person/);
    expect(await rejection(ask('ann', 'bo-claude'))).toMatch(/bo-claude is no agent of ann/);
    expect(await rejection(ask('ann', 'ann', { ref: 'b'.repeat(32) }))).toMatch(/ann is no agent of ann/);
    expect(await rejection(ask('ann', 'ann-claude'))).toMatch(/agent_question_pkey/);
    await ask('bo', 'bo-claude');
    // Sealed text and nothing else, of a size; a host's name; a ref's shape.
    expect(await rejection(ask('ann', 'ann-claude', { ref: 'b'.repeat(32), sealed: 'Bash: rm -rf /' }))).toMatch(/agent_question_sealed_check/);
    expect(await rejection(ask('ann', 'ann-claude', { ref: 'b'.repeat(32), sealed: `k1.${'n'.repeat(16)}.${'A'.repeat(8000)}.${'t'.repeat(22)}` }))).toMatch(/agent_question_sealed_check/);
    expect(await rejection(ask('ann', 'ann-claude', { ref: 'B'.repeat(32) }))).toMatch(/agent_question_ref_check/);
    expect(await rejection(ask('ann', 'ann-claude', { ref: 'b'.repeat(32), host: 'My Mac' }))).toMatch(/agent_question_host_check/);
    expect(await rejection(db.exec(`update agent_question set answer_sealed = 'allow', answered_at = now(), answered_by = 'ann' where owner = 'ann'`))).toMatch(/agent_question_answer_sealed_check/);
    expect(await rejection(db.exec(`update agent_question set answer_sealed = '${sealed}' where owner = 'ann'`))).toMatch(/agent_question_answered/);
    // Closed, nothing sealed is left in it.
    expect(await rejection(db.exec(`update agent_question set closed_at = now(), closed_by = 'ann-claude' where owner = 'ann'`))).toMatch(/agent_question_closed_is_empty/);
    expect(await rejection(db.exec(`update agent_question set sealed = null where owner = 'ann'`))).toMatch(/agent_question_closed_is_empty/);
    await db.exec(`update agent_question set sealed = null, closed_at = now(), closed_by = 'ann-claude' where owner = 'ann'`);
    expect(await rejection(db.exec(`update agent_question set owner = 'bo' where owner = 'ann'`))).toMatch(/ann-claude is no agent of bo/);
    // No session's role reads it: Konnect does, as kj_system.
    expect((await db.query<{ agent: boolean; system: boolean }>(`select has_table_privilege('kj_agent', 'agent_question', 'select') as agent, has_table_privilege('kj_system', 'agent_question', 'select, insert, update, delete') as system`)).rows[0]).toStrictEqual({ agent: false, system: true });
  });
});

test('a database at 0061 reaches 0062: instructions, profiles and memory, four new tables a person\'s alone, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'agent_config');
  expect(MIGRATIONS[at].version).toBe(62);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann'), ('acme', 'organization', 'acme', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-claude', 'claude', 'agent', 'ann', 'ann'), ('acme-bot', 'bot', 'agent', 'acme', 'ann')`);
    const before = (await db.query(`select id, kind, owner_id from actor order by id`)).rows;
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select id, kind, owner_id from actor order by id`)).rows).toStrictEqual(before);
    for (const t of ['agent_profile', 'agent_profile_version', 'agent_note', 'agent_note_version']) expect((await db.query(`select 1 from ${t}`)).rows).toStrictEqual([]);

    // A person's, written by them or an agent of theirs; a version belongs to its profile or note, and goes with it.
    await db.exec(`insert into agent_profile(owner, name, instructions, version, updated_by) values ('ann', '', 'Be brief.', 1, 'ann'), ('ann', 'researcher', 'Cite.', 1, 'ann-claude')`);
    await db.exec(`insert into agent_profile_version(owner, name, version, content, written_by) values ('ann', 'researcher', 1, '{"instructions":"Cite."}', 'ann-claude')`);
    await db.exec(`insert into agent_note(owner, profile, name, summary, body, version, updated_by) values ('ann', 'researcher', 'sources', 'Where to look', 'arXiv.', 1, 'ann-claude')`);
    await db.exec(`insert into agent_note_version(owner, profile, name, version, summary, body, written_by) values ('ann', 'researcher', 'sources', 1, 'Where to look', 'arXiv.', 'ann-claude')`);
    expect(await rejection(db.exec(`insert into agent_profile(owner, name, version, updated_by) values ('acme', 'x', 1, 'acme-bot')`))).toMatch(/acme is no person/);
    expect(await rejection(db.exec(`insert into agent_profile(owner, name, version, updated_by) values ('ann-claude', 'x', 1, 'ann-claude')`))).toMatch(/ann-claude is no person/);
    expect(await rejection(db.exec(`insert into agent_profile(owner, name, version, updated_by) values ('ann', 'x', 1, 'acme-bot')`))).toMatch(/acme-bot is neither ann nor an agent of theirs/);
    expect(await rejection(db.exec(`insert into agent_note_version(owner, profile, name, version, summary, body, written_by) values ('ann', 'researcher', 'sources', 2, 's', 'b', 'acme-bot')`))).toMatch(/neither ann nor an agent of theirs/);
    expect(await rejection(db.exec(`insert into agent_profile_version(owner, name, version, content, written_by) values ('ann', 'none', 1, '{}', 'ann')`))).toMatch(/foreign key/);
    expect(await rejection(db.exec(`insert into agent_profile(owner, name, version, updated_by) values ('ann', 'Bad Name', 1, 'ann')`))).toMatch(/agent_profile_name_check/);
    expect(await rejection(db.exec(`update agent_profile set act_for = 'everyone' where name = 'researcher'`))).toMatch(/agent_profile_act_for_check/);
    expect(await rejection(db.exec(`update agent_profile set wake_on = array['general'] where name = ''`))).toMatch(/agent_profile_own_is_words/);
    expect(await rejection(db.exec(`update agent_profile set instructions = repeat('x', 16001) where name = ''`))).toMatch(/agent_profile_instructions_check/);
    expect(await rejection(db.exec(`update agent_note set body = repeat('x', 8001)`))).toMatch(/agent_note_body_check/);
    expect(await rejection(db.exec(`update agent_note set summary = E'two\\nlines'`))).toMatch(/agent_note_summary_check/);
    expect(await rejection(db.exec(`update agent_note set name = 'Bad Name'`))).toMatch(/agent_note_name_check/);
    await db.exec(`delete from agent_note; delete from agent_profile`);
    for (const t of ['agent_profile_version', 'agent_note_version']) expect((await db.query(`select 1 from ${t}`)).rows).toStrictEqual([]);
    // No session's role reads them: Konnect does, as kj_system.
    for (const t of ['agent_profile', 'agent_profile_version', 'agent_note', 'agent_note_version']) {
      expect((await db.query<{ agent: boolean; system: boolean }>(`select has_table_privilege('kj_agent', '${t}', 'select') as agent, has_table_privilege('kj_system', '${t}', 'select, insert, update, delete') as system`)).rows[0]).toStrictEqual({ agent: false, system: true });
    }
  });
});

test('a database at 0060 reaches 0061: a sign-in may wait for its person to choose a username, keeping the provider\'s id for them, never beside a person', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'oauth_request_username');
  expect(MIGRATIONS[at].version).toBe(61);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    // A sign-in from before: kept, waiting for no username.
    await db.exec(`insert into oauth_request(id, state_key, provider, client_id, redirect_uri, code_challenge, expires_at)
      values ('${'a'.repeat(43)}', '${'b'.repeat(43)}', 'github', 'kjcl_x', 'http://127.0.0.1:9/cb', '${'c'.repeat(43)}', now() + interval '10 minutes')`);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    expect((await db.query(`select pending_subject, actor_id from oauth_request`)).rows).toStrictEqual([{ pending_subject: null, actor_id: null }]);
    // Apple's id for someone, as the identity table keeps one.
    await db.exec(`update oauth_request set pending_subject = '001234.0123456789abcdef0123456789abcdef.1234'`);
    // Never beside the person it names, and nothing the identity table wouldn't keep.
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    expect(await rejection(db.exec(`update oauth_request set actor_id = 'ann'`))).toMatch(/oauth_request_pending_or_person/);
    expect(await rejection(db.exec(`update oauth_request set pending_subject = 'not an id'`))).toMatch(/oauth_request_pending_subject_check/);
    await db.exec(`update oauth_request set pending_subject = null, actor_id = 'ann'`);
  });
});

const UNDO_0059 = String.raw`drop index channel_mention_in;
  drop index channel_message_by;
  drop index oauth_refresh_token_sealed;
  alter table notification_pref drop column agents, drop column agents_stuck_pushed;
  drop index channel_message_nonce;
  alter table channel_message drop column nonce;
  drop index message_nonce;
  alter table message drop column nonce;
  alter table oauth_refresh_token drop column successor;
  delete from kj_migration where version = 59;`;
const UNDO_0058 = String.raw`drop table notification_pref;
  drop table push_device;
  drop function kj_push_device_person();
  alter table outbox drop constraint outbox_version;
  alter table outbox alter column version_id set not null;
  alter table outbox drop constraint outbox_kind_check;
  alter table outbox add constraint outbox_kind_check check (kind in
    ('after_commit','settle','rebase'));
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
    ('grant.set', 'grant.removed', 'member.set', 'member.removed',
     'team_member.added', 'team_member.removed', 'outbox.retried',
     'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
     'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
     'host.ended', 'kolab.erased'));
create or replace function kj_outbox_kolab() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  new.kolab_id := (select v.kolab_id from version v where v.id = new.version_id);
  return new;
end
$$;
  delete from kj_migration where version = 58;`;

test('a database at 0058 reaches 0059: a used refresh token keeps its sealed successor, a sender\'s nonce is unique in its kolab, for messages and channel messages alike, and notification prefs gain each agent\'s choice', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'retries');
  expect(MIGRATIONS[at].version).toBe(59);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    // A person's prefs from before: kept, and given no agent's choice.
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    await db.exec(`insert into notification_pref(kolab_id, actor_id, level) values ('anns', 'ann', 'all')`);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    const cols = (await db.query<{ table_name: string; column_name: string; is_nullable: string }>(
      `select table_name, column_name, is_nullable from information_schema.columns
        where (table_name, column_name) in (('oauth_refresh_token', 'successor'), ('message', 'nonce'), ('channel_message', 'nonce')) order by table_name`)).rows;
    expect(cols).toStrictEqual([
      { table_name: 'channel_message', column_name: 'nonce', is_nullable: 'YES' },
      { table_name: 'message', column_name: 'nonce', is_nullable: 'YES' },
      { table_name: 'oauth_refresh_token', column_name: 'successor', is_nullable: 'YES' },
    ]);
    const idx = (await db.query<{ indexname: string; indexdef: string }>(`select indexname, indexdef from pg_indexes where indexname in ('message_nonce', 'channel_message_nonce') order by indexname`)).rows;
    expect(idx.map((i) => [i.indexname, /UNIQUE/.test(i.indexdef), /nonce IS NOT NULL/.test(i.indexdef)])).toStrictEqual([['channel_message_nonce', true, true], ['message_nonce', true, true]]);
    expect((await db.query(`select level, agents, agents_stuck_pushed from notification_pref`)).rows).toStrictEqual([{ level: 'all', agents: {}, agents_stuck_pushed: {} }]);
    for (const [col, bad] of [['agents', `'[]'`], ['agents', `'"stuck"'`], ['agents_stuck_pushed', `'1'`]]) {
      expect([col, bad, await rejection(db.exec(`update notification_pref set ${col} = ${bad}::jsonb`))]).toStrictEqual([col, bad, expect.stringMatching(/notification_pref_agents(_stuck)?_check/)]);
    }
  });
});

test('a database at 0057 reaches 0058: push devices and notification prefs, a person\'s alone, and push jobs that name no version', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'push_device');
  expect(MIGRATIONS[at].version).toBe(58);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, AT_0068) });
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    await db.exec(UNDO_0059);
    await db.exec(UNDO_0058);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db, TO_0069)).toStrictEqual({ baselined: false, applied: [58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69] });
    expect(await schemaOf(db)).toStrictEqual(await schemaAt0069());
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-bot', 'ann-bot', 'agent', 'ann', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    const device = (actor: string, token = 'ExponentPushToken[abc]', platform = 'ios') =>
      db.exec(`insert into push_device(token, actor_id, platform) values ('${token}', '${actor}', '${platform}')`);
    await device('ann');
    // One row per token, whoever's; a person's only; a real platform; a token's shape.
    expect(await rejection(device('ann'))).toMatch(/push_device_pkey/);
    expect(await rejection(device('ann-bot', 'ExponentPushToken[bot]'))).toMatch(/only a person registers a device/);
    expect(await rejection(device('ann', 'ExponentPushToken[x]', 'web'))).toMatch(/push_device_platform_check/);
    expect(await rejection(device('ann', 'not-a-token'))).toMatch(/push_device_token_check/);
    await db.exec(`insert into notification_pref(kolab_id, actor_id, level) values ('anns', 'ann', 'all')`);
    expect(await rejection(db.exec(`update notification_pref set level = 'loud'`))).toMatch(/notification_pref_level_check/);
    // A push job names its kolab and no version (0069 then drops the column, and every other kind).
    await db.exec(`insert into outbox(id, kind, kolab_id, payload) values ('o1', 'push', 'anns', '{"message": "m1"}')`);
    expect((await db.query(`select kolab_id from outbox where id = 'o1'`)).rows).toStrictEqual([{ kolab_id: 'anns' }]);
    expect(await rejection(db.exec(`insert into outbox(id, kind, kolab_id) values ('o2', 'rebase', 'anns')`))).toMatch(/outbox_kind_check/);
    // An archived kolab's prefs don't change; a device names no kolab, and goes on.
    await db.exec(`update kolab set archived_at = now() where id = 'anns'`);
    expect(await rejection(db.exec(`update notification_pref set level = 'none'`))).toMatch(/archived/);
    await device('ann', 'ExponentPushToken[late]');
    // The audit log takes push_device.unregistered.
    await db.exec(`insert into audit_event(action, kolab_id, subject, detail, done_by) values ('push_device.unregistered', 'anns', 'ann', '{"platform": "ios"}', 'ann')`);
  });
});

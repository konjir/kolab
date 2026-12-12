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
import { IMPORT_FORMAT, Kolab, elementFingerprint, sessionKey } from '@konjir/engine';
import { fingerprint } from '@konjir/address';
import { commitReviewed, drainAfterWrites, els, marksOn, people, persistentStore, registeredRepository, rejection, setup, testPolicy, testStore, thrown, type Store, TestKolab, UNDO_0060_SCHEMA } from '@konjir/engine/testing';
import { ARCHIVABLE, AUDIT_ACTIONS, KINDS,
  ACCESS_LEVELS, ACCOUNT_KINDS, ACTOR_KINDS, CASE_FILE_STATES, INVITE_LEVELS, MARK_REASONS, ORG_ROLES, OUTBOX_KINDS, OUTBOX_STATES, POSITION_VERDICTS, QUERY_KINDS, QUERY_STATES,
  ACT_FOR, DOC_MARK_REASONS, DOC_MARK_SETTLED, DOC_TASKS, EVIDENCE_KINDS, HOST_REQUEST_KINDS, NOTIFICATION_LEVELS, PUSH_PLATFORMS, JOB_ENDS, JOB_KINDS, JOB_OUTCOMES, REVIEW_REQUEST_STATES, RULING_EFFECTS, VERSION_STATES, VISIBILITIES, WORK_EVENT_KINDS, WORK_STATES, type WorkFields,
} from '@konjir/types';

const versions = MIGRATIONS.map((m) => m.version);

/** Undoes 0060 on a database at 0060: its schema (the engine's UNDO_0060_SCHEMA), and its record. */
const UNDO_0060 = `${UNDO_0060_SCHEMA}
  delete from kj_migration where version = 60;`;

/** Undoes 0068 on a database at 0068. */
const UNDO_0068 = String.raw`drop table doc_suspect;
  drop table doc_evidence;
  drop table doc_source_put;
  drop table doc_source;
  delete from kj_migration where version = 68;`;
/** Undoes 0067 on a database at 0067 where Kolab has said nothing and made no channel. */
const UNDO_0067 = String.raw`drop table doc_delegate;
  alter table channel drop constraint channel_made_by;
  alter table channel add constraint channel_made_by check (made_by is not null or name = 'general');
  alter table channel_message drop column caused_by;
  alter table channel_message alter column sent_by set not null;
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

  const kolab = await TestKolab.open(store);
  try {
    await people(kolab, 'alice');
    const product = await kolab.openSession('alice', 'product');
    await kolab.createNode(product, 'spec', 'Orders', 'orders');
    await kolab.commit(product, 'orders', { elements: els({ R1: 'Orders can be cancelled.' }) });
  } finally { await kolab.close(); }
});

test("the database's value lists are @konjir/types' MARK_REASONS, QUERY_KINDS, QUERY_STATES, ACTOR_KINDS, ACCOUNT_KINDS, ORG_ROLES, ACCESS_LEVELS, VISIBILITIES, VERSION_STATES, REVIEW_REQUEST_STATES, OUTBOX_KINDS, OUTBOX_STATES, CASE_FILE_STATES, POSITION_VERDICTS, RULING_EFFECTS, ARCHIVABLE, AUDIT_ACTIONS, KINDS, WORK_STATES, WORK_EVENT_KINDS, EVIDENCE_KINDS, JOB_KINDS, JOB_OUTCOMES, JOB_ENDS, HOST_REQUEST_KINDS, PUSH_PLATFORMS and NOTIFICATION_LEVELS", async () => {
  // A new value in either list needs a migration that redefines the check (README.md, "Changing the schema").
  await withDb(async (db) => {
    await migrate(db);
    const check = async (name: string) => {
      const r = await db.query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = $1`, [name]);
      return [...r.rows[0].def.matchAll(/'([^']*)'/g)].map((m) => m[1]).sort();
    };
    expect(await check('invalidation_reason_check')).toStrictEqual([...MARK_REASONS].sort());
    expect(await check('query_kind_check')).toStrictEqual([...QUERY_KINDS].sort());
    expect(await check('query_state_check')).toStrictEqual([...QUERY_STATES].sort());
    expect(await check('actor_kind_check')).toStrictEqual([...ACTOR_KINDS].sort());
    expect(await check('account_kind_check')).toStrictEqual([...ACCOUNT_KINDS].sort());
    expect(await check('org_member_role_check')).toStrictEqual([...ORG_ROLES].sort());
    expect(await check('kolab_grant_level_check')).toStrictEqual([...ACCESS_LEVELS].sort());
    expect(await check('kolab_base_permission_check')).toStrictEqual([...ACCESS_LEVELS].sort());
    expect(await check('kolab_visibility_check')).toStrictEqual([...VISIBILITIES].sort());
    expect(await check('version_state_check')).toStrictEqual([...VERSION_STATES].sort());
    expect(await check('review_request_state_check')).toStrictEqual([...REVIEW_REQUEST_STATES].sort());
    expect(await check('outbox_kind_check')).toStrictEqual([...OUTBOX_KINDS].sort());
    expect(await check('outbox_state_check')).toStrictEqual([...OUTBOX_STATES].sort());
    expect(await check('case_file_state_check')).toStrictEqual([...CASE_FILE_STATES].sort());
    expect(await check('position_verdict_check')).toStrictEqual([...POSITION_VERDICTS].sort());
    expect(await check('archive_event_kind_check')).toStrictEqual([...ARCHIVABLE].sort());
    expect(await check('audit_event_action_check')).toStrictEqual([...AUDIT_ACTIONS].sort());
    expect(await check('ruling_verdict_check')).toStrictEqual([...POSITION_VERDICTS].sort());
    expect(await check('ruling_effect_check')).toStrictEqual([...RULING_EFFECTS].sort());
    expect(await check('position_seeks_check')).toStrictEqual([...RULING_EFFECTS].sort());
    expect(await check('kolab_invite_level_check')).toStrictEqual([...INVITE_LEVELS].sort());
    expect(await check('kolab_invitation_level_check')).toStrictEqual([...INVITE_LEVELS].sort());
    expect(await check('node_kind_check')).toStrictEqual([...KINDS].sort());
    expect(await check('work_package_state_check')).toStrictEqual([...WORK_STATES].sort());
    expect(await check('work_event_kind_check')).toStrictEqual([...WORK_EVENT_KINDS].sort());
    expect(await check('evidence_kind_check')).toStrictEqual([...EVIDENCE_KINDS].sort());
    expect(await check('job_kind_check')).toStrictEqual([...JOB_KINDS].sort());
    expect(await check('job_outcome_check')).toStrictEqual([...JOB_OUTCOMES].sort());
    expect(await check('job_said_check')).toStrictEqual([...JOB_ENDS].sort());
    expect(await check('kolab_host_request_kind_check')).toStrictEqual([...HOST_REQUEST_KINDS].sort());
    expect(await check('push_device_platform_check')).toStrictEqual([...PUSH_PLATFORMS].sort());
    expect(await check('notification_pref_level_check')).toStrictEqual([...NOTIFICATION_LEVELS].sort());
    expect(await check('agent_profile_act_for_check')).toStrictEqual([...ACT_FOR].sort());
    expect(await check('doc_mark_reason_check')).toStrictEqual([...DOC_MARK_REASONS].sort());
    expect(await check('doc_mark_settled_how_check')).toStrictEqual([...DOC_MARK_SETTLED].sort());
    expect(await check('doc_delegate_task_check')).toStrictEqual([...DOC_TASKS].sort());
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

test('a database at 0001 reaches 0002: its actors become persons, their sessions and authorship hold, and they can own agents', async () => {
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

  const kolab = await TestKolab.open(store);
  try {
    expect(await kolab.sessionInfo('kjs_old')).toStrictEqual({
      session: sessionKey('kjs_old'), actor: 'lee', kind: 'person', owner: null, role: 'product', layer: 'functional',
      kolab: 'kolab', access: { level: 'write', layers: ['functional', 'technical'] },   // 0006
    });
    expect(await kolab.author('v1')).toStrictEqual({ actor: 'lee', kind: 'person', owner: null, role: 'product' });
    await kolab.addActor('lee-pm', { owner: 'lee' });
    await kolab.grant('kolab', 'lee-pm', 'write');
    const token = await kolab.openSession('lee-pm', 'product');   // beside Lee's own open session
    // Lee's own session, from before 0002, makes him a reviewer of his agent's versions (D33).
    const v2 = await commitReviewed(kolab, token, 'kjs_old', 'orders', { elements: els({ R1: 'Orders can be cancelled within an hour.' }) });
    expect(await kolab.author(v2)).toStrictEqual({ actor: 'lee-pm', kind: 'agent', owner: 'lee', role: 'product' });
  } finally { await kolab.close(); }
});

test('a database at 0002 reaches 0003: settled versions get the base the old check implied, and open drafts none, so they are redrafted', async () => {
  const store = await persistentStore();
  await withDb(async (db) => {
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, 2) })).toStrictEqual({ baselined: false, applied: [1, 2] });
    // Lee's draft d2 was opened on v1; Pat committed v3 since. A rejected r4 and an open draft d5 sit above it.
    await db.exec(`
      insert into actor(id, name) values ('lee', 'Lee'), ('pat', 'Pat');
      insert into session(id, actor_id, active_role) values ('kjs_lee', 'lee', 'product');
      insert into node(id, kind, layer, title) values ('orders', 'functional_spec', 'functional', 'Orders');
      insert into version(id, node_id, seq, layer, state, actor_id, active_role) values
        ('v1', 'orders', 1, 'functional', 'committed', 'lee', 'product'),
        ('d2', 'orders', 2, 'functional', 'drafted', 'lee', 'product'),
        ('v3', 'orders', 3, 'functional', 'committed', 'pat', 'product'),
        ('r4', 'orders', 4, 'functional', 'rejected', 'pat', 'product'),
        ('d5', 'orders', 5, 'functional', 'drafted', 'lee', 'product');
      insert into element(version_id, element_id, ord, text, fingerprint) values
        ('v1', 'R1', 0, 'Orders can be cancelled.', 'x'), ('d2', 'R1', 0, 'Orders can be cancelled by Lee.', 'x'),
        ('v3', 'R1', 0, 'Orders can be cancelled by Pat.', 'x'), ('r4', 'R1', 0, 'No.', 'x'),
        ('d5', 'R1', 0, 'Orders can be cancelled within an hour.', 'x');`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(2) });
    expect((await db.query(`select id, base_version_id from version order by seq`)).rows).toStrictEqual([
      { id: 'v1', base_version_id: null },
      { id: 'd2', base_version_id: null },   // open drafts: their true base is unknowable
      { id: 'v3', base_version_id: 'v1' },
      { id: 'r4', base_version_id: 'v3' },
      { id: 'd5', base_version_id: null },
    ]);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Each open draft is rejected as stale, to be redrafted, rather than risk committing over an
    // edit it never saw: d5 may have been drafted before v3 committed.
    expect(await kolab.review('d2')).toMatchObject({ ok: false, stale: true });
    expect(await kolab.review('d5')).toMatchObject({ ok: false, stale: true });
    expect((await kolab.latestCommitted('orders'))!.id).toBe('v3');
  } finally { await kolab.close(); }
});

test('a database at 0003 reaches 0004: marks from failed rebases become rebase_failed, one open per variant on its live version, each with a question', async () => {
  const store = await persistentStore();
  await withDb(async (db) => {
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, 3) })).toStrictEqual({ baselined: false, applied: [1, 2, 3] });
    // P is at p4. Variant V sits on p1. Before W1.17, rebases onto p2 and p3 failed, leaving mA
    // and mB; then W1.17 re-pointed the older, mA, at p4's failure and reworded its question.
    // V also has an older, settled failure (m0) and a changed mark (m4).
    // W's failure has no question: W1.17's first commit could swallow a failure to ask.
    // X's failure was marked on x1 just after x2 superseded it, with no lock to stop it.
    // Y's failure sits on y0, but Y has since committed y1 onto p4, P's latest.
    await db.exec(`
      insert into actor(id, name) values ('lee', 'Lee');
      insert into session(id, actor_id, active_role) values ('kjs_lee', 'lee', 'product');
      insert into node(id, kind, layer, title) values
        ('P', 'functional_spec', 'functional', 'P'), ('V', 'prototype', 'functional', 'V'),
        ('W', 'prototype', 'functional', 'W'), ('X', 'prototype', 'functional', 'X'),
        ('Y', 'prototype', 'functional', 'Y');   -- the variants are prototypes: a kolab holds one spec (0027)
      insert into version(id, node_id, seq, parent_version_id, base_version_id, layer, state, actor_id, active_role) values
        ('p1', 'P', 1, null, null, 'functional', 'committed', 'lee', 'product'),
        ('p2', 'P', 2, null, 'p1', 'functional', 'committed', 'lee', 'product'),
        ('p3', 'P', 3, null, 'p2', 'functional', 'committed', 'lee', 'product'),
        ('p4', 'P', 4, null, 'p3', 'functional', 'committed', 'lee', 'product'),
        ('v1', 'V', 1, 'p1', null, 'functional', 'committed', 'lee', 'product'),
        ('w1', 'W', 1, 'p1', null, 'functional', 'committed', 'lee', 'product'),
        ('x1', 'X', 1, 'p1', null, 'functional', 'committed', 'lee', 'product'),
        ('x2', 'X', 2, 'p1', 'x1', 'functional', 'committed', 'lee', 'product'),
        ('y0', 'Y', 1, 'p1', null, 'functional', 'committed', 'lee', 'product'),
        ('y1', 'Y', 2, 'p4', 'y0', 'functional', 'committed', 'lee', 'product');
      insert into element(version_id, element_id, ord, text, fingerprint) values
        ('p1', 'E1', 0, 'One.', 'x'), ('p2', 'E1', 0, 'Two.', 'x'), ('p3', 'E1', 0, 'Three.', 'x'),
        ('p4', 'E1', 0, 'Four.', 'x'), ('v1', 'E1', 0, 'One.', 'x'), ('w1', 'E1', 0, 'One.', 'x'),
        ('x1', 'E1', 0, 'One.', 'x'), ('x2', 'E1', 0, 'One.', 'x'), ('y0', 'E1', 0, 'One.', 'x'),
        ('y1', 'E1', 0, 'Four.', 'x');
      insert into invalidation(id, version_id, triggered_by, reason, state, cleared_by, created_at) values
        ('m0', 'v1', 'p1', 'review_failed', 'cleared', 'rebase v0 passed review', '2026-01-01'),
        ('mA', 'v1', 'p4', 'review_failed', 'open', null, '2026-01-02'),
        ('mB', 'v1', 'p3', 'review_failed', 'open', null, '2026-01-03'),
        ('m3', 'w1', 'p3', 'review_failed', 'open', null, '2026-01-03'),
        ('m4', 'v1', 'p2', 'changed', 'open', null, '2026-01-02'),
        ('mX', 'x1', 'p3', 'review_failed', 'open', null, '2026-01-03'),
        ('mY', 'y0', 'p3', 'review_failed', 'open', null, '2026-01-03');
      insert into query(id, version_id, invalidation_id, question) values
        ('qA', 'v1', 'mA', 'Rebasing onto the new parent failed review: p4 says no.'),
        ('qB', 'v1', 'mB', 'Rebasing onto the new parent failed review: p3 says no.'),
        ('qX', 'x1', 'mX', 'Rebasing onto the new parent failed review: no.'),
        ('qY', 'y0', 'mY', 'Rebasing onto the new parent failed review: no.');`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(3) });
    expect((await db.query(`select id, version_id, triggered_by, reason, state, cleared_by from invalidation order by id collate "C"`)).rows).toStrictEqual([
      { id: 'm0', version_id: 'v1', triggered_by: 'p1', reason: 'rebase_failed', state: 'cleared', cleared_by: 'rebase v0 passed review' },
      { id: 'm3', version_id: 'w1', triggered_by: 'p3', reason: 'rebase_failed', state: 'open', cleared_by: null },
      { id: 'm4', version_id: 'v1', triggered_by: 'p2', reason: 'changed', state: 'open', cleared_by: null },
      // The newest parent wins, not the newest mark.
      { id: 'mA', version_id: 'v1', triggered_by: 'p4', reason: 'rebase_failed', state: 'open', cleared_by: null },
      { id: 'mB', version_id: 'v1', triggered_by: 'p3', reason: 'rebase_failed', state: 'cleared', cleared_by: 'merged into mA by migration 0004' },
      // Moved to X's live version, where the engine finds it.
      { id: 'mX', version_id: 'x2', triggered_by: 'p3', reason: 'rebase_failed', state: 'open', cleared_by: null },
      { id: 'mY', version_id: 'y1', triggered_by: 'p3', reason: 'rebase_failed', state: 'cleared',
        cleared_by: "settled by migration 0004: y1 sits on the parent's latest version" },
    ]);
    expect((await db.query(`select id, invalidation_id, state, answer from query order by id collate "C"`)).rows).toStrictEqual([
      { id: 'q0004_m3', invalidation_id: 'm3', state: 'open', answer: null },
      { id: 'qA', invalidation_id: 'mA', state: 'open', answer: null },
      { id: 'qB', invalidation_id: 'mB', state: 'answered', answer: 'merged into mark mA, the one failed rebase this variant keeps open' },
      { id: 'qX', invalidation_id: 'mX', state: 'open', answer: null },
      { id: 'qY', invalidation_id: 'mY', state: 'answered', answer: "resolved: the variant sits on its parent's latest version" },
    ]);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    expect((await kolab.openQueries()).find((q) => q.id === 'q0004_m3')?.question).toMatch(/^Rebasing onto the new parent failed; the reason was not recorded\./);
    // P's next commit rebases the variants, and each rebase that passes settles its mark.
    await kolab.commit('kjs_lee', 'P', { elements: els({ E1: 'Five.' }) });
    await kolab.drainOutbox();
    expect((await kolab.openMarks()).map((m) => m.reason)).toStrictEqual(['changed']);
    expect((await kolab.openQueries())).toStrictEqual([]);
  } finally { await kolab.close(); }
});

test('a database at 0004 reaches 0005: a ruling can be stored with no case file, naming what it rules on, and positions carry their own verdicts', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'optional_case_file');
  expect(at).toBe(4);
  await withDb(async (db) => {
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at) })).toStrictEqual({ baselined: false, applied: versions.slice(0, at) });
    await db.exec(`
      insert into actor(id, name) values ('lee', 'Lee');
      insert into node(id, kind, layer, title) values ('orders', 'functional_spec', 'functional', 'Orders');
      insert into version(id, node_id, seq, layer, state, actor_id, active_role) values
        ('v1', 'orders', 1, 'functional', 'committed', 'lee', 'product');
      insert into case_file(id, version_id, element_id, state) values ('c1', 'v1', 'R1', 'ruled');
      insert into position(id, case_file_id, actor_id, claim, evidence) values
        ('p1', 'c1', 'lee-pm', 'R1 stands.', '[]'), ('p2', 'c1', 'lee-eng', 'R1 cannot be met.', '[]');
      insert into ruling(id, case_file_id, actor_id, verdict, text) values ('r1', 'c1', 'lee', 'sustained', 'The spec stands.');`);
    // Before: a ruling needs a case file.
    expect(await rejection(db.query(`insert into ruling(id, actor_id, verdict, text) values ('r0', 'lee', 'sustained', 'No case.')`)))
      .toMatch(/case_file_id/);

    // Checked at 0005 itself, so each assertion below hits the constraint it names; 0006's kolab
    // keys would otherwise refuse some of these rows first.
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [versions[at]] });
    // A ruling given directly (CASE3, D16): its author, what it rules on, its body and what it
    // replaces. No case file, and no sustained/overruled outcome.
    await db.exec(`
      insert into ruling(id, actor_id, version_id, element_id, text, replaces) values
        ('d16', 'lee', 'v1', 'R1', 'A ruling can stand without a case file.', 'A ruling only resolves a case file.');
      insert into ruling(id, actor_id, version_id, text) values ('d17', 'lee', 'v1', 'Prior Art stays outside the model.');`);
    expect((await db.query(`select id, case_file_id, version_id, element_id, actor_id, verdict, text, replaces from ruling order by id collate "C"`)).rows).toStrictEqual([
      { id: 'd16', case_file_id: null, version_id: 'v1', element_id: 'R1', actor_id: 'lee', verdict: null,
        text: 'A ruling can stand without a case file.', replaces: 'A ruling only resolves a case file.' },
      { id: 'd17', case_file_id: null, version_id: 'v1', element_id: null, actor_id: 'lee', verdict: null,
        text: 'Prior Art stays outside the model.', replaces: null },
      { id: 'r1', case_file_id: 'c1', version_id: null, element_id: null, actor_id: 'lee', verdict: 'sustained', text: 'The spec stands.', replaces: null },
    ]);
    // Each position of a case file gets its own outcome (CASE2).
    await db.exec(`update position set verdict = case id when 'p1' then 'sustained' else 'overruled' end`);
    expect((await db.query(`select id, verdict from position order by id`)).rows)
      .toStrictEqual([{ id: 'p1', verdict: 'sustained' }, { id: 'p2', verdict: 'overruled' }]);
    expect(await rejection(db.query(`update position set verdict = 'maybe' where id = 'p1'`))).toMatch(/position_verdict_check/);

    // A ruling rules on a case file or on a version, never neither or both, and an element only
    // within a version.
    expect(await rejection(db.query(`insert into ruling(id, actor_id, text) values ('r2', 'lee', 'On nothing.')`)))
      .toMatch(/ruling_subject_check/);
    expect(await rejection(db.query(`insert into ruling(id, case_file_id, version_id, actor_id, text) values ('r3', 'c1', 'v1', 'lee', 'Both.')`)))
      .toMatch(/ruling_subject_check/);
    expect(await rejection(db.query(`insert into ruling(id, case_file_id, element_id, actor_id, text) values ('r4', 'c1', 'R1', 'lee', 'Stray element.')`)))
      .toMatch(/ruling_subject_check/);
    expect(await rejection(db.query(`insert into ruling(id, version_id, actor_id, text) values ('r5', 'nope', 'lee', 'No such version.')`)))
      .toMatch(/ruling_version_id_fkey/);
    expect(await rejection(db.query(`insert into ruling(id, case_file_id, actor_id, verdict, text) values ('r6', 'c1', 'lee', 'maybe', 'Neither.')`)))
      .toMatch(/ruling_verdict_check/);
    expect((await migrate(db)).applied).toStrictEqual(versions.slice(at + 1));
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());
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
    expect((await db.query(`select id, owner_id, title, visibility from kolab`)).rows).toStrictEqual([{ id: 'kolab', owner_id: 'konjir', title: 'Kolab', visibility: 'private' }]);
    expect((await db.query(`select id, kind from account order by id collate "C"`)).rows).toStrictEqual([
      { id: 'konjir', kind: 'organization' }, { id: 'lee', kind: 'user' }, { id: 'mirror-product', kind: 'user' }, { id: 'pat', kind: 'user' },
    ]);
    expect((await db.query(`select user_id, role from org_member where org_id = 'konjir' order by user_id collate "C"`)).rows).toStrictEqual([
      { user_id: 'lee', role: 'member' }, { user_id: 'mirror-product', role: 'member' }, { user_id: 'pat', role: 'member' },
    ]);
    expect((await db.query(`select coalesce(user_id, agent_id) as who, level, functional, technical from kolab_grant order by coalesce(user_id, agent_id) collate "C"`)).rows).toStrictEqual([
      { who: 'lee', level: 'write', functional: true, technical: true },
      { who: 'lee-pm', level: 'write', functional: true, technical: true },
      { who: 'mirror-product', level: 'write', functional: true, technical: true },
      { who: 'pat', level: 'write', functional: true, technical: true },
    ]);
    // Every row is keyed by it.
    for (const t of ['session', 'node', 'version', 'element', 'delta', 'edge', 'invalidation', 'invalidation_cause', 'query', 'case_file', 'position', 'precedent', 'ruling']) {
      expect(`${t}: ${JSON.stringify((await db.query(`select distinct kolab_id from ${t}`)).rows)}`).toBe(`${t}: [{"kolab_id":"kolab"}]`);
    }
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Open sessions keep working, in kolab, with the access everyone had before.
    expect(await kolab.sessionInfo('kjs_pm')).toMatchObject({ actor: 'lee-pm', owner: 'lee', kolab: 'kolab', access: { level: 'write', layers: ['functional', 'technical'] } });
    // Everyone holds Write on both layers, so pat, say, reviews lee-pm's version (W1.6).
    const pat = await kolab.openSession('pat', 'product');
    const v2 = await commitReviewed(kolab, 'kjs_pm', pat, 'kolab', { elements: els({ TEN1: 'Konjir is one hosted service that every account shares.' }) });
    expect(await kolab.author(v2)).toStrictEqual({ actor: 'lee-pm', kind: 'agent', owner: 'lee', role: 'product' });
    expect((await kolab.listNodes(undefined, 'kolab')).map((n) => n.id)).toStrictEqual(['kolab-binding', 'kolab']);
    // An agent of the organization now, which a person's agent couldn't be before.
    await kolab.addActor('konjir-bot', { owner: 'konjir' });
    await kolab.grant('kolab', 'konjir-bot', 'read');
    expect(await kolab.access('konjir-bot', 'kolab')).toStrictEqual({ level: 'read', layers: [] });
    // Lee's grant can shrink like anyone's: her agent's open session narrows to it.
    await kolab.grant('kolab', 'lee', 'write', { layers: ['technical'] });
    expect((await kolab.sessionInfo('kjs_pm')).access).toStrictEqual({ level: 'write', layers: ['technical'] });
    const ended: string[] = [];
    kolab.onEvent((e) => { if ('session' in e) ended.push(e.id); });
    // With no grant, and no base permission for members, Lee reaches nothing: her session ends, and so does her agent's.
    expect(await kolab.revoke('kolab', 'lee')).toStrictEqual({ ended: 2 });
    expect(ended.sort()).toStrictEqual([sessionKey('kjs_lee'), sessionKey('kjs_pm')].sort());
  } finally { await kolab.close(); }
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

test('0008 refuses a database with a node name no address can name, naming it', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'node_names');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`
      insert into account(id, kind, name) values ('konjir', 'organization', 'Konjir');
      insert into kolab(id, owner_id, title) values ('kolab', 'konjir', 'Kolab');
      insert into node(id, kind, layer, title, kolab_id) values
        ('shop/x', 'functional_spec', 'functional', 'X', 'kolab'), ('fine', 'functional_spec', 'functional', 'Fine', 'kolab');`);
    expect(await rejection(migrate(db))).toMatch(/0008_node_names\.sql failed: .*these nodes have names no address can name.*: shop\/x \(kolab kolab\); rename them first/);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual(versions.slice(0, at));
  });
});

test('a database at 0007 reaches 0008: each node keeps its id, which becomes its name in its kolab, and another kolab may use the name', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'node_names');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // The test server after 0006: Konjir's own kolab, with the spec, its binding and its plan.
    await db.exec(`
      insert into account(id, kind, name) values ('konjir', 'organization', 'Konjir'), ('lee', 'user', 'Lee');
      insert into actor(id, name) values ('lee', 'Lee');
      insert into kolab(id, owner_id, title) values ('kolab', 'konjir', 'Kolab');
      insert into node(id, kind, layer, title, kolab_id) values
        ('kolab', 'functional_spec', 'functional', 'Kolab', 'kolab'),
        ('kolab-binding', 'technical_binding', 'technical', 'Binding', 'kolab'),
        ('kolab-plan', 'wbs', 'technical', 'Plan', 'kolab');
      insert into version(id, node_id, seq, layer, state, actor_id, active_role) values
        ('s1', 'kolab', 1, 'functional', 'committed', 'lee', 'product');
      insert into element(version_id, element_id, ord, text, fingerprint) values ('s1', 'TEN1', 0, 'Konjir is one hosted service.', 'x');`);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: versions.slice(at) });
    expect((await db.query(`select id, name, kolab_id from node order by id`)).rows).toStrictEqual([
      { id: 'kolab', name: 'kolab', kolab_id: 'kolab' },
      { id: 'kolab-binding', name: 'kolab-binding', kolab_id: 'kolab' },
      { id: 'kolab-plan', name: 'kolab-plan', kolab_id: 'kolab' },
    ]);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // kj:kolab/kolab, the spec's own address (D15), resolves from anywhere.
    expect(await kolab.resolve('kj:kolab/kolab@1#TEN1', { system: 'shop' })).toMatchObject({ status: 'ok', content: 'Konjir is one hosted service.' });
    // 0027: the plan is a plan now, of its kolab's one binding, which binds its kolab's one spec (D77, D78).
    expect((await kolab.db.query(`select name, kind, parent_node_id from node order by name`)).rows).toStrictEqual([
      { name: 'kolab', kind: 'spec', parent_node_id: null },
      { name: 'kolab-binding', kind: 'binding', parent_node_id: 'kolab' },
      { name: 'kolab-plan', kind: 'plan', parent_node_id: 'kolab-binding' },
    ]);
    // Another kolab's binding may be called kolab-binding too, beside its own spec.
    await kolab.createKolab('shop', { owner: 'lee' });
    const pm = await kolab.openSession('lee', 'product', { kolab: 'shop' });
    await kolab.createNode(pm, 'spec', 'Shop', 'shop');
    await kolab.endSession(pm, { by: 'lee' });
    const s = await kolab.openSession('lee', 'engineer', { kolab: 'shop' });
    expect(await kolab.createNode(s, 'binding', 'Binding', 'kolab-binding')).toMatch(/^~[0-9A-Z]{26}$/);
    expect((await kolab.listNodes(undefined, 'kolab')).map((n) => n.name)).toStrictEqual(['kolab-binding', 'kolab-plan', 'kolab']);   // by kind, then name
  } finally { await kolab.close(); }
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
    expect(await rejection(db.query(`insert into session(id, actor_id, active_role, kolab_id, expires_at) values ('kjs_plain', 'lee', 'product', 'kolab', now() + interval '1 day')`)))
      .toMatch(/session_id_is_key/);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Both open tokens still work, the agent's included; whoami names each by its key, never its token.
    expect(await kolab.sessionOpen(lee)).toBe(true);
    expect(await kolab.sessionInfo(pm)).toMatchObject({ session: sessionKey(pm), actor: 'lee-pm', owner: 'lee', kolab: 'kolab' });
    expect(JSON.stringify(await kolab.sessionInfo(pm))).not.toContain(pm);
    expect(await kolab.sessionOpen(old)).toBe(false);
    // The hash itself is no token.
    expect(await kolab.sessionOpen(sessionKey(pm))).toBe(false);
    expect(await kolab.sessionInfo(lee)).toMatchObject({ session: sessionKey(lee), actor: 'lee', role: 'engineer' });
    // Lee's session ends by her actor, since an admin who didn't keep a token can't name it by one.
    expect(await kolab.endSession({ actor: 'lee' })).toBe(sessionKey(lee));
    expect(await kolab.sessionOpen(lee)).toBe(false);
    // The agent writes with its old token, and Lee, in a new session, reviews it.
    const reviewer = await kolab.openSession('lee', 'product');
    const spec = await kolab.createNode(pm, 'spec', 'Kolab', 'kolab');
    await commitReviewed(kolab, pm, reviewer, spec, { elements: els({ TEN1: 'Konjir is one hosted service.' }) });
    // Ending a migrated session by its token tells listeners by the same key.
    const ended: string[] = [];
    kolab.onEvent((e) => { if ('session' in e) ended.push(e.id); });
    expect(await kolab.endSession(pm)).toBe(sessionKey(pm));
    expect(ended).toStrictEqual([sessionKey(pm)]);
    expect(await kolab.sessionOpen(pm)).toBe(false);
  } finally { await kolab.close(); }
});

test('a database reaches the rulings migration: rows made before it keep their unknown dates, and every new ruling is dated, says what it does and is a person\'s', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'rulings_and_case_files');
  expect(at).toBeGreaterThan(MIGRATIONS.findIndex((x) => x.name === 'durable_waits'));
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // No verb wrote these tables before, so what is there was written by hand, with no dates.
    await db.exec(`
      insert into account(id, kind, name) values ('konjir', 'organization', 'Konjir'), ('lee', 'user', 'Lee');
      insert into actor(id, name) values ('lee', 'Lee');
      insert into actor(id, name, kind, owner_id) values ('lee-pm', 'Lee PM', 'agent', 'lee');
      insert into kolab(id, owner_id, title) values ('kolab', 'konjir', 'Kolab');
      insert into node(id, name, kind, layer, title, kolab_id) values ('kolab', 'kolab', 'functional_spec', 'functional', 'Kolab', 'kolab');
      insert into version(id, node_id, seq, layer, state, actor_id, active_role) values ('s1', 'kolab', 1, 'functional', 'committed', 'lee', 'product');
      insert into case_file(id, version_id, element_id, state) values ('c1', 's1', 'CASE4', 'ruled');
      insert into position(id, case_file_id, actor_id, claim, evidence) values ('p1', 'c1', 'lee-pm', 'Dates matter.', '{"by": "hand"}');
      insert into ruling(id, case_file_id, actor_id, verdict, text) values ('r1', 'c1', 'lee-pm', 'sustained', 'Record the date.');
      insert into ruling(id, version_id, element_id, actor_id, text) values ('d16', 's1', 'CASE3', 'lee', 'A ruling can stand without a case file.');`);
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [versions[at]] });
    // Nothing is guessed: their dates and effects stay unknown, and the agent's old ruling stays.
    expect((await db.query(`select id, ruled_at, effect from ruling order by id`)).rows).toStrictEqual([
      { id: 'd16', ruled_at: null, effect: null }, { id: 'r1', ruled_at: null, effect: null },
    ]);
    expect((await db.query(`select id, opened_at, opened_by from case_file`)).rows).toStrictEqual([{ id: 'c1', opened_at: null, opened_by: null }]);
    // Every new one is dated by the database, says what it does (CASE6), and is a person's (CASE2).
    await db.query(`insert into ruling(id, version_id, actor_id, text, effect) values ('d50', 's1', 'lee', 'Complete it all.', 'change_intent')`);
    expect((await db.query<{ ruled_at: Date | string }>(`select ruled_at from ruling where id = 'd50'`)).rows[0].ruled_at).not.toBeNull();
    expect(await rejection(db.query(`insert into ruling(id, version_id, actor_id, text) values ('x1', 's1', 'lee', 'No effect.')`))).toMatch(/ruling_has_effect/);
    expect(await rejection(db.query(`insert into ruling(id, version_id, actor_id, text, effect) values ('x2', 's1', 'lee-pm', 'An agent.', 'keep_intent')`)))
      .toMatch(/lee-pm is not a person/);
    expect(await rejection(db.query(`insert into ruling(id, version_id, actor_id, text, effect) values ('x3', 's1', 'lee', 'Bad.', 'perhaps')`)))
      .toMatch(/ruling_effect_check/);
    // A case file is ruled on once, and a new one says who opened it on what question.
    expect(await rejection(db.query(`insert into ruling(id, case_file_id, actor_id, text, effect) values ('x4', 'c1', 'lee', 'Again.', 'keep_intent')`)))
      .toMatch(/one_ruling_per_case_file/);
    expect(await rejection(db.query(`insert into case_file(id, version_id, element_id) values ('c2', 's1', 'CASE1')`))).toMatch(/case_file_opened/);
    expect(await rejection(db.query(`update ruling set text = 'Rewritten.' where id = 'd16'`))).toMatch(/a ruling never changes once given/);
    expect((await migrate(db)).applied).toStrictEqual(versions.slice(at + 1));
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());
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
    expect((await db.query(`select 1 from kolab where archived_at is not null union all select 1 from account where archived_at is not null`)).rows).toStrictEqual([]);
  }, store);
  expect(await withDb(schemaOf, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    expect(await kolab.sessionInfo(lee)).toMatchObject({ actor: 'lee', kolab: 'kolab', access: { level: 'write' } });
    expect((await kolab.listKolabs()).map((k) => k.id)).toStrictEqual(['kolab']);
    expect(await kolab.archive({ organization: 'konjir' })).toMatchObject({ kolabs: ['kolab'], ended: 1 });
    expect(await kolab.sessionOpen(lee)).toBe(false);
  } finally { await kolab.close(); }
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

  const kolab = await TestKolab.open(store);
  try {
    // A session opened before it still works, and ending it records who did.
    expect(await kolab.sessionInfo(lee)).toMatchObject({ actor: 'lee', kolab: 'kolab' });
    await kolab.endSession(lee);
    expect((await kolab.db.query(`select opened_by, ended_by from session where id = $1`, [sessionKey(lee)])).rows).toStrictEqual([{ opened_by: null, ended_by: 'lee' }]);
    // Archiving an old actor or kolab still works: nothing about it is checked again.
    await kolab.archive({ kolab: 'kolab' });
    await kolab.unarchive({ kolab: 'kolab' });
  } finally { await kolab.close(); }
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
    expect(await rejection(migrate(db, { migrations: [m1] }))).toMatch(/has migration 0002_m2\.sql, which this release of Kolab doesn't know/);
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
    expect(await rejection(checkMigrations(db, { migrations: [m1] }))).toMatch(/has migration 0002_m2\.sql, which this release of Kolab doesn't know/);
    expect(await rejection(checkMigrations(db, { migrations: [m1, m(2, `insert into t values (3)`)] }))).toMatch(/migration 0002_m2\.sql has changed/);
  });
});

test('Kolab opened without migrating refuses a database that needs a migration, and opens a current one unchanged', async () => {
  const fresh = await persistentStore();
  expect(await rejection(Kolab.open({ ...fresh, migrate: false }))).toMatch(/no migration record/);
  await withDb(async (db) => {
    expect((await db.query<{ t: string | null }>(`select to_regclass('public.kj_migration')::text as t`)).rows[0].t).toBeNull();
  }, fresh);

  const store = await persistentStore();
  await withDb((db) => migrate(db), store);
  const kolab = await Kolab.open({ ...store, migrate: false });
  try {
    expect((await recorded(kolab.db)).map((r) => r.version)).toStrictEqual(versions);
  } finally {
    await kolab.close();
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
    const opened = await Promise.all([1, 2, 3, 4].map(() => TestKolab.open(store)));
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

/** One element row, with its real fingerprint, as Kolab writes it. */
const elRow = (version: string, id: string, ord: number, text: string) => `('${version}', '${id}', ${ord}, '${text}', '${fingerprint(text)}')`;
/** One link row, pinned to its target's text as it was linked. */
const edgeRow = (id: string, kind: string, source: string, sourceEl: string | null, target: string, targetEl: string, text: string, heldBy = 'mirror-engineer') =>
  `('${id}', '${kind}', '${source}', ${sourceEl === null ? 'null' : `'${sourceEl}'`}, '${target}', '${targetEl}', '${fingerprint(text)}', '${heldBy}')`;
const V = 'insert into version(id, node_id, seq, base_version_id, layer, state, actor_id, active_role, submitted_by) values';
const N = 'insert into node(id, name, kind, layer, title, kolab_id, created_by) values';
const E = 'insert into element(version_id, element_id, ord, text, fingerprint) values';
const L = 'insert into edge(id, kind, source_version_id, source_element_id, target_version_id, target_element_id, target_fingerprint, held_by) values';

/**
 * Production as 0026 leaves it, by its shapes: Konjir's own kolab with its spec, its binding, its
 * plan (a wbs) and a prototype, the binding with a version in review; the demo walkthrough's two
 * kolabs (a spec and its binding; a spec alone, whose node name another kolab has); a kolab with
 * two bindings whose wbs links one; an archived kolab with a spec, a binding and a wbs; and a
 * superseded plan version that linked the spec directly, before D78.
 */
const BEFORE_KINDS = `
  insert into account(id, kind, name, created_by) values ('konjir', 'organization', 'Konjir', 'admin'), ('lee', 'user', 'Lee', 'admin'),
    ('acme-r1', 'organization', 'Acme', 'admin'), ('globex-r1', 'organization', 'Globex', 'admin');
  insert into actor(id, name, created_by) values ('lee', 'Lee', 'admin');
  insert into actor(id, name, kind, owner_id, created_by) values ('mirror-product', 'mirror-product', 'agent', 'konjir', 'admin'),
    ('mirror-engineer', 'mirror-engineer', 'agent', 'konjir', 'admin');
  insert into kolab(id, owner_id, title, created_by) values ('kolab', 'konjir', 'Kolab', 'admin'), ('acme-demo-r1', 'acme-r1', 'Acme', 'admin'),
    ('globex-demo-r1', 'globex-r1', 'Globex', 'admin'), ('lab', 'lee', 'Lab', 'admin'), ('old', 'lee', 'Old', 'admin');
  ${N} ('kolab', 'kolab', 'functional_spec', 'functional', 'Kolab — Functional Spec', 'kolab', 'admin'),
    ('kolab-binding', 'kolab-binding', 'technical_binding', 'technical', 'Kolab — Technical Binding', 'kolab', 'admin'),
    ('kolab-plan', 'kolab-plan', 'wbs', 'technical', 'Kolab — Plan', 'kolab', 'admin'),
    ('kolab-page', 'kolab-page', 'prototype', 'functional', 'Konjir Kolab', 'kolab', 'admin'),
    ('invitations', 'invitations', 'functional_spec', 'functional', 'Team invitations', 'acme-demo-r1', 'admin'),
    ('invitations-binding', 'invitations-binding', 'technical_binding', 'technical', 'Team invitations on Node', 'acme-demo-r1', 'admin'),
    ('~01JG0000000000000000000000', 'invitations', 'functional_spec', 'functional', 'Globex invitations', 'globex-demo-r1', 'admin'),
    ('lab-spec', 'lab-spec', 'functional_spec', 'functional', 'Lab', 'lab', 'admin'),
    ('lab-api', 'lab-api', 'technical_binding', 'technical', 'Lab API', 'lab', 'admin'),
    ('lab-ui', 'lab-ui', 'technical_binding', 'technical', 'Lab UI', 'lab', 'admin'),
    ('lab-plan', 'lab-plan', 'wbs', 'technical', 'Lab API plan', 'lab', 'admin'),
    ('old-spec', 'old-spec', 'functional_spec', 'functional', 'Old', 'old', 'admin'),
    ('old-binding', 'old-binding', 'technical_binding', 'technical', 'Old binding', 'old', 'admin'),
    ('old-plan', 'old-plan', 'wbs', 'technical', 'Old plan', 'old', 'admin');
  ${V} ('s1', 'kolab', 1, null, 'functional', 'committed', 'mirror-product', 'product', 'mirror-product'),
    ('s2', 'kolab', 2, 's1', 'functional', 'committed', 'mirror-product', 'product', 'mirror-product'),
    ('b1', 'kolab-binding', 1, null, 'technical', 'committed', 'mirror-engineer', 'engineer', 'mirror-engineer'),
    ('b2', 'kolab-binding', 2, 'b1', 'technical', 'committed', 'mirror-engineer', 'engineer', 'mirror-engineer'),
    ('b3', 'kolab-binding', 3, 'b2', 'technical', 'in_review', 'mirror-engineer', 'engineer', 'mirror-engineer'),
    ('w1', 'kolab-plan', 1, null, 'technical', 'committed', 'mirror-engineer', 'engineer', 'mirror-engineer'),
    ('w2', 'kolab-plan', 2, 'w1', 'technical', 'committed', 'mirror-engineer', 'engineer', 'mirror-engineer'),
    ('k1', 'kolab-page', 1, null, 'functional', 'committed', 'mirror-product', 'product', 'mirror-product'),
    ('ai1', 'invitations', 1, null, 'functional', 'committed', 'mirror-product', 'product', 'mirror-product'),
    ('ab1', 'invitations-binding', 1, null, 'technical', 'committed', 'mirror-engineer', 'engineer', 'mirror-engineer'),
    ('gi1', '~01JG0000000000000000000000', 1, null, 'functional', 'committed', 'mirror-product', 'product', 'mirror-product'),
    ('ls1', 'lab-spec', 1, null, 'functional', 'committed', 'lee', 'product', 'lee'),
    ('la1', 'lab-api', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
    ('lu1', 'lab-ui', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
    ('lp1', 'lab-plan', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
    ('os1', 'old-spec', 1, null, 'functional', 'committed', 'lee', 'product', 'lee');
  ${E} ${elRow('s1', 'TEN1', 0, 'Konjir is one hosted service.')}, ${elRow('s1', 'KON1', 1, 'A kolab holds specs.')},
    ${elRow('s2', 'TEN1', 0, 'Konjir is one hosted service.')}, ${elRow('s2', 'KON1', 1, 'A kolab holds exactly one functional spec.')},
    ${elRow('b1', 'TEN-DATA', 0, 'Every row carries its kolab.')}, ${elRow('b2', 'TEN-DATA', 0, 'Every row carries its kolab.')},
    ${elRow('b2', 'KON-MODEL', 1, 'Node kinds are free labels.')},
    ${elRow('b3', 'TEN-DATA', 0, 'Every row carries its kolab.')}, ${elRow('b3', 'KON-MODEL', 1, 'Node kinds are typed.')},
    ${elRow('w1', 'W1.3', 0, 'Accounts and kolabs.')}, ${elRow('w2', 'W1.3', 0, 'Accounts and kolabs.')}, ${elRow('w2', 'W4.1', 1, 'Typed konstruct kinds.')},
    ${elRow('k1', 'home', 0, 'https://claude.ai/artifact/99doLyY9QFgZZkENDb4GNa')},
    ${elRow('ai1', 'R1', 0, 'An admin invites a teammate by email.')}, ${elRow('ab1', 'b1', 0, 'An invites table.')},
    ${elRow('gi1', 'R1', 0, 'Globex invites by link.')}, ${elRow('ls1', 'R1', 0, 'Lab runs.')},
    ${elRow('la1', 'a1', 0, 'An API.')}, ${elRow('lu1', 'u1', 0, 'A page.')}, ${elRow('lp1', 'p1', 0, 'Build the API.')},
    ${elRow('os1', 'R1', 0, 'Old runs.')};
  ${L} ${edgeRow('e-b1', 'dependency', 'b1', 'TEN-DATA', 's1', 'TEN1', 'Konjir is one hosted service.')},
    ${edgeRow('e-b2', 'dependency', 'b2', 'TEN-DATA', 's2', 'TEN1', 'Konjir is one hosted service.')},
    ${edgeRow('e-b2k', 'dependency', 'b2', 'KON-MODEL', 's2', 'KON1', 'A kolab holds exactly one functional spec.')},
    ${edgeRow('e-b3', 'dependency', 'b3', 'TEN-DATA', 's2', 'TEN1', 'Konjir is one hosted service.')},
    ${edgeRow('e-b3k', 'dependency', 'b3', 'KON-MODEL', 's2', 'KON1', 'A kolab holds exactly one functional spec.')},
    ${edgeRow('e-w1', 'dependency', 'w1', 'W1.3', 's1', 'TEN1', 'Konjir is one hosted service.')},
    ${edgeRow('e-w2', 'dependency', 'w2', 'W1.3', 'b2', 'TEN-DATA', 'Every row carries its kolab.')},
    ${edgeRow('e-w2k', 'dependency', 'w2', 'W4.1', 'b2', 'KON-MODEL', 'Node kinds are free labels.')},
    ${edgeRow('e-k1', 'equivalence', 'k1', 'home', 's2', 'TEN1', 'Konjir is one hosted service.', 'mirror-product')},
    ${edgeRow('e-ab1', 'dependency', 'ab1', 'b1', 'ai1', 'R1', 'An admin invites a teammate by email.')},
    ${edgeRow('e-la1', 'dependency', 'la1', 'a1', 'ls1', 'R1', 'Lab runs.', 'lee')},
    ${edgeRow('e-lu1', 'dependency', 'lu1', 'u1', 'ls1', 'R1', 'Lab runs.', 'lee')},
    ${edgeRow('e-lp1', 'dependency', 'lp1', 'p1', 'la1', 'a1', 'An API.', 'lee')};
  update kolab set archived_at = now() where id = 'old';`;

/** Every row of a database's Konjir data but the nodes, to show a migration lost nothing. */
async function konjirRows(db: Db) {
  const rows: Record<string, unknown[]> = {};
  for (const [t, key] of [['version', 'id'], ['element', 'version_id, element_id'], ['edge', 'id'], ['delta', 'id'], ['invalidation', 'id'], ['query', 'id'],
    ['kolab', 'id'], ['account', 'id'], ['actor', 'id']] as const) {
    rows[t] = (await db.query(`select * from ${t} order by ${key}`)).rows;
  }
  return rows;
}

test('a database at 0026 reaches 0027: each node is mapped by its label, wbs becomes plan, each binding names its spec and each plan its binding, and nothing else changes', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(BEFORE_KINDS);
    const before = await konjirRows(db);
    const nodesBefore = (await db.query<Record<string, unknown>>(`select * from node order by id`)).rows;
    // The preflight finds nothing to refuse, and says which parent 0027 will give each node and why.
    const { refusals, parents } = await preflight0027(db);
    expect(refusals).toStrictEqual([]);
    expect(parents.filter((p) => p.kolab_id === 'kolab' || p.kolab_id === 'lab')).toStrictEqual([
      { kolab_id: 'kolab', node: 'kolab-binding', kind: 'binding', parent: 'kolab', how: 'its kolab\'s one spec' },
      { kolab_id: 'kolab', node: 'kolab-plan', kind: 'plan', parent: 'kolab-binding', how: 'the one binding its links reach' },
      { kolab_id: 'lab', node: 'lab-api', kind: 'binding', parent: 'lab-spec', how: 'its kolab\'s one spec' },
      { kolab_id: 'lab', node: 'lab-ui', kind: 'binding', parent: 'lab-spec', how: 'its kolab\'s one spec' },
      { kolab_id: 'lab', node: 'lab-plan', kind: 'plan', parent: 'lab-api', how: 'the one binding its links reach' },
    ]);
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [versions[at]] });
    // Each parent is the one the preflight named.
    const given = (await db.query<{ name: string; parent: string }>(`select n.name, p.name as parent from node n join node p on p.id = n.parent_node_id`)).rows;
    expect(given.map((g) => `${g.name}>${g.parent}`).sort()).toStrictEqual(parents.map((p) => `${p.node}>${p.parent}`).sort());
    expect((await db.query(`select kolab_id, name, kind, layer, parent_node_id from node order by kolab_id, name`)).rows).toStrictEqual([
      { kolab_id: 'acme-demo-r1', name: 'invitations', kind: 'spec', layer: 'functional', parent_node_id: null },
      { kolab_id: 'acme-demo-r1', name: 'invitations-binding', kind: 'binding', layer: 'technical', parent_node_id: 'invitations' },
      { kolab_id: 'globex-demo-r1', name: 'invitations', kind: 'spec', layer: 'functional', parent_node_id: null },
      { kolab_id: 'kolab', name: 'kolab', kind: 'spec', layer: 'functional', parent_node_id: null },
      { kolab_id: 'kolab', name: 'kolab-binding', kind: 'binding', layer: 'technical', parent_node_id: 'kolab' },
      { kolab_id: 'kolab', name: 'kolab-page', kind: 'prototype', layer: 'functional', parent_node_id: null },
      { kolab_id: 'kolab', name: 'kolab-plan', kind: 'plan', layer: 'technical', parent_node_id: 'kolab-binding' },
      // Of lab's two bindings, the plan's links deliver lab-api's alone: that is its binding.
      { kolab_id: 'lab', name: 'lab-api', kind: 'binding', layer: 'technical', parent_node_id: 'lab-spec' },
      { kolab_id: 'lab', name: 'lab-plan', kind: 'plan', layer: 'technical', parent_node_id: 'lab-api' },
      { kolab_id: 'lab', name: 'lab-spec', kind: 'spec', layer: 'functional', parent_node_id: null },
      { kolab_id: 'lab', name: 'lab-ui', kind: 'binding', layer: 'technical', parent_node_id: 'lab-spec' },
      // An archived kolab's nodes are mapped too, and it stays archived.
      { kolab_id: 'old', name: 'old-binding', kind: 'binding', layer: 'technical', parent_node_id: 'old-spec' },
      { kolab_id: 'old', name: 'old-plan', kind: 'plan', layer: 'technical', parent_node_id: 'old-binding' },
      { kolab_id: 'old', name: 'old-spec', kind: 'spec', layer: 'functional', parent_node_id: null },
    ]);
    // No data lost: every other row is as it was, and each node differs only in its kind's name (D77, D95) and its new parent.
    expect(await konjirRows(db)).toStrictEqual(before);
    const relabel = (n: Record<string, unknown>) => ({ ...n, kind: ({ wbs: 'plan', functional_spec: 'spec', technical_binding: 'binding' } as Record<string, string>)[n.kind as string] ?? n.kind });
    expect((await db.query<Record<string, unknown>>(`select * from node order by id`)).rows.map(({ parent_node_id: _, ...n }) => n)).toStrictEqual(nodesBefore.map(relabel));
    // The archived kolab still refuses every write.
    expect(await rejection(db.query(`update node set title = 'x' where id = 'old-spec'`))).toMatch(/kolab old is archived/);
  }, store);
  // The migrations after 0027 then bring it to the schema a fresh database reaches.
  expect(await withDb(async (db) => { await migrate(db); return schemaOf(db); }, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Kolab works on what was migrated: the mirror agents write the spec, its binding and its plan (D47's actors).
    await kolab.grant('kolab', 'mirror-product', 'write', { layers: ['functional'] });
    await kolab.grant('kolab', 'mirror-engineer', 'write', { layers: ['technical'] });
    const pm = await kolab.openSession('mirror-product', 'product', { kolab: 'kolab' });
    const eng = await kolab.openSession('mirror-engineer', 'engineer', { kolab: 'kolab' });
    // No person writes this kolab's spec, so an agent's version of it would wait for one (AUT2): let agents approve it here.
    await testPolicy(kolab, { approve_functional: 'agent' }, 'kolab');
    expect(await rejection(kolab.createNode(pm, 'spec', 'A second spec', 'kolab-2'))).toMatch(/kolab kolab already holds its spec, kolab/);
    // No plan is made any more (D104, 0033).
    expect(await rejection(kolab.createNode(eng, 'plan', 'A second plan', 'kolab-plan-2'))).toMatch(/the plan kind is retired \(D104\)/);
    // A spec change flags the binding element that serves it, the work package that relies on that
    // (in the binding since 0033, D104), and the prototype's screen that shows it (M4's done-when, D93).
    await kolab.commit(pm, 'kolab', { elements: els({ TEN1: 'Konjir is one hosted service, at kolab.konjir.com.', KON1: 'A kolab holds exactly one functional spec.' }) });
    const on = async (node: string) => (await marksOn(kolab, node)).map((m) => [m.element_id, m.reason]);
    // The binding's committed version, which 0033 wrote. Its version in review, built on b2, 0033
    // rejected, as one it would have dropped the packages from: it takes no mark.
    const b4 = (await kolab.latestCommitted('kolab-binding'))!.id;
    expect((await marksOn(kolab, 'kolab-binding')).map((m) => [m.version_id, m.element_id, m.reason]).sort()).toStrictEqual(
      [[b4, 'TEN-DATA', 'changed'], [b4, 'W1.3', 'upstream_dirty']]);
    expect(await on('kolab-plan')).toStrictEqual([]);
    expect(await on('kolab-page')).toStrictEqual([['home', 'changed']]);
    // A plan, retired, takes no new link (D104).
    const plan = (await kolab.latestCommitted('kolab-plan'))!.id;
    expect(await rejection(kolab.link(eng, { kind: 'dependency', source: plan, sourceElement: 'W4.1', target: (await kolab.latestCommitted('kolab'))!.id, targetElement: 'KON1' })))
      .toMatch(/kolab-plan is a plan, and the plan kind is retired \(D104\)/);
    // The binding's version in review was rejected by 0033, which wrote a newer version it would have dropped packages from.
    expect((await kolab.version('b3')).state).toBe('rejected');
    // Listings and reads name each node's parent.
    expect((await kolab.listNodes(undefined, 'kolab')).map((n) => [n.name, n.kind, n.parent])).toStrictEqual([
      ['kolab-binding', 'binding', 'kolab'], ['kolab-plan', 'plan', 'kolab-binding'], ['kolab-page', 'prototype', null], ['kolab', 'spec', null],
    ]);
    expect((await kolab.readNode(eng, 'kolab-plan')).parent).toBe('kolab-binding');
  } finally { await kolab.close(); }
});

/** deploy/preflight/0027.sql, run as it ships: its refusals (no rows when 0027 applies) and the parents it infers. */
const PREFLIGHT_0027 = readFileSync(new URL('../../../deploy/preflight/0027.sql', import.meta.url), 'utf8');
async function preflight0027(db: Db) {
  const [refusals, parents] = PREFLIGHT_0027.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s.replace(/^--.*$/gm, '').trim());
  return {
    refusals: (await db.query<{ ord: number; why: string; nodes: string }>(refusals)).rows,
    parents: (await db.query<{ kolab_id: string; node: string; kind: string; parent: string; how: string }>(parents)).rows,
  };
}

test('the preflight runs 0027\'s own check and its own inference of parents, text for text', () => {
  const migration = MIGRATIONS.find((x) => x.name === 'konstruct_kinds')!.sql;
  const block = (sql: string, name: string) => [...sql.matchAll(new RegExp(`-- ${name}:begin\\n([\\s\\S]*?)-- ${name}:end`, 'g'))].map((m) => m[1]);
  for (const name of ['check', 'parents']) {
    const ours = block(migration, name);
    expect(ours).toHaveLength(1);
    expect(block(PREFLIGHT_0027, name)).toStrictEqual(ours);
  }
  // The inference the check reasons about is the one the migration applies.
  expect(block(migration, 'check')[0].startsWith(block(migration, 'parents')[0])).toBe(true);
});

/** Migrates a fresh database to 0026, runs `seed`, then expects 0027 to stop with `refusal` and change nothing. */
async function refuses0027(seed: string, refusal: RegExp) {
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(seed);
    const before = await konjirRows(db);
    const nodes = (await db.query(`select * from node order by id`)).rows;
    // The preflight predicts it: it finds a refusal, and so does 0027.
    expect((await preflight0027(db)).refusals.length).toBeGreaterThan(0);
    expect(await rejection(migrate(db))).toMatch(new RegExp(`0027_konstruct_kinds\\.sql failed: migration 0027: .*${refusal.source}`, 'i'));
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual(versions.slice(0, at));
    expect(await konjirRows(db)).toStrictEqual(before);
    expect((await db.query(`select * from node order by id`)).rows).toStrictEqual(nodes);
  });
}

const BASE_0026 = `
  insert into account(id, kind, name, created_by) values ('lee', 'user', 'Lee', 'admin');
  insert into actor(id, name, created_by) values ('lee', 'Lee', 'admin');
  insert into kolab(id, owner_id, title, created_by) values ('shop', 'lee', 'Shop', 'admin'), ('mall', 'lee', 'Mall', 'admin');`;

test('0027 refuses, naming them, nodes that are a work_package or an implementation: neither is a kind any more (D77, KON5, KON7)', async () => {
  await refuses0027(`${BASE_0026} ${N} ('wp1', 'wp1', 'work_package', 'technical', 'WP', 'shop', 'lee'), ('impl', 'impl', 'implementation', 'technical', 'I', 'mall', 'lee');`,
    /a node's kind is now one of spec, prototype, binding or plan \(D77, D95\).*These nodes have no kind to map to: mall\/impl \(implementation\), shop\/wp1 \(work_package\)\. Decide what each becomes\./);
});

test('0027 refuses a kolab with more than one spec, naming them: it won\'t choose which is the spec (KON1)', async () => {
  await refuses0027(`${BASE_0026} ${N} ('a', 'a', 'functional_spec', 'functional', 'A', 'shop', 'lee'), ('b', 'b', 'functional_spec', 'functional', 'B', 'shop', 'lee'),
      ('c', 'c', 'functional_spec', 'functional', 'C', 'mall', 'lee');`,
    /a kolab holds exactly one spec \(KON1, D77\), and these hold more: kolab shop: a, b\. Kolab won't choose which is the spec/);
});

test('0027 refuses a binding whose kolab holds no spec (D78)', async () => {
  await refuses0027(`${BASE_0026} ${N} ('b', 'b', 'technical_binding', 'technical', 'B', 'shop', 'lee'), ('s', 's', 'functional_spec', 'functional', 'S', 'mall', 'lee');`,
    /each binding names the spec it binds \(D78\), but these bindings' kolabs hold no spec: shop\/b\./);
});

test('0027 refuses a plan whose binding can\'t be told: no links and several bindings, none at all, or links into more than one (D78)', async () => {
  const two = `${BASE_0026} ${N} ('s', 's', 'functional_spec', 'functional', 'S', 'shop', 'lee'), ('b1', 'b1', 'technical_binding', 'technical', 'B1', 'shop', 'lee'),
      ('b2', 'b2', 'technical_binding', 'technical', 'B2', 'shop', 'lee'), ('w', 'w', 'wbs', 'technical', 'W', 'shop', 'lee');`;
  await refuses0027(two, /each plan names the binding it plans \(D78\), and these plans' bindings can't be told: shop\/w\./);
  await refuses0027(`${BASE_0026} ${N} ('s', 's', 'functional_spec', 'functional', 'S', 'shop', 'lee'), ('w', 'w', 'wbs', 'technical', 'W', 'shop', 'lee');`,
    /these plans' bindings can't be told: shop\/w\./);
  await refuses0027(`${two}
    ${V} ('b1v', 'b1', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'), ('b2v', 'b2', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
      ('wv', 'w', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee');
    ${E} ${elRow('b1v', 'x', 0, 'X.')}, ${elRow('b2v', 'y', 0, 'Y.')}, ${elRow('wv', 'w1', 0, 'Build X.')}, ${elRow('wv', 'w2', 1, 'Build Y.')};
    ${L} ${edgeRow('e1', 'dependency', 'wv', 'w1', 'b1v', 'x', 'X.', 'lee')}, ${edgeRow('e2', 'dependency', 'wv', 'w2', 'b2v', 'y', 'Y.', 'lee')};`,
  /these plans' bindings can't be told: shop\/w\./);
});

test('0027 refuses two plans of one binding (KON5)', async () => {
  await refuses0027(`${BASE_0026} ${N} ('s', 's', 'functional_spec', 'functional', 'S', 'shop', 'lee'), ('b', 'b', 'technical_binding', 'technical', 'B', 'shop', 'lee'),
      ('w1', 'w1', 'wbs', 'technical', 'W1', 'shop', 'lee'), ('w2', 'w2', 'wbs', 'technical', 'W2', 'shop', 'lee');`,
    /a binding has at most one plan \(KON5, D96\), and these bindings would have more: shop\/b: w1, w2\./);
});

test('0027 refuses a live link outside its parent, a plan\'s into the spec or a binding\'s into another kolab\'s spec; a superseded version\'s is history (D78, KON6)', async () => {
  const seed = `${BASE_0026}
    ${N} ('s', 's', 'functional_spec', 'functional', 'S', 'shop', 'lee'), ('b', 'b', 'technical_binding', 'technical', 'B', 'shop', 'lee'),
      ('w', 'w', 'wbs', 'technical', 'W', 'shop', 'lee'), ('m', 'm', 'functional_spec', 'functional', 'M', 'mall', 'lee');
    ${V} ('sv', 's', 1, null, 'functional', 'committed', 'lee', 'product', 'lee'), ('bv', 'b', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
      ('wv1', 'w', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'), ('wv2', 'w', 2, 'wv1', 'technical', 'committed', 'lee', 'engineer', 'lee'),
      ('mv', 'm', 1, null, 'functional', 'committed', 'lee', 'product', 'lee');
    ${E} ${elRow('sv', 'R1', 0, 'S runs.')}, ${elRow('bv', 'b1', 0, 'A table.')}, ${elRow('wv1', 'W1', 0, 'Build it.')}, ${elRow('wv2', 'W1', 0, 'Build it.')},
      ${elRow('mv', 'M1', 0, 'M runs.')};
    ${L} ${edgeRow('e-b', 'dependency', 'bv', 'b1', 'sv', 'R1', 'S runs.', 'lee')},
      ${edgeRow('e-old', 'dependency', 'wv1', 'W1', 'sv', 'R1', 'S runs.', 'lee')},
      ${edgeRow('e-w', 'dependency', 'wv2', 'W1', 'bv', 'b1', 'A table.', 'lee')}`;
  // As it stands, it migrates: the plan's live version delivers the binding, and its superseded one's link into the spec is history.
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`${seed};`);
    expect((await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).applied).toStrictEqual([versions[at]]);
  });
  // The plan's live version into the spec, or the binding's into another kolab's spec, stops it.
  await refuses0027(`${seed}, ${edgeRow('e-bad', 'dependency', 'wv2', 'W1', 'sv', 'R1', 'S runs.', 'lee')};`,
    /a plan's links deliver its own binding's elements, never the spec \(KON6, D78\).*These links don't: shop\/w@2#W1 -> shop\/s@1#R1\. Decide what each should link to/);
  await refuses0027(`${seed}, ${edgeRow('e-bad', 'dependency', 'bv', 'b1', 'mv', 'M1', 'M runs.', 'lee')};`,
    /These links don't: shop\/b@1#b1 -> mall\/m@1#M1\./);
});

test('0027 refuses a node whose layer isn\'t its kind\'s, naming it, rather than move it (KON8)', async () => {
  await refuses0027(`${BASE_0026} ${N} ('s', 's', 'functional_spec', 'technical', 'S', 'shop', 'lee');`,
    /a node's layer follows from its kind \(KON8, D77\), and these nodes' don't: shop\/s \(functional_spec in the technical layer\)/);
});

/** A spec with R1 and R2, its binding, and a wbs with a committed version that delivers the binding: what the review's probes started from. */
const PLAN_0026 = `${BASE_0026}
  ${N} ('s', 's', 'functional_spec', 'functional', 'S', 'shop', 'lee'), ('b', 'b', 'technical_binding', 'technical', 'B', 'shop', 'lee'),
    ('w', 'w', 'wbs', 'technical', 'W', 'shop', 'lee');
  ${V} ('sv', 's', 1, null, 'functional', 'committed', 'lee', 'product', 'lee'), ('bv', 'b', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
    ('wv1', 'w', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee');
  ${E} ${elRow('sv', 'R1', 0, 'S runs.')}, ${elRow('sv', 'R2', 1, 'S ships.')}, ${elRow('bv', 'b1', 0, 'A table.')}, ${elRow('wv1', 'W1', 0, 'Build it.')};
  ${L} ${edgeRow('e-b', 'dependency', 'bv', 'b1', 'sv', 'R1', 'S runs.', 'lee')}, ${edgeRow('e-w1', 'dependency', 'wv1', 'W1', 'bv', 'b1', 'A table.', 'lee')}`;

test('an abandoned plan draft that linked the spec is history: 0027 applies, and a spec commit that leaves its element as it was re-pins it, and the cascade finishes (review H1)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // w@2, drafted on w@1 and abandoned (rejected), linked spec element R2.
    await db.exec(`${PLAN_0026};
      ${V} ('wv2', 'w', 2, 'wv1', 'technical', 'rejected', 'lee', 'engineer', 'lee');
      ${E} ${elRow('wv2', 'W1', 0, 'Build it.')};
      ${L} ${edgeRow('e-w2', 'dependency', 'wv2', 'W1', 'sv', 'R2', 'S ships.', 'lee')};`);
    expect((await preflight0027(db)).refusals).toStrictEqual([]);
    expect((await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).applied).toStrictEqual([versions[at]]);
  }, store);
  const kolab = await TestKolab.open(store);
  try {
    const pm = await kolab.openSession('lee', 'product', { kolab: 'shop' });   // lee owns shop
    await kolab.drainOutbox();   // the cascade 0033 owes for the version it wrote
    // R1 changes and R2 doesn't. The abandoned draft's link to R2 is history: since 0033 a plan's
    // links are no cascade's (D104), and it stays where it was. The cascade finishes.
    await kolab.commit(pm, 's', { elements: els({ R1: 'S runs fast.', R2: 'S ships.' }) });
    expect((await kolab.db.query(`select target_version_id from edge where id = 'e-w2'`)).rows).toStrictEqual([{ target_version_id: 'sv' }]);
    expect(await kolab.outboxJobs()).toStrictEqual([]);
    // The binding element is marked, and the plan's work package through it, in the binding it moved to (0033).
    expect((await marksOn(kolab, 'b')).map((m) => [m.element_id, m.reason]).sort()).toStrictEqual([['W1', 'upstream_dirty'], ['b1', 'changed']]);
    expect(await marksOn(kolab, 'w')).toStrictEqual([]);
    // A link can't be moved onto another source to get outside its parent, for any role.
    expect(await rejection(kolab.db.query(`update edge set source_version_id = 'wv1' where id = 'e-w2'`))).toMatch(/a plan's links deliver its own binding's elements/);
  } finally { await kolab.close(); }
});

test('a cascade still owed would carry an unchecked link: 0027 refuses until the outbox drains, then applies (review H2)', async () => {
  // w@1 linked the spec; w@2 delivers the binding, and its after_commit job, which copies w@1's links onto it, hasn't run.
  const owed = (state: string) => `${PLAN_0026};
    ${V} ('wv2', 'w', 2, 'wv1', 'technical', 'committed', 'lee', 'engineer', 'lee');
    ${E} ${elRow('wv2', 'W1', 0, 'Build it.')}, ${elRow('wv2', 'W2', 1, 'Ship it.')};
    ${L} ${edgeRow('e-old', 'dependency', 'wv1', 'W1', 'sv', 'R2', 'S ships.', 'lee')}, ${edgeRow('e-w2', 'dependency', 'wv2', 'W2', 'bv', 'b1', 'A table.', 'lee')};
    insert into outbox(id, kind, version_id, state) values ('01JOB', 'after_commit', 'wv2', '${state}');`;
  for (const state of ['pending', 'dead']) {
    await refuses0027(owed(state),
      /A cascade Kolab still owes \(an after_commit job in the outbox, waiting or dead\) would carry these links forward, and they break the same rules: shop\/w@1#W1 -> shop\/s@1#R2\. Let the outbox drain first/);
  }
  // Drained, w@2's links are its own (it never had w@1's), and its superseded version is history.
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(owed('pending'));
    await db.exec(`delete from outbox`);
    expect((await preflight0027(db)).refusals).toStrictEqual([]);
    expect((await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).applied).toStrictEqual([versions[at]]);
  });
});

test('the preflight names every refusal at once, in 0027\'s order, and 0027 reports each of them', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`${BASE_0026} ${N} ('a', 'a', 'functional_spec', 'functional', 'A', 'shop', 'lee'), ('a2', 'a2', 'functional_spec', 'functional', 'A2', 'shop', 'lee'),
      ('x', 'x', 'work_package', 'technical', 'X', 'shop', 'lee'), ('b', 'b', 'technical_binding', 'technical', 'B', 'mall', 'lee'),
      ('w1', 'w1', 'wbs', 'technical', 'W1', 'mall', 'lee'), ('w2', 'w2', 'wbs', 'technical', 'W2', 'mall', 'lee');`);
    expect((await preflight0027(db)).refusals).toStrictEqual([
      { ord: 1, why: 'not a kind', nodes: 'shop/x (work_package)' },
      { ord: 3, why: 'more than one spec', nodes: 'kolab shop: a, a2' },
      { ord: 4, why: 'binding with no spec', nodes: 'mall/b' },
      { ord: 6, why: 'two plans of one binding', nodes: 'mall/b: w1, w2' },
    ]);
    const said = await rejection(migrate(db));
    for (const s of ['These nodes have no kind to map to: shop/x', 'these hold more: kolab shop: a, a2', 'hold no spec: mall/b', 'would have more: mall/b: w1, w2']) expect(said).toContain(s);
  });
});

test('0027 refuses a live version that is a variant of another kind: a plan or a binding on a spec\'s version (D95, KON6); a prototype on the spec\'s is fine', async () => {
  const seed = `${BASE_0026}
    ${N} ('s', 's', 'functional_spec', 'functional', 'S', 'shop', 'lee'), ('b', 'b', 'technical_binding', 'technical', 'B', 'shop', 'lee'),
      ('u', 'u', 'prototype', 'functional', 'U', 'shop', 'lee'), ('w', 'w', 'wbs', 'technical', 'W', 'shop', 'lee');
    ${V} ('sv', 's', 1, null, 'functional', 'committed', 'lee', 'product', 'lee'), ('bv', 'b', 1, null, 'technical', 'committed', 'lee', 'engineer', 'lee');
    insert into version(id, node_id, seq, parent_version_id, layer, state, actor_id, active_role, submitted_by) values
      ('uv', 'u', 1, 'sv', 'functional', 'committed', 'lee', 'product', 'lee')`;
  const at = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(`${seed};`);
    expect((await preflight0027(db)).refusals).toStrictEqual([]);
    expect((await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).applied).toStrictEqual([versions[at]]);
  });
  await refuses0027(`${seed}, ('wv', 'w', 1, 'sv', 'technical', 'committed', 'lee', 'engineer', 'lee');`,
    /A variant is of its parent's kind, and only a prototype may be derived from the spec \(KON3, KON6, D95\), and these live versions aren't: shop\/w@1 \(wbs\) on shop\/s@1 \(functional_spec\)\./);
});

// ---- 0029: work-package fields (W5.1a; PLN1, PLN2, D98) ------------------------------------------

test('a database at 0028 reaches 0029: nothing is rewritten, every element and link keeps its fingerprint, a plan then takes work fields, and the release before 0029 refuses it (D98)', async () => {
  const store = await persistentStore();
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  const at = MIGRATIONS.findIndex((x) => x.name === 'work_fields');
  expect(MIGRATIONS[at].version).toBe(29);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    const before = await konjirRows(db);
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [29] });
    // Every element and delta gains an empty work column, and nothing else changes: fingerprints, links, versions.
    const after = await konjirRows(db);
    for (const t of ['element', 'delta'] as const) {
      expect(after[t].every((r) => (r as { work: unknown }).work === null)).toBe(true);
      after[t] = after[t].map((r) => { const { work: _w, ...rest } = r as Record<string, unknown>; return rest; });
    }
    expect(after).toStrictEqual(before);
    // The release before 0029 refuses the database now: going back means restoring a snapshot (README, "Deploying to AWS").
    expect(await rejection(migrate(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0029_work_fields\.sql, which this release of Kolab doesn't know/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0029_work_fields\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => { await migrate(db); return schemaOf(db); }, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Lee's lab plan, made before work fields, is lab-api's since 0033 (D104), and takes them there:
    // its link to the API's decision passes PLN2.
    const lee = await kolab.openSession('lee', 'engineer', { kolab: 'lab' });
    const r = await kolab.submit(lee, await kolab.draft(lee, 'lab-api', { elements: [
      { id: 'a1', text: 'An API.' },
      { id: 'p1', text: 'Build the API.', work: { done_when: 'The API answers.', size: 'M' } },
      { id: 'M1', text: 'Lab ships.', work: { milestone: true, depends_on: ['p1'], target_date: '2026-12-01' } },
    ] }));
    expect(r).toMatchObject({ ok: true });
    const la3 = (await kolab.latestCommitted('lab-api'))!.id;
    expect((await kolab.elements(la3)).map((e) => [e.element_id, e.work])).toStrictEqual([
      ['a1', undefined], ['p1', { done_when: 'The API answers.', size: 'M' }], ['M1', { depends_on: ['p1'], milestone: true, target_date: '2026-12-01' }],
    ]);
    // The version before keeps the fingerprint its element always had.
    expect((await kolab.elements('lp1'))[0].fingerprint).toBe(fingerprint('Build the API.'));
  } finally { await kolab.close(); }
});

/** deploy/preflight/0029.sql, as it ships: advisory, one query, rows (ord, why, nodes). */
const PREFLIGHT_0029 = readFileSync(new URL('../../../deploy/preflight/0029.sql', import.meta.url), 'utf8');

test('preflight 0029 is advisory, runs on a database at 0028, and names exactly the links PLN2 then refuses a plan\'s next version for (review: production impact)', async () => {
  expect(PREFLIGHT_0029.split('\n')[0]).toBe('-- advisory');
  // On a database at 0028, before work fields exist: it runs, and finds nothing in an empty one.
  const at = MIGRATIONS.findIndex((x) => x.name === 'work_fields');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    expect((await db.query(PREFLIGHT_0029)).rows).toStrictEqual([]);
  });
  // A plan with links written before PLN2, on a database at 0029: a derivation, one from the whole
  // plan, one to the whole binding. (Plans are retired since 0033, D104, so it is written as 0029 left them.)
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) });
    expect((await db.query(PREFLIGHT_0029)).rows).toStrictEqual([]);
    await db.exec(`insert into edge(id, kind, source_version_id, source_element_id, target_version_id, target_element_id, target_fingerprint, held_by) values
                     ('d1', 'derivation', 'lp1', 'p1', 'la1', 'a1', 'x', 'lee'), ('d2', 'dependency', 'lp1', null, 'la1', 'a1', 'x', 'lee'),
                     ('d3', 'dependency', 'lp1', 'p1', 'la1', null, 'x', 'lee')`);
    expect((await db.query(PREFLIGHT_0029)).rows).toStrictEqual([
      { ord: 2, why: 'Delivers of another kind than dependency', nodes: 'lab/lab-plan@1#p1 -> lab/lab-api@1#a1 [d1] derivation' },
      { ord: 3, why: 'Delivers from the whole plan version', nodes: 'lab/lab-plan@1 -> lab/lab-api@1#a1 [d2]' },
      { ord: 4, why: 'Delivers to the whole binding', nodes: 'lab/lab-plan@1#p1 -> lab/lab-api@1 [d3]' },
    ]);
  });
});

// ---- 0030: work state, events and the lease (W5.1b; PLN4, PLN5, PLN12–PLN15, D98) ----------------

test('a database at 0029 reaches 0030: each plan\'s latest committed version gets a To do package per element, added by its author, nothing else changes, and the release before 0030 refuses it (D98)', async () => {
  const store = await persistentStore();
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  const at = MIGRATIONS.findIndex((x) => x.name === 'work_state');
  expect(MIGRATIONS[at].version).toBe(30);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    const before = await konjirRows(db);
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [30] });
    // Nothing is rewritten: each kolab only gains its lease length, 30 minutes.
    const after = await konjirRows(db);
    expect(after.kolab.every((k) => (k as { work_lease_s: number }).work_lease_s === 1800)).toBe(true);
    after.kolab = after.kolab.map((k) => { const { work_lease_s: _l, ...rest } = k as Record<string, unknown>; return rest; });
    expect(after).toStrictEqual(before);
    // Each plan's latest committed version: kolab-plan@2 (W1.3, W4.1) and lab-plan@1 (p1); old-plan has none.
    expect((await db.query(`select kolab_id, plan_node_id, element_id, state, assignee_id, lease_until, milestone, removed_in_version_id
                              from work_package order by plan_node_id, element_id`)).rows).toStrictEqual([
      { kolab_id: 'kolab', plan_node_id: 'kolab-plan', element_id: 'W1.3', state: 'todo', assignee_id: null, lease_until: null, milestone: false, removed_in_version_id: null },
      { kolab_id: 'kolab', plan_node_id: 'kolab-plan', element_id: 'W4.1', state: 'todo', assignee_id: null, lease_until: null, milestone: false, removed_in_version_id: null },
      { kolab_id: 'lab', plan_node_id: 'lab-plan', element_id: 'p1', state: 'todo', assignee_id: null, lease_until: null, milestone: false, removed_in_version_id: null },
    ]);
    // Each with an added event by the version's author, naming what it delivers at the binding's latest committed version.
    // Each dated, and named, by the committed version that brought it in: W1.3 by w1, W4.1 by w2.
    const evs = (await db.query<{ id: string; element_id: string; kind: string; actor_id: string; plan_version_id: string; concerned: unknown; note: string; dated: boolean }>(
      `select e.id, e.element_id, e.kind, e.actor_id, e.plan_version_id, e.concerned, e.note, e.at = v.created_at as dated
         from work_event e join version v on v.id = e.plan_version_id order by e.id`)).rows;
    expect(evs.every((e) => e.dated)).toBe(true);
    expect(evs.map(({ element_id, kind, actor_id, plan_version_id, concerned }) => ({ element_id, kind, actor_id, plan_version_id, concerned }))).toStrictEqual([
      { element_id: 'W1.3', kind: 'added', actor_id: 'mirror-engineer', plan_version_id: 'w1', concerned: [{ address: 'kj:kolab-binding@2#TEN-DATA', version_id: 'b2', fingerprint: fingerprint('Every row carries its kolab.') }] },
      { element_id: 'W4.1', kind: 'added', actor_id: 'mirror-engineer', plan_version_id: 'w2', concerned: [{ address: 'kj:kolab-binding@2#KON-MODEL', version_id: 'b2', fingerprint: fingerprint('Node kinds are free labels.') }] },
      { element_id: 'p1', kind: 'added', actor_id: 'lee', plan_version_id: 'lp1', concerned: [{ address: 'kj:lab-api@1#a1', version_id: 'la1', fingerprint: fingerprint('An API.') }] },
    ]);
    expect(evs.every((e) => /^0030\d{22}$/.test(e.id) && /migration 0030/.test(e.note))).toBe(true);
    // The release before 0030 refuses the database now: going back means restoring a snapshot (README, "Deploying to AWS").
    expect(await rejection(migrate(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0030_work_state\.sql, which this release of Kolab doesn't know/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0030_work_state\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => { await migrate(db); return schemaOf(db); }, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Lee pulls the lab plan's one package, lab-api's since 0033 (D104); its events follow the one the
    // migration recorded, and its old address still names it.
    const lee = await kolab.openSession('lee', 'engineer', { kolab: 'lab' });
    expect(await kolab.pullWork(lee)).toMatchObject({ pulled: true, item: { work: 'kj:lab-api#p1', assignee: 'lee' } });
    expect((await kolab.readWork(lee, 'kj:lab-plan#p1')).events.map((e) => [e.kind, e.actor])).toStrictEqual([['added', 'lee'], ['pulled', 'lee']]);
  } finally { await kolab.close(); }
});

// ---- 0031: submitting, reviewing and delivering work (W5.1c; PLN16, PLN18, VER17, D98) --------------

test('a database at 0030 reaches 0031: review requests and work state are kept as they are, a package In progress is touched when it was last changed, and the release before 0031 refuses it (D98)', async () => {
  const store = await persistentStore();
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  const at = MIGRATIONS.findIndex((x) => x.name === 'work_review');
  expect(MIGRATIONS[at].version).toBe(31);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // Lee holds the lab plan's package In progress, and has a version's review request.
    await db.exec(`update work_package set state = 'in_progress', assignee_id = 'lee', lease_until = now() + interval '30 minutes',
                     updated_at = '2026-10-28 10:00:00+00' where plan_node_id = 'lab-plan' and element_id = 'p1';
                   insert into review_request(id, version_id, reviewer_id) values ('rq1', 'lp1', 'lee');`);
    const before = await konjirRows(db);
    const requests = (await db.query(`select * from review_request order by id`)).rows;
    const packages = (await db.query(`select * from work_package order by plan_node_id, element_id`)).rows;
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [31] });
    expect(await konjirRows(db)).toStrictEqual(before);
    // Review requests keep every column, and name no work package.
    expect((await db.query(`select * from review_request order by id`)).rows)
      .toStrictEqual(requests.map((r) => ({ ...(r as object), plan_node_id: null, element_id: null })));
    // Work packages gain `returned` (false) and `touched_at`: for one In progress, when it last changed.
    expect((await db.query(`select * from work_package order by plan_node_id, element_id`)).rows).toStrictEqual(packages.map((p) => {
      const w = p as { state: string; updated_at: Date };
      return { ...w, returned: false, touched_at: w.state === 'in_progress' ? w.updated_at : null };
    }));
    expect((await db.query(`select count(*)::int as n from evidence`)).rows).toStrictEqual([{ n: 0 }]);
    // The release before 0031 refuses the database now: going back means restoring a snapshot (README, "Deploying to AWS").
    expect(await rejection(migrate(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0031_work_review\.sql, which this release of Kolab doesn't know/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0031_work_review\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => { await migrate(db); return schemaOf(db); }, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Lee, alone on the lab's technical layer, submits the package it holds: Done, unreviewed. Its
    // commit is in the lab API's repository, which Lee, its owner, registers first (0032, W5.2a).
    const lee = await kolab.openSession('lee', 'engineer', { kolab: 'lab' });
    await kolab.registerRepository(lee, { url: 'https://github.com/acme/lab', root_sha: 'f'.repeat(40), binding: 'lab-api' });
    expect(await kolab.submitWork(lee, 'kj:lab-plan#p1', { evidence: [{ kind: 'commit', sha: 'c'.repeat(40) }] })).toMatchObject({ state: 'done', unreviewed: true });
  } finally { await kolab.close(); }
});

// ---- 0032: repositories, and evidence tied to them (W5.2a; KON7, D98 rulings 1 and 2) -----------------

test('a database at 0031 reaches 0032: evidence recorded before keeps every column, names no repository and is marked as before repositories, which never confirms one; the release before 0032 refuses it (D98)', async () => {
  const store = await persistentStore();
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  const at = MIGRATIONS.findIndex((x) => x.name === 'repositories');
  expect(MIGRATIONS[at].version).toBe(32);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // Lee submitted the lab plan's package before repositories existed: a commit and a test run.
    await db.exec(`update work_package set state = 'in_review', assignee_id = 'lee', updated_at = '2026-10-28 10:00:00+00' where plan_node_id = 'lab-plan' and element_id = 'p1';
                   insert into work_event(id, plan_node_id, element_id, kind, from_state, to_state, actor_id, assignee_from, assignee_to, plan_version_id, concerned)
                     values ('ev1', 'lab-plan', 'p1', 'submitted', 'in_progress', 'in_review', 'lee', 'lee', 'lee', 'lp1', '[]');
                   insert into evidence(id, plan_node_id, element_id, event_id, kind, ref, url, title, files, recorded_by) values
                     ('e1', 'lab-plan', 'p1', 'ev1', 'commit', '${'c'.repeat(40)}', 'https://github.com/acme/lab/commit/${'c'.repeat(40)}', 'Old commit', '{src/a.ts}', 'lee'),
                     ('e2', 'lab-plan', 'p1', 'ev1', 'test_run', null, null, 'npm test: 1 passed', null, 'lee');`);
    const before = await konjirRows(db);
    const evidence = (await db.query(`select * from evidence order by id`)).rows;
    const audit = (await db.query(`select * from audit_event order by id`)).rows;
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [32] });
    expect(await konjirRows(db)).toStrictEqual(before);
    // Evidence keeps every column, names no repository, and is marked as recorded before repositories.
    expect((await db.query(`select * from evidence order by id`)).rows)
      .toStrictEqual(evidence.map((e) => ({ ...(e as object), repository_id: null, before_repositories: true })));
    expect((await db.query(`select * from audit_event order by id`)).rows).toStrictEqual(audit);
    expect((await db.query(`select count(*)::int as n from repository`)).rows).toStrictEqual([{ n: 0 }]);
    // Nothing recorded from now on is marked so, whatever an insert says, and a commit then names its repository.
    expect(await rejection(db.query(`insert into evidence(id, plan_node_id, element_id, event_id, kind, ref, recorded_by, before_repositories)
                                     values ('e3', 'lab-plan', 'p1', 'ev1', 'commit', '${'d'.repeat(40)}', 'lee', true)`)))
      .toMatch(/evidence_repository/);
    // The release before 0032 refuses the database now: going back means restoring a snapshot (README, "Deploying to AWS").
    expect(await rejection(migrate(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0032_repositories\.sql, which this release of Kolab doesn't know/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0032_repositories\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => { await migrate(db); return schemaOf(db); }, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // Lee, the lab's owner, registers the lab API's repository; Kim, an engineer there, approves the
    // package submitted before it. Its evidence names no repository and is from before repositories,
    // so the approval confirms nothing (Q1 of #82).
    const lee = await kolab.openSession('lee', 'engineer', { kolab: 'lab' });
    const repo = await kolab.registerRepository(lee, { url: 'https://github.com/acme/lab', root_sha: 'f'.repeat(40), binding: 'lab-api' });
    await kolab.addActor('kim');
    await kolab.grant('lab', 'kim', 'write', { layers: ['technical'] });
    const kim = await kolab.openSession('kim', 'engineer', { kolab: 'lab' });
    expect(await kolab.reviewWork(kim, 'kj:lab-plan#p1', { verdict: 'approve' })).toMatchObject({ state: 'done', confirmed_repositories: [] });
    expect((await kolab.listRepositories(kim)).items).toStrictEqual([expect.objectContaining({ id: repo.id, confirmed: false, confirmed_by: null })]);
    // read_work labels it: a commit with no repository, unconfirmed, from before repositories; a test run has neither.
    const w = await kolab.readWork(kim, 'kj:lab-plan#p1');
    expect(w.evidence.map((e) => [e.kind, e.repository, e.confirmed, e.before_repositories])).toStrictEqual([
      ['commit', null, false, true], ['test_run', undefined, undefined, undefined],
    ]);
  } finally { await kolab.close(); }
});

// ---- 0033: work planned in the binding (W5.1d; KON5, PLN1, PLN2, PLN4, D104) -----------------------------

/**
 * The lab plan as 0032 leaves it, grown: a second committed version whose W1 (In progress, with
 * evidence and an at-risk mark on its link) relies on lab-api's a1; an `a1` of its own, which the
 * binding has too, so it moves as lab-plan.a1 (In review, with a work review request), with a child
 * of no work field; and a milestone over both. A link between two packages, with an open mark and its
 * question. A draft of the plan and a version of it in review, with its review request, which 0033
 * rejects. The lab's repository, confirmed by W1's approval. And lab-var, a variant of lab-api with a
 * plan of its own and a draft, and lab-var2, a variant with only a draft: 0033 rejects both drafts.
 */
const LAB_PLAN_0032 = (() => {
  const W = (version: string, id: string, ord: number, text: string, work: WorkFields | null, parent: string | null = null) =>
    `('${version}', '${id}', ${parent === null ? 'null' : `'${parent}'`}, ${ord}, '${text}', '${elementFingerprint(text, work)}', ${work === null ? 'null' : `'${JSON.stringify(work)}'`})`;
  return `
  insert into version(id, node_id, seq, base_version_id, layer, state, actor_id, active_role, submitted_by) values
    ('lp2', 'lab-plan', 2, 'lp1', 'technical', 'committed', 'lee', 'engineer', 'lee'),
    ('lp3', 'lab-plan', 3, 'lp2', 'technical', 'drafted', 'lee', 'engineer', null);
  insert into element(version_id, element_id, parent_element_id, ord, text, fingerprint, work) values
    ${W('lp2', 'W1', 0, 'Build the API.', { done_when: 'It  answers\nfast.' })},
    ${W('lp2', 'a1', 1, 'Write the docs.', { depends_on: ['W1'], size: 'S' })},
    ${W('lp2', 'a1.1', 2, 'Document the errors.', null, 'a1')},
    ${W('lp2', 'M1', 3, 'The API ships.', { depends_on: ['a1', 'W1'], milestone: true, target_date: '2026-12-01' })},
    ${W('lp3', 'W1', 0, 'Build the API.', null)};
  insert into edge(id, kind, source_version_id, source_element_id, target_version_id, target_element_id, target_fingerprint, held_by) values
    ('e-lp2', 'dependency', 'lp2', 'W1', 'la1', 'a1', '${fingerprint('An API.')}', 'lee'),
    ('e-lp2w', 'dependency', 'lp2', null, 'la1', null, 'whole', 'lee'),
    ('e-lp2a', 'dependency', 'lp2', 'a1', 'lp1', 'p1', '${fingerprint('Build the API.')}', 'lee');
  insert into invalidation(id, version_id, element_id, edge_id, triggered_by, reason) values ('m-w1', 'lp2', 'W1', 'e-lp2', 'la1', 'changed');
  insert into work_package(plan_node_id, element_id, state, assignee_id, lease_until, touched_at) values
    ('lab-plan', 'W1', 'in_progress', 'lee', now() + interval '30 minutes', now());
  insert into work_package(plan_node_id, element_id) values ('lab-plan', 'a1'), ('lab-plan', 'a1.1');
  insert into work_package(plan_node_id, element_id, milestone) values ('lab-plan', 'M1', true);
  update work_package set removed_in_version_id = 'lp2' where plan_node_id = 'lab-plan' and element_id = 'p1';
  insert into work_event(id, plan_node_id, element_id, kind, from_state, to_state, actor_id, assignee_to, plan_version_id, concerned) values
    ('ev-w1', 'lab-plan', 'W1', 'pulled', 'todo', 'in_progress', 'lee', 'lee', 'lp2', '[]');
  insert into repository(id, kolab_id, url, root_sha, binding_node_id, registered_by) values ('r1', 'lab', 'https://github.com/acme/lab', '${'f'.repeat(40)}', 'lab-api', 'lee');
  insert into evidence(id, plan_node_id, element_id, event_id, kind, ref, recorded_by, repository_id) values
    ('ev1', 'lab-plan', 'W1', 'ev-w1', 'commit', '${'c'.repeat(40)}', 'lee', 'r1');
  insert into version(id, node_id, seq, base_version_id, layer, state, actor_id, active_role, submitted_by) values
    ('lp4', 'lab-plan', 4, 'lp2', 'technical', 'in_review', 'lee', 'engineer', 'lee');
  insert into review_request(id, version_id, reviewer_id) values ('rq-lp4', 'lp4', 'mirror-engineer');
  insert into invalidation(id, version_id, element_id, edge_id, triggered_by, reason) values ('m-a1', 'lp2', 'a1', 'e-lp2a', 'lp1', 'changed');
  insert into query(id, version_id, element_id, invalidation_id, question) values ('q-a1', 'lp2', 'a1', 'm-a1', 'Does a1 still hold?');
  update work_package set state = 'in_review', assignee_id = 'lee' where plan_node_id = 'lab-plan' and element_id = 'a1';
  insert into review_request(id, plan_node_id, element_id, reviewer_id) values ('rq-a1', 'lab-plan', 'a1', 'mirror-engineer');
  update repository set confirmed_by = 'mirror-engineer', confirmed_at = now(), confirmed_plan_node_id = 'lab-plan', confirmed_element_id = 'W1' where id = 'r1';
  insert into node(id, name, kind, layer, title, kolab_id, parent_node_id, created_by) values
    ('lab-var', 'lab-var', 'binding', 'technical', 'Lab API, varied', 'lab', 'lab-spec', 'lee'),
    ('lab-var2', 'lab-var2', 'binding', 'technical', 'Lab API, varied again', 'lab', 'lab-spec', 'lee'),
    ('lab-var-plan', 'lab-var-plan', 'plan', 'technical', 'Lab API, varied: plan', 'lab', 'lab-var', 'lee');
  insert into version(id, node_id, seq, parent_version_id, base_version_id, layer, state, actor_id, active_role, submitted_by) values
    ('lv1', 'lab-var', 1, 'la1', null, 'technical', 'committed', 'lee', 'engineer', 'lee'),
    ('lv2', 'lab-var', 2, 'la1', 'lv1', 'technical', 'drafted', 'lee', 'engineer', null),
    ('lw1', 'lab-var2', 1, 'la1', null, 'technical', 'drafted', 'lee', 'engineer', null),
    ('lvp1', 'lab-var-plan', 1, null, null, 'technical', 'committed', 'lee', 'engineer', 'lee');
  insert into element(version_id, element_id, parent_element_id, ord, text, fingerprint, work) values
    ${W('lv1', 'a1', 0, 'An API.', null)}, ${W('lv1', 'v1', 1, 'A varied endpoint.', null)},
    ${W('lv2', 'a1', 0, 'An API.', null)}, ${W('lv2', 'v1', 1, 'A varied endpoint, again.', null)},
    ${W('lw1', 'a1', 0, 'An API.', null)}, ${W('lvp1', 'X1', 0, 'Build the varied endpoint.', null)};
  insert into delta(id, version_id, element_id, kind, text, ord, state) values ('d-lv1', 'lv1', 'v1', 'add', 'A varied endpoint.', 1, 'clean');
  insert into work_package(plan_node_id, element_id) values ('lab-var-plan', 'X1');`;
})();

test('a database at 0032 reaches 0033: each plan\'s packages move onto its binding with their state, events, evidence and marks, a colliding id becomes <plan>.<id>, old addresses still resolve, and the plan kind is retired (D104)', async () => {
  const store = await persistentStore();
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  const at = MIGRATIONS.findIndex((x) => x.name === 'work_in_binding');
  expect(MIGRATIONS[at].version).toBe(33);
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    await db.exec(LAB_PLAN_0032);
    // The preflight finds nothing to refuse, and lists each move.
    const { refusals, moves, rejected } = await preflight0033(db);
    expect(refusals).toStrictEqual([]);
    expect(moves.filter((m) => m.kolab_id === 'lab').map((m) => [m.plan_element, m.binding, m.element_id, m.renamed])).toStrictEqual([
      ['M1', 'lab-api', 'M1', false], ['W1', 'lab-api', 'W1', false], ['a1', 'lab-api', 'lab-plan.a1', true], ['a1.1', 'lab-api', 'a1.1', false], ['p1', 'lab-api', 'p1', false],
      ['X1', 'lab-var', 'X1', false],
    ]);
    // And the versions 0033 rejects: the plan's draft and version in review, kolab-binding's version in
    // review (it receives packages), and the drafts of lab-api's variants.
    expect(rejected.map((v) => [v.kolab_id, v.name, v.seq, v.state])).toStrictEqual([
      ['kolab', 'kolab-binding', 3, 'in_review'], ['lab', 'lab-plan', 3, 'drafted'], ['lab', 'lab-plan', 4, 'in_review'],
      ['lab', 'lab-var', 2, 'drafted'], ['lab', 'lab-var2', 1, 'drafted'],
    ]);
    const events = (await db.query(`select * from work_event order by id`)).rows as Record<string, unknown>[];
    const requests = (await db.query(`select * from review_request where plan_node_id is not null order by id`)).rows as Record<string, unknown>[];
    const repositories = (await db.query(`select * from repository order by id`)).rows as Record<string, unknown>[];
    const evidence = (await db.query(`select * from evidence order by id`)).rows as Record<string, unknown>[];
    const packages = (await db.query(`select * from work_package order by plan_node_id, element_id`)).rows as Record<string, unknown>[];
    expect(await migrate(db, { migrations: MIGRATIONS.slice(0, at + 1) })).toStrictEqual({ baselined: false, applied: [33] });

    // Each binding with a plan gets one new committed version, by Kolab, its own elements then the plan's.
    const added = (await db.query<{ node_id: string; seq: number; state: string; actor_id: string; active_role: string; base_version_id: string; parent_version_id: string }>(
      `select node_id, seq, state, actor_id, active_role, base_version_id, parent_version_id from version where id like '0033%' order by node_id`)).rows;
    expect(added).toStrictEqual([
      { node_id: 'kolab-binding', seq: 4, state: 'committed', actor_id: 'kolab', active_role: 'system', base_version_id: 'b2', parent_version_id: 'b2' },
      { node_id: 'lab-api', seq: 2, state: 'committed', actor_id: 'kolab', active_role: 'system', base_version_id: 'la1', parent_version_id: 'la1' },
      // A variant keeps its foreign parent, and its own exceptions beside the package added.
      { node_id: 'lab-var', seq: 3, state: 'committed', actor_id: 'kolab', active_role: 'system', base_version_id: 'lv1', parent_version_id: 'la1' },
    ]);
    const lv3 = (await db.query<{ id: string }>(`select id from version where node_id = 'lab-var' and seq = 3`)).rows[0].id;
    expect((await db.query(`select element_id, work from element where version_id = $1 order by ord`, [lv3])).rows)
      .toStrictEqual([{ element_id: 'a1', work: null }, { element_id: 'v1', work: null }, { element_id: 'X1', work: {} }]);
    expect((await db.query(`select element_id, kind from delta where version_id = $1 order by element_id`, [lv3])).rows)
      .toStrictEqual([{ element_id: 'X1', kind: 'add' }, { element_id: 'v1', kind: 'add' }]);
    // Their cascades are owed, as any commit's: the variants' rebases come of them.
    expect((await db.query(`select o.kind, n.name from outbox o join version v on v.id = o.version_id join node n on n.id = v.node_id order by n.name`)).rows)
      .toStrictEqual([{ kind: 'after_commit', name: 'kolab-binding' }, { kind: 'after_commit', name: 'lab-api' }, { kind: 'after_commit', name: 'lab-var' }]);
    const lab = (await db.query<{ id: string }>(`select id from version where node_id = 'lab-api' and seq = 2`)).rows[0].id;
    const els = (await db.query<{ element_id: string; parent_element_id: string | null; ord: number; text: string; fingerprint: string; work: WorkFields | null }>(
      `select element_id, parent_element_id, ord, text, fingerprint, work from element where version_id = $1 order by ord`, [lab])).rows;
    expect(els.map((e) => [e.element_id, e.parent_element_id, e.ord, e.work])).toStrictEqual([
      ['a1', null, 0, null],
      ['W1', null, 1, { done_when: 'It  answers\nfast.' }],
      ['lab-plan.a1', null, 2, { depends_on: ['W1'], size: 'S' }],
      ['a1.1', 'lab-plan.a1', 3, {}],
      ['M1', null, 4, { depends_on: ['lab-plan.a1', 'W1'], milestone: true, target_date: '2026-12-01' }],
    ]);
    // Every fingerprint is the engine's: one renamed Depends on, and a package with no fields yet, are changes.
    for (const e of els) expect(e.fingerprint).toBe(elementFingerprint(e.text, e.work));
    expect((await db.query(`select element_id, kind from delta where version_id = $1 order by element_id`, [lab])).rows)
      .toStrictEqual([{ element_id: 'M1', kind: 'add' }, { element_id: 'W1', kind: 'add' }, { element_id: 'a1.1', kind: 'add' }, { element_id: 'lab-plan.a1', kind: 'add' }]);

    // State, events and evidence are kept, keyed to the binding; events still name the plan version they stood in.
    const moved: Record<string, string> = { a1: 'lab-plan.a1' };
    const key = (r: Record<string, unknown>) => (r.plan_node_id === 'lab-plan'
      ? { binding_node_id: 'lab-api', element_id: moved[r.element_id as string] ?? r.element_id }
      : r.plan_node_id === 'kolab-plan' ? { binding_node_id: 'kolab-binding', element_id: r.element_id }
        : r.plan_node_id === 'lab-var-plan' ? { binding_node_id: 'lab-var', element_id: r.element_id } : { binding_node_id: r.plan_node_id, element_id: r.element_id });
    const rekey = (r: Record<string, unknown>) => { const { plan_node_id: _p, plan_version_id, ...rest } = r; return { ...rest, ...key(r), ...(plan_version_id ? { version_id: plan_version_id } : {}) }; };
    const sort = (rows: Record<string, unknown>[]) => rows.sort((x, y) => `${x.binding_node_id}#${x.element_id}`.localeCompare(`${y.binding_node_id}#${y.element_id}`));
    expect(sort((await db.query(`select * from work_package`)).rows as Record<string, unknown>[])).toStrictEqual(sort(packages.map(rekey)));
    expect((await db.query(`select * from work_event order by id`)).rows).toStrictEqual(events.map(rekey));
    expect((await db.query(`select * from evidence order by id`)).rows).toStrictEqual(evidence.map(rekey));
    expect((await db.query(`select * from review_request where binding_node_id is not null order by id`)).rows).toStrictEqual(requests.map(rekey));
    expect((await db.query(`select * from repository order by id`)).rows).toStrictEqual(repositories.map((r) => {
      const { confirmed_plan_node_id: _p, ...rest } = r;
      return { ...rest, confirmed_binding_node_id: 'lab-api' };
    }));
    // W1's link into the binding moved with it, and so did its open mark; the plan-wide link and the
    // link between two packages stayed with the plan, as history.
    expect((await db.query(`select id, source_version_id, source_element_id, target_version_id from edge where id in ('e-lp2', 'e-lp2w', 'e-lp2a') order by id`)).rows).toStrictEqual([
      { id: 'e-lp2', source_version_id: lab, source_element_id: 'W1', target_version_id: 'la1' },
      { id: 'e-lp2a', source_version_id: 'lp2', source_element_id: 'a1', target_version_id: 'lp1' },
      { id: 'e-lp2w', source_version_id: 'lp2', source_element_id: null, target_version_id: 'la1' },
    ]);
    expect((await db.query(`select version_id, element_id, edge_id, state from invalidation where id = 'm-w1'`)).rows).toStrictEqual([{ version_id: lab, element_id: 'W1', edge_id: 'e-lp2', state: 'open' }]);
    // A mark on a link that stays with the plan is settled there, and its question answered.
    expect((await db.query(`select version_id, state, cleared_by from invalidation where id = 'm-a1'`)).rows)
      .toStrictEqual([{ version_id: 'lp2', state: 'cleared', cleared_by: expect.stringMatching(/^settled by migration 0033: its link stays on the plan, as history/) }]);
    expect((await db.query(`select state, answered_by from query where id = 'q-a1'`)).rows).toStrictEqual([{ state: 'answered', answered_by: 'kolab' }]);
    // The binding's own links carry forward to its new version.
    expect((await db.query(`select source_element_id, target_version_id, target_element_id from edge where source_version_id = $1 and id like '0033%'`, [lab])).rows)
      .toStrictEqual([{ source_element_id: 'a1', target_version_id: 'ls1', target_element_id: 'R1' }]);
    // The plan's draft and version in review are rejected, saying why, and its review request withdrawn;
    // so are the versions open on the bindings that received packages and on their variants.
    expect((await db.query(`select id, state, review_note from version where id in ('lp3', 'lp4', 'lv2', 'lw1', 'b3') order by id`)).rows).toStrictEqual([
      { id: 'b3', state: 'rejected', review_note: expect.stringMatching(/^rejected by migration 0033: a plan's work packages moved into a binding this was built on/) },
      { id: 'lp3', state: 'rejected', review_note: expect.stringMatching(/migration 0033: the plan kind is retired \(D104\)/) },
      { id: 'lp4', state: 'rejected', review_note: expect.stringMatching(/migration 0033: the plan kind is retired \(D104\)/) },
      { id: 'lv2', state: 'rejected', review_note: expect.stringMatching(/^rejected by migration 0033: a plan's work packages moved/) },
      { id: 'lw1', state: 'rejected', review_note: expect.stringMatching(/^rejected by migration 0033: a plan's work packages moved/) },
    ]);
    expect((await db.query(`select state from review_request where id = 'rq-lp4'`)).rows).toStrictEqual([{ state: 'withdrawn' }]);
    // Each move is recorded, for old addresses.
    expect((await db.query(`select plan_element_id, binding_node_id, element_id from work_package_moved where plan_node_id = 'lab-plan' order by plan_element_id`)).rows).toStrictEqual([
      { plan_element_id: 'M1', binding_node_id: 'lab-api', element_id: 'M1' }, { plan_element_id: 'W1', binding_node_id: 'lab-api', element_id: 'W1' },
      { plan_element_id: 'a1', binding_node_id: 'lab-api', element_id: 'lab-plan.a1' }, { plan_element_id: 'a1.1', binding_node_id: 'lab-api', element_id: 'a1.1' },
      { plan_element_id: 'p1', binding_node_id: 'lab-api', element_id: 'p1' },
    ]);
    // No role makes a plan, or writes a version of one, any more; work fields are a binding's.
    expect(await rejection(db.query(`insert into node(id, name, kind, layer, title, kolab_id, parent_node_id, created_by) values ('p2', 'p2', 'plan', 'technical', 'P', 'lab', 'lab-api', 'lee')`)))
      .toMatch(/the plan kind is retired \(D104\)/);
    expect(await rejection(db.query(`insert into version(id, node_id, seq, layer, state, actor_id, active_role) values ('lp4', 'lab-plan', 4, 'technical', 'drafted', 'lee', 'engineer')`)))
      .toMatch(/a plan takes no new version/);
    expect(await rejection(db.query(`insert into element(version_id, element_id, ord, text, fingerprint, work) values ('ls1', 'R9', 9, 'x', 'x', '{}')`)))
      .toMatch(/only on a binding's elements/);
    // The release before 0033 refuses the database now: going back means restoring a snapshot (README, "Deploying to AWS").
    expect(await rejection(migrate(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0033_work_in_binding\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => { await migrate(db); return schemaOf(db); }, store)).toStrictEqual(await currentSchema());

  const kolab = await TestKolab.open(store);
  try {
    // The cascades 0033 queued run: lab-var is rebased onto lab-api's new version, and takes none of its packages (D104).
    await kolab.drainOutbox();
    expect(await kolab.outboxJobs()).toStrictEqual([]);
    const lv4 = (await kolab.latestCommitted('lab-var'))!;
    expect((await kolab.elements(lv4.id)).map((e) => e.element_id).sort()).toStrictEqual(['M1', 'W1', 'X1', 'a1', 'a1.1', 'lab-plan.a1', 'v1']);
    expect((await kolab.db.query(`select element_id from work_package where binding_node_id = 'lab-var'`)).rows).toStrictEqual([{ element_id: 'X1' }]);
    const lee = await kolab.openSession('lee', 'engineer', { kolab: 'lab' });
    // The board is the bindings': their packages, in natural order; a1, a decision, is never work.
    expect((await kolab.listWork(lee)).items.map((i) => [i.work, i.state, i.assignee])).toStrictEqual([
      ['kj:lab-api#M1', 'todo', null], ['kj:lab-api#W1', 'in_progress', 'lee'], ['kj:lab-api#a1.1', 'todo', null], ['kj:lab-api#lab-plan.a1', 'in_review', 'lee'],
      ['kj:lab-var#X1', 'todo', null],
    ]);
    // The work review request moved with its package: a1 waits for mirror-engineer.
    expect((await kolab.readWork(lee, 'kj:lab-plan#a1')).reviews).toMatchObject([{ reviewer: 'mirror-engineer', state: 'open' }]);
    // The repository's confirmation names the package where it moved.
    expect((await kolab.listRepositories(lee)).items).toMatchObject([{ confirmed: true, confirmed_by_work: 'kj:lab-api#W1' }]);
    // An old address, as an old commit's trailer gives it, names the package where it moved.
    const w1 = await kolab.readWork(lee, 'kj:lab/lab-plan#W1');
    expect(w1).toMatchObject({ work: 'kj:lab-api#W1', binding: 'lab-api', state: 'in_progress', trailer: 'Konjir-Work: kj:lab/lab-api#W1' });
    expect(w1.events.map((e) => [e.kind, e.version])).toStrictEqual([['pulled', 'kj:lab-plan@2']]);
    expect(w1.open_marks).toStrictEqual([expect.objectContaining({ mark: 'm-w1', reason: 'changed' })]);
    expect((await kolab.readWork(lee, 'kj:lab-plan#a1')).work).toBe('kj:lab-api#lab-plan.a1');
    // Its work goes on: Lee submits it, alone on the technical layer, so it is Done, unreviewed.
    expect(await kolab.submitWork(lee, 'kj:lab-plan#W1', { evidence: [{ kind: 'commit', sha: 'd'.repeat(40) }] })).toMatchObject({ work: 'kj:lab-api#W1', state: 'done' });
    // A plan is made, and drafted, no more.
    expect(await rejection(kolab.createNode(lee, 'plan', 'Another plan', 'lab-plan-2'))).toMatch(/the plan kind is retired \(D104\)/);
    expect(await rejection(kolab.draft(lee, 'lab-plan', { elements: els({ W1: 'Build it.' }) }))).toMatch(/lab-plan is a plan, and the plan kind is retired \(D104\).*moved onto its binding, lab-api/);
  } finally { await kolab.close(); }
});

test('the preflight runs 0033\'s own check, and lists the versions it rejects, text for text', () => {
  const migration = MIGRATIONS.find((x) => x.name === 'work_in_binding')!.sql;
  for (const name of ['check', 'rejected']) {
    const block = (sql: string) => [...sql.matchAll(new RegExp(`-- ${name}:begin\\n([\\s\\S]*?)-- ${name}:end`, 'g'))].map((m) => m[1]);
    expect(block(migration)).toHaveLength(1);
    expect(block(PREFLIGHT_0033)).toStrictEqual(block(migration));
  }
});

test('0033 refuses, naming it, a package whose <plan>.<id> is taken too, by the binding or by another of the plan\'s packages, and a job still owed on a plan or its binding; it changes nothing', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'work_in_binding');
  const kinds = MIGRATIONS.findIndex((x) => x.name === 'konstruct_kinds');
  await withDb(async (db) => {
    await migrate(db, { migrations: MIGRATIONS.slice(0, kinds) });
    await db.exec(BEFORE_KINDS);
    await migrate(db, { migrations: MIGRATIONS.slice(0, at) });
    // lab-api has had both p1 and lab-plan.p1; kolab-plan has a package W1.3 and one already called
    // kolab-plan.W1.3, which W1.3 would become; kolab-binding@2's cascade is owed, and a settle on a plan.
    await db.exec(`insert into version(id, node_id, seq, base_version_id, layer, state, actor_id, active_role, submitted_by) values
                     ('la2', 'lab-api', 2, 'la1', 'technical', 'committed', 'lee', 'engineer', 'lee');
                   insert into element(version_id, element_id, ord, text, fingerprint) values
                     ('la2', 'p1', 0, 'A p1.', '${fingerprint('A p1.')}'), ('la2', 'lab-plan.p1', 1, 'Another.', '${fingerprint('Another.')}');
                   insert into element(version_id, element_id, ord, text, fingerprint) values ('b2', 'W1.3', 9, 'A W1.3.', '${fingerprint('A W1.3.')}');
                   insert into work_package(plan_node_id, element_id) values ('kolab-plan', 'kolab-plan.W1.3');
                   insert into outbox(id, kind, version_id) values ('job1', 'after_commit', 'b2'), ('job2', 'settle', 'w2');`);
    const before = await konjirRows(db);
    const { refusals } = await preflight0033(db);
    expect(refusals.map((r) => r.items)).toStrictEqual([
      'after_commit job job1, kolab/kolab-binding@2, settle job job2, kolab/kolab-plan@2', 'kolab/kolab-plan#W1.3 (kolab-binding#kolab-plan.W1.3), lab/lab-plan#p1 (lab-api#lab-plan.p1)']);
    expect(await rejection(migrate(db))).toMatch(/0033_work_in_binding\.sql failed: migration 0033: A job Kolab still owes .*after_commit job job1, kolab\/kolab-binding@2, settle job job2.* these names are taken too, by the binding or by another of the plan's packages: kolab\/kolab-plan#W1\.3 .*lab\/lab-plan#p1/);
    expect((await recorded(db)).map((r) => r.version)).toStrictEqual(versions.slice(0, at));
    expect(await konjirRows(db)).toStrictEqual(before);
  });
});

/** deploy/preflight/0033.sql, run as it ships: its refusals (no rows when 0033 applies) and the moves it lists. */
const PREFLIGHT_0033 = readFileSync(new URL('../../../deploy/preflight/0033.sql', import.meta.url), 'utf8');
async function preflight0033(db: Db) {
  const [refusals, moves, rejected] = PREFLIGHT_0033.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s.replace(/^--.*$/gm, '').trim());
  return {
    refusals: (await db.query<{ ord: number; items: string }>(refusals)).rows,
    moves: (await db.query<{ kolab_id: string; plan: string; plan_element: string; binding: string; element_id: string; renamed: boolean }>(moves)).rows,
    rejected: (await db.query<{ kolab_id: string; name: string; seq: number; state: string }>(rejected)).rows,
  };
}

// ---- 0039: questions, marks and spec elements as job items (W5.11; JOB6, D108) -----------------

/**
 * Takes a database at 0039 back to 0038 by hand, as 0039 found it: what 0039 adds dropped, and what
 * it replaces (job_item, the kind and outcome checks, kj_job_fixed) as 0034 wrote it. The test
 * checks the result is 0038's schema, line for line, so the rows it keeps are a 0038 database's.
 */
function undo0039(): string {
  const m0034 = MIGRATIONS.find((m) => m.version === 34)!.sql;
  const fixed = /create function kj_job_fixed\(\)[\s\S]*?\n\$\$;/.exec(m0034)![0].replace('create function', 'create or replace function');
  return `revoke select on job from kj_agent;
    grant select on job to kj_agent;
    drop trigger version_submitted_at on version;
    drop function kj_version_submitted_at();
    alter table version drop column submitted_at;
    alter table job drop constraint job_item, drop constraint job_kind_check, drop constraint job_outcome_check;
    alter table job drop column query_id, drop column mark_id, drop column spec_node_id, drop column spec_element_id;
    alter table query drop constraint query_id_kolab_key;
    alter table job add constraint job_kind_check check (kind in ('build', 'review'));
    alter table job add constraint job_outcome_check check (outcome in ('submitted', 'reviewed', 'released', 'lapsed', 'stopped'));
    alter table job add constraint job_item check ((version_id is null) <> (binding_node_id is null) and (binding_node_id is null) = (element_id is null)
                             and (kind = 'review' or binding_node_id is not null) and (kind = 'review' or review_request_id is null));
    ${fixed}
    revoke execute on function kj_job_fixed() from public;
    delete from kj_migration where version = 39;`;
}

test('a database at 0038 holding live and ended build and review jobs reaches 0039: every job keeps its item and how it ended, with none of the new ones, and the live ones go on (JOB6)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'job_queue_items');
  expect(MIGRATIONS[at].version).toBe(39);
  // The jobs, written by this release; then the database is taken back to 0038 as 0039 found it.
  let kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  let lee = '';
  try {
    await people(kolab, 'alice', { layers: ['functional'] });
    await people(kolab, ['bob', 'lee'], { layers: ['technical'] });
    const product = await kolab.openSession('alice', 'product');
    const bob = await kolab.openSession('bob', 'engineer');
    lee = await kolab.openSession('lee', 'engineer');
    await kolab.createNode(product, 'spec', 'Orders', 'orders');
    await kolab.commit(product, 'orders', { elements: els({ R1: 'One.', R2: 'Two.' }) });
    const spec = (await kolab.latestCommitted('orders'))!.id;
    await kolab.createNode(bob, 'binding', 'Orders on Postgres', 'orders-pg');
    const v = await kolab.draft(bob, 'orders-pg', {
      elements: [{ id: 'W1', text: 'Build one.', work: {} }, { id: 'W2', text: 'Build two.', work: {} }],
      links: [{ kind: 'dependency', sourceElement: 'W1', target: spec, targetElement: 'R1' }, { kind: 'dependency', sourceElement: 'W2', target: spec, targetElement: 'R2' }],
    });
    await kolab.submit(bob, v);
    expect(await kolab.recordReview(lee, v, { verdict: 'approve' })).toMatchObject({ ok: true });
    const take = async (s: string) => { const r = await kolab.takeJob(s, { machine: 'm' }); if (!r.taken) throw new Error(r.why); return r; };
    const built = await take(lee);
    await registeredRepository(kolab, { binding: 'orders-pg' });
    await kolab.submitWork(built.token, built.item, { evidence: [{ kind: 'commit', sha: 'a'.repeat(40), title: 'Build one' }] });
    await kolab.endJob(lee, { job: built.job, outcome: 'done' });
    expect(await take(bob)).toMatchObject({ kind: 'review', item: 'kj:orders-pg#W1' });
    expect(await take(lee)).toMatchObject({ kind: 'build', item: 'kj:orders-pg#W2' });
  } finally { await kolab.close(); }

  await withDb(async (db) => {
    const jobs = (await db.query<Record<string, unknown>>(`select * from job order by id`)).rows;
    expect(jobs.map((j) => [j.kind, j.outcome])).toStrictEqual([['build', 'submitted'], ['review', null], ['build', null]]);
    // Each of these people and agents holds one open session, so 0040 goes back too, and 0041 and 0042 before it.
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
    await db.exec(undo0039());
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    // Every job as it was: its item and how it ended, the new items empty.
    expect((await db.query(`select * from job order by id`)).rows)
      .toStrictEqual(jobs.map((j) => ({ ...j, query_id: null, mark_id: null, spec_node_id: null, spec_element_id: null })));
    // The release before 0039 refuses the database now: going back means restoring a snapshot.
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0039_job_queue_items\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  // The live jobs go on, and their items are still each one's.
  kolab = await TestKolab.open(store);
  try {
    expect((await kolab.listJobs(lee, { live: true })).jobs.map((j) => `${j.kind} ${j.item}`).sort()).toStrictEqual(['build kj:orders-pg#W2', 'review kj:orders-pg#W1']);
    expect(await kolab.takeJob(lee, { machine: 'm', kinds: ['build', 'review', 'answer', 'mark', 'serve'] })).toMatchObject({ taken: false });
  } finally { await kolab.close(); }
});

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
  const at = MIGRATIONS.findIndex((x) => x.name === 'machine_sessions');
  expect(MIGRATIONS[at].version).toBe(40);
  let kolab = await TestKolab.open(store);
  const s = { alice: '', bob: '', agent: '', carol: '', client: '' };
  try {
    await people(kolab, 'alice', { layers: ['functional'] });
    await people(kolab, ['bob', 'carol'], { layers: ['technical'] });
    await kolab.addActor('alice-pm', { owner: 'alice' });
    await kolab.grant('test', 'alice-pm', 'write', { layers: ['functional'] });
    // Alice signed in through an app; bob and her agent with tokens an admin opened; carol's ended.
    const { createHash, randomBytes } = await import('node:crypto');
    s.client = (await kolab.registerClient({ name: 'konjir CLI', redirectUris: ['http://127.0.0.1:9/cb'] })).id;
    const verifier = randomBytes(32).toString('base64url');
    const begun = await kolab.beginAuthorization({ provider: 'github', clientId: s.client, redirectUri: 'http://127.0.0.1:9/cb', codeChallenge: createHash('sha256').update(verifier).digest('base64url') });
    const { csrf } = await kolab.identifyAuthorization(begun.binding, begun.state, 'alice');
    const { code } = await kolab.consent(begun.binding, csrf, { as: { kind: 'self' }, kolab: 'test', role: 'product' });
    s.alice = (await kolab.exchangeCode({ code, clientId: s.client, redirectUri: 'http://127.0.0.1:9/cb', codeVerifier: verifier })).accessToken;
    s.bob = await kolab.openSession('bob', 'engineer');
    s.agent = await kolab.openSession('alice-pm', 'product');
    s.carol = await kolab.openSession('carol', 'engineer');
    await kolab.endSession(s.carol);
  } finally { await kolab.close(); }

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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect((await db.query(`select actor_id, machine_key, place, last_used_at from session order by actor_id`)).rows).toStrictEqual([
      { actor_id: 'alice', machine_key: `client:${s.client}`, place: null, last_used_at: null },
      { actor_id: 'alice-pm', machine_key: 'agent', place: null, last_used_at: null },
      { actor_id: 'bob', machine_key: 'token', place: null, last_used_at: null },
      { actor_id: 'carol', machine_key: null, place: null, last_used_at: null },
    ]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0040_machine_sessions\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  // Everyone is still signed in; each machine's next sign-in replaces only its own.
  kolab = await TestKolab.open(store);
  try {
    for (const t of [s.alice, s.bob, s.agent]) expect(await kolab.sessionOpen(t)).toBe(true);
    expect(await rejection(kolab.openSession('alice-pm', 'product'))).toMatch(/already has an open session/);
    expect(await rejection(kolab.openSession('bob', 'engineer'))).toMatch(/already has an open session/);
    const more = await kolab.openSession('alice', 'product');   // a token beside her sign-in through the app: another machine
    for (const t of [s.alice, s.bob, more]) expect(await kolab.sessionOpen(t)).toBe(true);
  } finally { await kolab.close(); }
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

test('a database at 0040 with versions in review, review requests and answered questions reaches 0041: no kolab gets a policy row, every request and answer is kept, and the defaults apply at once (W6.2)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'kolab_policy');
  expect(MIGRATIONS[at].version).toBe(41);
  let kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  let v2 = '';
  let q = '';
  let dave = '';
  try {
    // Alice writes the spec, and her agent and Dave may write it too; Bob writes the binding.
    await people(kolab, ['alice', 'dave'], { layers: ['functional'] });
    await people(kolab, ['alice-pm', 'alice-pm-2'], { owner: 'alice', layers: ['functional'] });
    await people(kolab, 'bob', { layers: ['technical'] });
    const pm = await kolab.openSession('alice-pm', 'product');
    const bob = await kolab.openSession('bob', 'engineer');
    dave = await kolab.openSession('dave', 'product');
    await kolab.createNode(pm, 'spec', 'Orders', 'orders');
    await commitReviewed(kolab, pm, dave, 'orders', { elements: els({ R1: 'One.', R2: 'The first is the one.' }) });
    q = await kolab.raiseQuery(bob, 'kj:orders#R1', 'Which one?');
    await kolab.answerQuery(pm, q, 'The first.', { cites: ['kj:orders@1#R2'] });
    v2 = await kolab.draft(pm, 'orders', { elements: els({ R1: 'One, the first.' }) });
    expect(await kolab.submit(pm, v2)).toMatchObject({ in_review: true, reviewers: ['alice', 'dave'] });
  } finally { await kolab.close(); }

  await withDb(async (db) => {
    const requests = (await db.query<Record<string, unknown>>(`select * from review_request order by id`)).rows;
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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect((await db.query<Record<string, unknown>>(`select * from review_request order by id`)).rows).toStrictEqual(requests.map(({ product: _, ...r }) => r));
    // As the release before 0041 wrote it, alice-pm-2, an agent with Write on the layer, was asked too.
    await db.query(`insert into review_request(id, version_id, reviewer_id) values ('01ZZZZZZZZZZZZZZZZZZZZAGNT', $1, 'alice-pm-2')`, [v2]);
    const before = (await db.query<Record<string, unknown>>(`select * from review_request order by id`)).rows;
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    // Nothing rewritten: each request as it was, of its version's own layer; no kolab has a policy row; no answer cites anything.
    expect((await db.query(`select * from review_request order by id`)).rows).toStrictEqual(before.map((r) => ({ ...r, product: false })));
    expect((await db.query(`select * from kolab_policy`)).rows).toStrictEqual([]);
    expect((await db.query(`select id, answer, answer_cites from query`)).rows).toStrictEqual([{ id: q, answer: 'The first.', answer_cites: null }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0041_kolab_policy\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  // The defaults hold at once (POL1): opening, Kolab gives the requests waiting again under them, so the
  // agent's request from before is withdrawn; a person approves the spec; an agent's verdict is refused.
  kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  try {
    expect((await kolab.db.query(`select reviewer_id, state from review_request where version_id = $1 order by reviewer_id`, [v2])).rows).toStrictEqual([
      { reviewer_id: 'alice', state: 'open' }, { reviewer_id: 'alice-pm-2', state: 'withdrawn' }, { reviewer_id: 'dave', state: 'open' },
    ]);
    // Run again, it changes nothing.
    expect(await kolab.resyncReviewRequests()).toStrictEqual({ added: 0, withdrawn: 0 });
    expect(await kolab.policyIn(kolab.db, 'test')).toMatchObject({ approve_functional: 'person', approve_technical: 'agent', updated_by: null });
    await people(kolab, 'dave-pm', { owner: 'dave', layers: ['functional'] });
    const agent = await kolab.openSession('dave-pm', 'product');
    expect(await rejection(kolab.recordReview(agent, v2, { verdict: 'approve' }))).toMatch(/AccessError: kolab test's policy keeps reviewing functional versions for a person/);
    expect(await kolab.recordReview(dave, v2, { verdict: 'approve' })).toMatchObject({ ok: true });
  } finally { await kolab.close(); }
});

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

test('a database at 0041 with rulings reaches 0042: every ruling is kept as it was, with no ref and no recorded_at, and a ruling after it records both (W6.3)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'ruling_refs');
  expect(MIGRATIONS[at].version).toBe(42);
  let kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  try {
    await people(kolab, 'alice', { layers: ['functional'] });
    const pm = await kolab.openSession('alice', 'product');
    await kolab.createNode(pm, 'spec', 'Orders', 'orders');
    await kolab.commit(pm, 'orders', { elements: els({ R1: 'One.' }) });
    await kolab.rule(pm, { address: 'kj:orders#R1', text: 'One means one.', effect: 'keep_intent' });
  } finally { await kolab.close(); }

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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    const before = (await db.query<Record<string, unknown>>(`select * from ruling order by id`)).rows;
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect((await db.query(`select * from ruling order by id`)).rows).toStrictEqual(before.map((r) => ({ ...r, ref: null, recorded_at: null })));
    expect(await rejection(db.query(`insert into ruling(id, version_id, kolab_id, actor_id, text, effect, ref) select 'r2', version_id, kolab_id, actor_id, 'Two.', 'keep_intent', 'not a ref' from ruling limit 1`)))
      .toMatch(/ruling_ref_form/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0042_ruling_refs\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  kolab = await TestKolab.open(store);
  try {
    await kolab.endSession({ actor: 'alice' });
    const pm = await kolab.openSession('alice', 'product');
    await kolab.rule(pm, { address: 'kj:orders#R1', text: 'One, once.', effect: 'keep_intent', ref: 'D1' });
    const rows = (await kolab.db.query<{ ref: string | null; recorded_at: Date | null }>(`select ref, recorded_at from ruling order by ref nulls first`)).rows;
    expect(rows.map((r) => [r.ref, r.recorded_at === null])).toStrictEqual([[null, true], ['D1', false]]);
  } finally { await kolab.close(); }
});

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
  const at = MIGRATIONS.findIndex((x) => x.name === 'admins_without_raising');
  expect(MIGRATIONS[at].version).toBe(43);
  let kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  try {
    await people(kolab, 'lee', { layers: ['functional'] });
    await kolab.makeAdmin('lee');
    await kolab.openSession('lee', 'product');
    await kolab.beginAuthorization({ provider: 'github', clientId: 'konjir-web', redirectUri: 'http://127.0.0.1:9/cb', codeChallenge: 'c'.repeat(43) });
    await kolab.db.query(`insert into audit_event(action, subject, detail, done_by) values ('admin.elevated', 'lee', '{"session":"s"}', 'lee'), ('admin.lowered', 'lee', '{"session":"s"}', 'lee')`);
  } finally { await kolab.close(); }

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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect((await db.query(`select client_id from oauth_request`)).rows).toStrictEqual([{ client_id: 'konjir-web' }]);
    expect((await db.query(`select to_regclass('admin_raise') as t`)).rows).toStrictEqual([{ t: null }]);
    for (const [table, column] of [['session', 'admin_until'], ['oauth_request', 'raise_id']]) {
      expect((await db.query(`select 1 from information_schema.columns where table_name = $1 and column_name = $2`, [table, column])).rows).toStrictEqual([]);
    }
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0043_admins_without_raising\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  kolab = await TestKolab.open(store);
  try {
    expect((await kolab.auditLog({ subject: 'lee' })).filter((e) => e.action === 'admin.elevated' || e.action === 'admin.lowered').map((e) => e.action).sort()).toStrictEqual(['admin.elevated', 'admin.lowered']);
    expect(await kolab.isAdmin('lee')).toBe(true);
  } finally { await kolab.close(); }
});

const UNDO_0044 = `delete from kj_migration where version = 44;`;

test('a database at 0043 with the mirrors reaches 0044: the kolab kolab\'s three nodes are retitled, and nothing else is', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'retitle_mirrors');
  expect(MIGRATIONS[at].version).toBe(44);
  const SPEC = 'Kolab — Functional Spec (mirror of claude.ai, D32)';
  const BINDING = 'Kolab — Technical Binding (mirror of claude.ai, D32)';
  const PLAN = 'Kolab — Plan (mirror of claude.ai, D32)';
  await withDb(async (db) => {
    await migrate(db);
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
    await db.query(`insert into account(id, kind, name, created_by) values ('konjir', 'organization', 'Konjir', 'admin')`);
    await db.query(`insert into kolab(id, owner_id, title, created_by) values ('kolab', 'konjir', 'Kolab', 'admin'), ('other', 'konjir', 'Other', 'admin')`);
    const node = (id: string, kolab: string, name: string, kind: string, layer: string, title: string, parent: string | null) => db.query(
      `insert into node(id, kolab_id, name, kind, layer, title, parent_node_id, created_by) values ($1, $2, $3, $4, $5, $6, $7, 'admin')`, [id, kolab, name, kind, layer, title, parent]);
    await node('kolab', 'kolab', 'kolab', 'spec', 'functional', SPEC, null);
    await node('kolab-binding', 'kolab', 'kolab-binding', 'binding', 'technical', BINDING, 'kolab');
    // A plan from before D104, as production's is: the kind takes no new node now.
    await db.exec(`alter table node disable trigger user`);
    await node('kolab-plan', 'kolab', 'kolab-plan', 'plan', 'technical', PLAN, 'kolab-binding');
    await node('~01ARZ3NDEKTSV4RRFFQ69G5FAV', 'other', 'kolab', 'spec', 'functional', SPEC, null);
    await node('~01ARZ3NDEKTSV4RRFFQ69G5FAW', 'other', 'kolab-binding', 'binding', 'technical', BINDING, '~01ARZ3NDEKTSV4RRFFQ69G5FAV');
    await node('~01ARZ3NDEKTSV4RRFFQ69G5FAX', 'other', 'kolab-plan', 'plan', 'technical', PLAN, '~01ARZ3NDEKTSV4RRFFQ69G5FAW');
    await db.exec(`alter table node enable trigger user`);
    await node('notes', 'kolab', 'notes', 'binding', 'technical', PLAN, 'kolab');
    await node('notes-2', 'kolab', 'notes-2', 'binding', 'technical', BINDING, 'kolab');
    // As production's are: the mirrors were made before Kolab recorded who makes a node.
    await db.query(`update node set created_by = null, created_at = null where id = 'kolab'`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    const titles = async () => Object.fromEntries((await db.query<{ id: string; title: string }>(`select id, title from node`)).rows.map((r) => [r.id, r.title]));
    expect(await titles()).toStrictEqual({
      kolab: 'Kolab — Functional Spec', 'kolab-binding': 'Kolab — Technical Binding', 'kolab-plan': 'Kolab — Plan (history, D104)',
      '~01ARZ3NDEKTSV4RRFFQ69G5FAV': SPEC, '~01ARZ3NDEKTSV4RRFFQ69G5FAW': BINDING, '~01ARZ3NDEKTSV4RRFFQ69G5FAX': PLAN, notes: PLAN, 'notes-2': BINDING,
    });

    expect((await db.query(`select created_by, created_at from node where id = 'kolab'`)).rows).toStrictEqual([{ created_by: null, created_at: null }]);

    // A title changed since is left as it is, and running it over changes nothing.
    await db.query(`update node set title = title || ' (ours)' where id in ('kolab', 'kolab-binding', 'kolab-plan')`);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await titles()).toMatchObject({
      kolab: 'Kolab — Functional Spec (ours)', 'kolab-binding': 'Kolab — Technical Binding (ours)', 'kolab-plan': 'Kolab — Plan (history, D104) (ours)',
    });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0044_retitle_mirrors\.sql, which this release of Kolab doesn't know/);
  });
});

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

test('a database at 0047 reaches 0048, which lets a test run carry acceptance checks, and the current schema (W8.4, REV9)', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'acceptance_checks');
  expect(MIGRATIONS[at].version).toBe(48);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    const ok = '[{"address": "kj:k/s#R1", "version": 1, "passed": false}]';
    expect((await db.query(`select kj_evidence_checks_valid($1::jsonb) as a, kj_evidence_checks_valid(null) as b, kj_evidence_checks_valid('[]'::jsonb) as c`, [ok])).rows)
      .toStrictEqual([{ a: true, b: true, c: false }]);
  });
});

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
    await migrate(db);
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

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0052_channels\.sql, which this release of Kolab doesn't know/);
  });
});

/** Takes a database at 0051 back to 0050: no work package is found built. */
const UNDO_0051 = String.raw`alter table work_package drop constraint work_package_found_built;
  drop trigger work_found_built on work_package;
  drop function kj_work_found_built();
  alter table work_package drop column found_built;
  delete from kj_migration where version = 51;`;

test('a database at 0050 reaches 0051: no package it holds is found built, and one is only while In review or Done', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'found_built');
  expect(MIGRATIONS[at].version).toBe(51);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select column_default, is_nullable from information_schema.columns where table_name = 'work_package' and column_name = 'found_built'`)).rows)
      .toStrictEqual([{ column_default: 'false', is_nullable: 'NO' }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0051_found_built\.sql, which this release of Kolab doesn't know/);
  });
});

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

test('a database at 0049 with questions and drafts counted in its rate budget reaches 0050: they stay counted, a message is counted beside them, and no table that was there changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'messages');
  expect(MIGRATIONS[at].version).toBe(50);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.query(`insert into rate_event(id, owner_id, kind, held) values ('ask:ann:${'a'.repeat(32)}', 'ann', 'ask', false), ('draft:ann:${'b'.repeat(32)}', 'ann', 'draft', true)`);
    expect(await rejection(db.query(`insert into rate_event(id, owner_id, kind) values ('m', 'ann', 'message')`))).toMatch(/rate_event_kind_check/);
    expect(await rejection(db.query(`select kj_rate_use('message:ann:${'c'.repeat(32)}')`))).toMatch(/not a rate hold/);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    await db.query(`select kj_rate_use('draft:ann:${'b'.repeat(32)}')`);
    await db.query(`select kj_rate_use('message:ann:${'c'.repeat(32)}')`);
    expect((await db.query(`select kind, held from rate_event order by kind`)).rows).toStrictEqual([
      { kind: 'ask', held: false }, { kind: 'draft', held: false }, { kind: 'message', held: false },
    ]);
    expect((await db.query(`select (select count(*)::int from message) as messages, (select count(*)::int from message_receipt) as receipts`)).rows).toStrictEqual([{ messages: 0, receipts: 0 }]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0050_messages\.sql, which this release of Kolab doesn't know/);
  });
});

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

test('a database at 0048 reaches 0049: every node\'s name is in node_name, kolab-wbs is a former name of the kolab kolab\'s plan, and kj:kolab/kolab-wbs finds it (W8.5, DAT22, D37)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'node_name');
  expect(MIGRATIONS[at].version).toBe(49);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    await db.query(`insert into account(id, kind, name, created_by) values ('konjir', 'organization', 'Konjir', 'admin')`);
    await db.query(`insert into kolab(id, owner_id, title, created_by) values ('kolab', 'konjir', 'Kolab', 'admin'), ('other', 'konjir', 'Other', 'admin')`);
    const node = (id: string, kolab: string, name: string, kind: string, layer: string, parent: string | null) => db.query(
      `insert into node(id, kolab_id, name, kind, layer, title, parent_node_id, created_by) values ($1, $2, $3, $4, $5, 'T', $6, 'admin')`, [id, kolab, name, kind, layer, parent]);
    await node('kolab', 'kolab', 'kolab', 'spec', 'functional', null);
    await node('kolab-binding', 'kolab', 'kolab-binding', 'binding', 'technical', 'kolab');
    // Plans from before D104, as production's is: the kind takes no new node now.
    await db.exec(`alter table node disable trigger user`);
    await node('kolab-plan', 'kolab', 'kolab-plan', 'plan', 'technical', 'kolab-binding');
    await node('~01ARZ3NDEKTSV4RRFFQ69G5FAV', 'other', 'kolab', 'spec', 'functional', null);
    await node('~01ARZ3NDEKTSV4RRFFQ69G5FAW', 'other', 'kolab-binding', 'binding', 'technical', '~01ARZ3NDEKTSV4RRFFQ69G5FAV');
    await node('~01ARZ3NDEKTSV4RRFFQ69G5FAX', 'other', 'kolab-plan', 'plan', 'technical', '~01ARZ3NDEKTSV4RRFFQ69G5FAW');
    await db.exec(`alter table node enable trigger user`);

    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select kolab_id, name, node_id from node_name order by kolab_id, name`)).rows).toStrictEqual([
      { kolab_id: 'kolab', name: 'kolab', node_id: 'kolab' },
      { kolab_id: 'kolab', name: 'kolab-binding', node_id: 'kolab-binding' },
      { kolab_id: 'kolab', name: 'kolab-plan', node_id: 'kolab-plan' },
      { kolab_id: 'kolab', name: 'kolab-wbs', node_id: 'kolab-plan' },
      { kolab_id: 'other', name: 'kolab', node_id: '~01ARZ3NDEKTSV4RRFFQ69G5FAV' },
      { kolab_id: 'other', name: 'kolab-binding', node_id: '~01ARZ3NDEKTSV4RRFFQ69G5FAW' },
      { kolab_id: 'other', name: 'kolab-plan', node_id: '~01ARZ3NDEKTSV4RRFFQ69G5FAX' },
    ]);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0049_node_name\.sql, which this release of Kolab doesn't know/);
  }, store);

  const kolab = await TestKolab.open(store);
  try {
    // The plan's old address finds it, by its name now, in its kolab alone.
    expect((await kolab.locateNode({ system: 'kolab' }, 'kj:kolab/kolab-wbs')).name).toBe('kolab-plan');
    expect((await kolab.nodeForAdmin('kolab-wbs')).id).toBe('kolab-plan');
    expect(await rejection(kolab.locateNode({ system: 'other' }, 'kj:other/kolab-wbs'))).toBe('Error: no node kolab-wbs in kolab other');
  } finally { await kolab.close(); }
});

test('a database at 0046 reaches 0047, which makes release a work field that a milestone never carries, and the current schema (W7.7)', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'release');
  expect(MIGRATIONS[at].version).toBe(47);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    // A release isn't evidence yet, nor release a work field.
    expect((await db.query(`select kj_work_valid('{"release": true}'::jsonb) as ok`)).rows).toStrictEqual([{ ok: false }]);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect((await db.query(`select kj_work_valid('{"release": true, "done_when": "x"}'::jsonb) as a, kj_work_valid('{"release": false}'::jsonb) as b,
      kj_work_valid('{"release": true, "milestone": true}'::jsonb) as c`)).rows).toStrictEqual([{ a: true, b: false, c: false }]);
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
  });
});

test('a database at 0045 with questions answer jobs handed to a person reaches 0046: each open one waits on people from its newest hand-off, and nothing else does (W7.9, JOB6)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'handed_queries');
  expect(MIGRATIONS[at].version).toBe(46);
  let kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  const q: Record<string, string> = {};
  try {
    await people(kolab, 'alice', { layers: ['functional'] });
    await people(kolab, ['bob', 'lee'], { layers: ['technical'] });
    const alice = await kolab.openSession('alice', 'product');
    const bob = await kolab.openSession('bob', 'engineer');
    const lee = await kolab.openSession('lee', 'engineer');
    await kolab.createNode(alice, 'spec', 'S', 's');
    const spec = await kolab.commit(alice, 's', { elements: [{ id: 'R1', text: 'One.' }] });
    await kolab.createNode(bob, 'binding', 'B', 'b');
    const v = await kolab.draft(bob, 'b', { elements: [{ id: 'b1', text: 'Its way.' }], links: [{ kind: 'dependency', sourceElement: 'b1', target: spec, targetElement: 'R1' }] });
    await kolab.submit(bob, v);
    await kolab.recordReview(lee, v, { verdict: 'approve' });
    for (const k of ['twice', 'once', 'failed', 'answered']) q[k] = await kolab.raiseQuery(bob, 'kj:b#b1', `Question ${k}?`);
    const end = async (k: string, outcome: 'done' | 'failed', note?: string) => {
      const j = await kolab.takeJob(lee, { machine: 'lee-laptop', kinds: ['answer'] });
      if (!j.taken) throw new Error(j.why);
      expect(j.item).toBe(q[k]);
      await kolab.endJob(lee, { job: j.job, outcome, note });
      return j.job;
    };
    await end('twice', 'done', 'Handed to a person: the first time.');
    await end('once', 'done', 'Handed to a person: whether it is in scope.');
    await end('failed', 'failed', 'The harness crashed.');
    await end('answered', 'done', 'Handed to a person: and then bob answered it.');
    await kolab.answerQuery(bob, q.answered, 'b1 is the primary key.');
  } finally { await kolab.close(); }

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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    // A second hand-off of the first question, an hour on, as a release before this one gave it.
    const first = (await db.query<{ id: string }>(`select id from job where query_id = $1`, [q.twice])).rows[0].id;
    const cols = (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'job' order by ordinal_position`)).rows.map((r) => r.column_name);
    const copy = cols.map((c) => (c === 'id' ? `'01ZZZZZZZZZZZZZZZZZZZZTWCE'` : ['started_at', 'lease_until', 'ended_at'].includes(c) ? `${c} + interval '1 hour'` : c === 'note' ? `'  Handed to a person: again.'` : c));
    await db.query(`insert into job(${cols.join(', ')}) select ${copy.join(', ')} from job where id = $1`, [first]);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    const handed = async () => Object.fromEntries((await db.query<{ id: string; job: string | null; at: boolean }>(
      `select q.id, q.handed_off_job_id as job, q.handed_off_at = j.ended_at as at from query q left join job j on j.id = q.handed_off_job_id`)).rows.map((r) => [r.id, r.job && { job: r.job, at: r.at }]));
    expect(await handed()).toStrictEqual({
      [q.twice]: { job: '01ZZZZZZZZZZZZZZZZZZZZTWCE', at: true },
      [q.once]: { job: expect.any(String), at: true },
      [q.failed]: null, [q.answered]: null,
    });
    // A hand-off names its job, and a job its hand-off.
    expect(await rejection(db.query(`update query set handed_off_at = now() where id = $1`, [q.failed]))).toMatch(/query_handed_off_with_job/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0046_handed_queries\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  // Once open, Kolab finds the two waiting on a person; the failed one is held back for its hour, and then taken.
  kolab = await TestKolab.open(store);
  try {
    const lee = await kolab.endSession({ actor: 'lee' }).then(() => kolab.openSession('lee', 'engineer'));
    expect(await kolab.takeJob(lee, { machine: 'lee-laptop', kinds: ['answer'] })).toMatchObject({ taken: false, counts: { answer: 0, waiting_on_person: 2 } });
    await kolab.db.query(`alter table job disable trigger job_fixed`);
    await kolab.db.query(`update job set ended_at = ended_at - interval '61 minutes' where query_id = $1`, [q.failed]);
    await kolab.db.query(`alter table job enable trigger job_fixed`);
    expect(await kolab.takeJob(lee, { machine: 'lee-laptop', kinds: ['answer'] })).toMatchObject({ taken: true, item: q.failed });
  } finally { await kolab.close(); }
});

test('a database at 0044 with moves on a variant reaches 0045: the moves that stand are recorded, nothing else is, and the next rebase keeps them (W7.2, OVR3)', async () => {
  const store = await persistentStore();
  const at = MIGRATIONS.findIndex((x) => x.name === 'delta_top_level');
  expect(MIGRATIONS[at].version).toBe(45);
  const up = [
    { id: 'A', text: 'A section' }, { id: 'A1', text: 'One.', parent: 'A' }, { id: 'A2', text: 'Two.', parent: 'A' },
    { id: 'A3', text: 'Three.', parent: 'A' }, { id: 'A4', text: 'Four.', parent: 'A' }, { id: 'T', text: 'Top.' },
  ];
  let kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  let variant: string;
  let first: string;
  let foldShaped: string;
  let orphaned: string;
  let imported: string;
  let odd: string;
  let followed: string;
  try {
    await people(kolab, 'lee', { layers: ['functional'] });
    const lee = await kolab.openSession('lee', 'product');
    await kolab.createNode(lee, 'spec', 'S', 's');
    const p1 = await kolab.commit(lee, 's', { elements: up });
    first = p1;
    await kolab.createNode(lee, 'prototype', 'P', 'p');
    variant = await kolab.commit(lee, 'p', { parent: p1, elements: [
      up[0],
      { id: 'A1', text: 'One.', parent: null },        // moved: the one to record
      { id: 'A2', text: 'Two, its way.', parent: 'A' }, // kept, by name
      { id: 'A3', text: 'Three, its way.' },            // kept, the parent left out: its row's parent is null too
      { id: 'T', text: 'Top, its way.', parent: null }, // at the top level in the parent as well
      { id: 'X', text: 'Its own.' },
    ] });
    // A fold's rows, once the UNDO below has made them as the release before wrote them.
    await kolab.createNode(lee, 'prototype', 'F', 'f');
    foldShaped = await kolab.commit(lee, 'f', { parent: p1, elements: [up[0], { id: 'A1', text: 'One.', parent: null }, up[2], up[3], up[4], up[5]] });
    // An orphan's: a separate upstream, which then deletes the element the variant moved.
    await kolab.createNode(lee, 'prototype', 'O', 'o');
    const o1 = await kolab.commit(lee, 'o', { elements: up });
    await kolab.createNode(lee, 'prototype', 'V', 'v');
    await kolab.commit(lee, 'v', { parent: o1, elements: [up[0], { id: 'A1', text: 'One.', parent: null }, up[2], up[3], up[4], { id: 'T', text: 'Top, its way.', parent: null }] });
    await kolab.commit(lee, 'o', { elements: up.filter((e) => e.id !== 'A1' && e.id !== 'T') });
    await kolab.drainOutbox();
    orphaned = (await kolab.latestCommitted('v'))!.id;
    // An import's: a fork the file moves an element on, in another kolab.
    await kolab.createKolab('forked', { owner: 'test-org' });
    await kolab.addActor('mia');
    await kolab.grant('forked', 'mia', 'admin');
    await kolab.grant('test', 'mia', 'read');
    const there = await kolab.openSession('mia', 'product', { kolab: 'forked' });
    const fork = await kolab.createNode(there, 'spec', 'Fork', 'shop');
    await kolab.submit(there, await kolab.draft(there, fork, { parent: p1, deltas: [] }));
    expect(await kolab.importKolab(there, { format: IMPORT_FORMAT, kolab: 'forked', spec: { name: 'shop', title: 'Fork', elements: [up[0], { id: 'A1', text: 'One.' }, ...up.slice(2)] } }, { update: true })).toMatchObject({ complete: true });
    imported = (await kolab.latestCommitted(fork))!.id;
    // A stale override, whose element followed upstream to the top level: its base has it in a section, and it moved nothing.
    await kolab.createNode(lee, 'prototype', 'Q', 'q');
    const q1 = await kolab.commit(lee, 'q', { elements: up });
    await kolab.createNode(lee, 'prototype', 'R', 'r');
    await kolab.commit(lee, 'r', { parent: q1, elements: [up[0], up[1], { id: 'A2', text: 'Two, its way.' }, up[3], up[4], up[5]] });
    await kolab.commit(lee, 'q', { elements: [up[0], up[1], { id: 'A2', text: 'Two, moved upstream.', parent: null }, up[3], up[4], up[5]] });
    await kolab.drainOutbox();
    followed = (await kolab.latestCommitted('r'))!.id;
    // Two rows no release wrote, which the update must pass over: below, one is made an add and one names a parent.
    await kolab.createNode(lee, 'prototype', 'Odd', 'odd');
    odd = await kolab.commit(lee, 'odd', { parent: p1, elements: [up[0], { id: 'A1', text: 'One.', parent: null }, { id: 'A2', text: 'Two.', parent: null }, up[3], up[4], up[5]] });
  } finally { await kolab.close(); }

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
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    // As a fold wrote it before this release: the row says nothing of the move, and the version doesn't hold it.
    await db.query(`update element set parent_element_id = 'A' where version_id = $1 and element_id = 'A1'`, [foldShaped]);
    // An override's row on a version with no parent version: there's nothing it could have moved out of.
    await db.query(`insert into delta(id, version_id, element_id, kind, text, parent_element_id, base_fingerprint, state) values ('01ZZZZZZZZZZZZZZZZZZZZNOPV', $1, 'T', 'override', 'Top.', null, null, 'clean')`, [first]);
    await db.query(`update delta set kind = 'add', base_version_id = null, base_fingerprint = null where version_id = $1 and element_id = 'A1'`, [odd]);
    await db.query(`update delta set parent_element_id = 'A' where version_id = $1 and element_id = 'A2'`, [odd]);
    const before = (await db.query<Record<string, unknown>>(`select * from delta order by id`)).rows;
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    // Nothing else is rewritten: every row as it was, with the new column.
    expect((await db.query<Record<string, unknown>>(`select * from delta order by id`)).rows.map(({ top_level: _, ...r }) => r)).toStrictEqual(before);
    const movedIn = async (v: string) => (await db.query(`select element_id from delta where version_id = $1 and top_level`, [v])).rows;
    expect(await movedIn(variant)).toStrictEqual([{ element_id: 'A1' }]);
    expect(await movedIn(imported)).toStrictEqual([{ element_id: 'A1' }]);
    expect(await movedIn(foldShaped)).toStrictEqual([]);
    expect(await movedIn(first)).toStrictEqual([]);
    expect(await movedIn(odd)).toStrictEqual([]);
    expect((await db.query(`select state from delta where version_id = $1 and element_id = 'A2'`, [followed])).rows).toStrictEqual([{ state: 'dirty' }]);
    expect(await movedIn(followed)).toStrictEqual([]);
    // An orphan's parent has no such element, so its base says where it was: A1 was moved, and T was at the top level all along.
    expect(await movedIn(orphaned)).toStrictEqual([{ element_id: 'A1' }]);
    expect((await db.query(`select state, parent_element_id from delta where version_id = $1 and element_id = 'A1'`, [orphaned])).rows).toStrictEqual([{ state: 'orphaned', parent_element_id: null }]);
    expect((await db.query(`select 1 from delta where version_id = $1 and not top_level`, [variant])).rows.length).toBeGreaterThanOrEqual(4);
    // A row can't both name a parent and say top level.
    expect(await rejection(db.query(`update delta set top_level = true where version_id = $1 and element_id = 'A2'`, [variant]))).toMatch(/delta_top_level_has_no_parent/);
    expect(await rejection(checkMigrations(db, { migrations: MIGRATIONS.slice(0, at) }))).toMatch(/has migration 0045_delta_top_level\.sql, which this release of Kolab doesn't know/);
  }, store);
  expect(await withDb(async (db) => schemaOf(db), store)).toStrictEqual(await currentSchema());

  kolab = await TestKolab.open(store);
  drainAfterWrites(kolab);
  try {
    const lee = await kolab.endSession({ actor: 'lee' }).then(() => kolab.openSession('lee', 'product'));
    await kolab.commit(lee, 's', { elements: up.map((e) => (e.id === 'A4' ? { ...e, text: 'Four, revised.' } : e)) });
    await kolab.drainOutbox();
    const now = await kolab.elements((await kolab.latestCommitted('p'))!.id);
    expect(Object.fromEntries(now.map((e) => [e.element_id, e.parent_element_id]))).toMatchObject({ A1: null, A2: 'A', A3: 'A' });
    // The orphan keeps its move when upstream adds the element back to its section.
    await kolab.commit(lee, 'o', { elements: up });
    await kolab.drainOutbox();
    expect((await kolab.elements((await kolab.latestCommitted('v'))!.id)).find((e) => e.element_id === 'A1')!.parent_element_id).toBeNull();
  } finally { await kolab.close(); }
});

/** Takes a database at 0053 back to 0052: no invitations by account. */
const UNDO_0053 = String.raw`drop table kolab_invitation;
  delete from kj_migration where version = 53;`;

test('a database at 0052 reaches 0053: invitations by account, a new table, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'kolab_invitations');
  expect(MIGRATIONS[at].version).toBe(53);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select id, sent_by from message order by id`)).rows).toStrictEqual([{ id: 'm1', sent_by: 'ann' }, { id: 'm2', sent_by: 'bo' }]);
  });
});

test('a database at 0059 reaches 0060: a person\'s account may be deleted, for good, re-keyed to an opaque id that every row carries, its old names retired, and a deleted account\'s rows kept as a tombstone', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'delete_account');
  expect(MIGRATIONS[at].version).toBe(60);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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

const PREFLIGHT_0060 = readFileSync(new URL('../../../deploy/preflight/0060.sql', import.meta.url), 'utf8');

test('0060 refuses a database where an actor\'s or account\'s id starts with deleted-, naming each, as its preflight does, text for text; it changes nothing', async () => {
  const migration = MIGRATIONS.find((x) => x.name === 'delete_account')!.sql;
  const block = (sql: string) => [...sql.matchAll(/-- check:begin\n([\s\S]*?)-- check:end/g)].map((m) => m[1]);
  expect(block(migration)).toHaveLength(1);
  expect(block(PREFLIGHT_0060)).toStrictEqual(block(migration));
  await withDb(async (db) => {
    await migrate(db);
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    await db.exec(UNDO_0065);
    await db.exec(UNDO_0064);
    await db.exec(UNDO_0063);
    await db.exec(UNDO_0062);
    await db.exec(UNDO_0061);
    await db.exec(UNDO_0060);
    expect((await db.query(PREFLIGHT_0060)).rows).toStrictEqual([]);
    await db.exec(`insert into account(id, kind, name, created_by) values ('Deleted-ann', 'user', 'Ann', 'admin'), ('acme', 'organization', 'Acme', 'admin')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('Deleted-ann', 'Ann', 'person', 'admin')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('deleted-bot', 'bot', 'agent', 'acme', 'admin')`);
    expect((await db.query(PREFLIGHT_0060)).rows).toStrictEqual([{
      ord: 1, why: 'an actor\'s or account\'s id starts with deleted-, which after 0060 names a deleted account only',
      nodes: 'account Deleted-ann, actor Deleted-ann, actor deleted-bot',
    }]);
    expect(await rejection(migrate(db))).toMatch(/migration 0060: an actor's or account's id starts with deleted-, which after 0060 names a deleted account only: account Deleted-ann, actor Deleted-ann, actor deleted-bot\. Rename each first/);
    expect((await db.query(`select max(version) as v from kj_migration`)).rows).toStrictEqual([{ v: 59 }]);
  });
});

test('a database at 0067 reaches 0068: a doc has sources, a statement evidence in them, and suspects; four new tables, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'sources');
  expect(MIGRATIONS[at].version).toBe(68);
  await withDb(async (db) => {
    await migrate(db);
    await db.exec(UNDO_0068);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    await db.exec(`insert into doc(id, kolab_id, name, owner, made_by) values ('d1', 'anns', 'export', 'ann', 'ann')`);
    await db.exec(`insert into doc_version(doc_id, seq, kolab_id, by) values ('d1', 1, 'anns', 'ann'), ('d1', 2, 'anns', 'ann')`);
    await db.exec(`insert into doc_statement(doc_id, id, kolab_id, seq, ord, text, fingerprint, tree_fingerprint) values ('d1', 'R1', 'anns', 1, 1, 'Exports are CSV.', 'f', 'f')`);
    const source = (name: string, more = `'t', 'h', false`, seq = 1) =>
      db.exec(`insert into doc_source(doc_id, name, kolab_id, seq, text, hash, gone, put_by) values ('d1', '${name}', 'anns', ${seq}, ${more}, 'ann')`);
    await source('ticket');
    expect((await db.query(`select locator, analysed_seq, analysed_text, analysed_by from doc_source`)).rows).toStrictEqual([{ locator: null, analysed_seq: 0, analysed_text: '', analysed_by: null }]);
    // A source's name is one source's in its doc, and holds nothing an address couldn't; its snapshots count from 1.
    expect(await rejection(source('ticket'))).toMatch(/doc_source_pkey/);
    for (const bad of ['a b', 'a/b', 'a#b', 'a@b', 'a~b', '', 'x'.repeat(101)]) expect(await rejection(source(bad))).toMatch(/doc_source_name_check/);
    expect(await rejection(source('zero', `'t', 'h', false`, 0))).toMatch(/doc_source_seq_check/);
    // One that is gone has no text; it is analysed through no snapshot it hasn't had; a locator is a line.
    expect(await rejection(source('gone', `'t', '', true`))).toMatch(/doc_source_gone_empty/);
    await source('gone', `'', '', true`);
    expect(await rejection(db.exec(`update doc_source set analysed_seq = 2 where name = 'ticket'`))).toMatch(/doc_source_analysed_check/);
    expect(await rejection(db.exec(`update doc_source set locator = '' where name = 'ticket'`))).toMatch(/doc_source_locator_check/);
    expect(await rejection(db.exec(`update doc_source set locator = E'a\nb' where name = 'ticket'`))).toMatch(/doc_source_locator_check/);
    await db.exec(`update doc_source set locator = 'jira:PROJ-1', analysed_seq = 1, analysed_text = 't', analysed_by = 'ann', analysed_at = now() where name = 'ticket'`);
    // Each put that changed it, once a snapshot, of a source there is.
    await db.exec(`insert into doc_source_put(doc_id, source, seq, kolab_id, hash, put_by) values ('d1', 'ticket', 1, 'anns', 'h', 'ann')`);
    expect(await rejection(db.exec(`insert into doc_source_put(doc_id, source, seq, kolab_id, hash, put_by) values ('d1', 'ticket', 1, 'anns', 'h', 'ann')`))).toMatch(/doc_source_put_pkey/);
    expect(await rejection(db.exec(`insert into doc_source_put(doc_id, source, seq, kolab_id, hash, put_by) values ('d1', 'none', 1, 'anns', 'h', 'ann')`))).toMatch(/doc_source_put_doc_id_source_fkey/);
    // Evidence: some words of a source there is, for a statement there is, from a version there is until a later one.
    const evidence = (o: { st?: string; from?: number; n?: number; to?: number | null; source?: string; exact?: string } = {}) =>
      db.exec(`insert into doc_evidence(doc_id, statement_id, from_seq, n, to_seq, kolab_id, source, exact) values ('d1', '${o.st ?? 'R1'}', ${o.from ?? 1}, ${o.n ?? 0}, ${o.to ?? 'null'}, 'anns', '${o.source ?? 'ticket'}', '${o.exact ?? 'CSV'}')`);
    await evidence();
    expect((await db.query(`select to_seq, prefix, suffix from doc_evidence`)).rows).toStrictEqual([{ to_seq: null, prefix: '', suffix: '' }]);
    expect(await rejection(evidence())).toMatch(/doc_evidence_pkey/);
    expect(await rejection(evidence({ n: -1 }))).toMatch(/doc_evidence_n_check/);
    expect(await rejection(evidence({ n: 1, exact: ' ' }))).toMatch(/doc_evidence_exact_check/);
    expect(await rejection(evidence({ n: 1, to: 1 }))).toMatch(/doc_evidence_span_check/);
    expect(await rejection(evidence({ n: 1, st: 'R9' }))).toMatch(/doc_evidence_doc_id_statement_id_fkey/);
    expect(await rejection(evidence({ n: 1, from: 9 }))).toMatch(/doc_evidence_doc_id_from_seq_fkey/);
    expect(await rejection(evidence({ n: 1, to: 9 }))).toMatch(/doc_evidence_doc_id_to_seq_fkey/);
    expect(await rejection(evidence({ n: 1, source: 'none' }))).toMatch(/doc_evidence_doc_id_source_fkey/);
    await evidence({ n: 1, to: 2 });
    // A suspect: a statement there is, in a source there is, once.
    const suspect = (st = 'R1', src = 'ticket') => db.exec(`insert into doc_suspect(doc_id, statement_id, source, kolab_id, since) values ('d1', '${st}', '${src}', 'anns', 1)`);
    await suspect();
    expect(await rejection(suspect())).toMatch(/doc_suspect_pkey/);
    expect(await rejection(suspect('R9'))).toMatch(/doc_suspect_doc_id_statement_id_fkey/);
    expect(await rejection(suspect('R1', 'none'))).toMatch(/doc_suspect_doc_id_source_fkey/);
    // Only Kolab's own writes reach them: a session's role holds nothing there.
    for (const t of ['doc_source', 'doc_source_put', 'doc_evidence', 'doc_suspect']) {
      expect((await db.query(`select grantee, privilege_type from information_schema.role_table_grants where table_name = '${t}' and grantee like 'kj_%' order by 1, 2`)).rows)
        .toStrictEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((privilege_type) => ({ grantee: 'kj_system', privilege_type })));
    }
  });
});

test('a database at 0066 reaches 0067: a channel message may have no sender, #kolab may be made by no one, and a person has delegates; nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'kolab_speaks');
  expect(MIGRATIONS[at].version).toBe(67);
  await withDb(async (db) => {
    await migrate(db);
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, owner_id, created_by) values ('ann-claude', 'ann-claude', 'agent', 'ann', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    const general = (await db.query<{ id: string }>(`select id from channel where kolab_id = 'anns' and name = 'general'`)).rows[0].id;
    await db.exec(`insert into channel_message(id, kolab_id, channel_id, sent_by, body, agent_run) values ('m1', 'anns', '${general}', 'ann', 'Hello.', 0)`);
    const before = (await db.query(`select * from channel_message`)).rows;
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    // Before it: every message has a sender, and only `general` is made by no one.
    expect(await rejection(db.exec(`insert into channel_message(id, kolab_id, channel_id, sent_by, body, agent_run) values ('m2', 'anns', '${general}', null, 'Marked.', 0)`))).toMatch(/sent_by/);
    expect(await rejection(db.exec(`insert into channel(id, kolab_id, name, made_by) values ('c2', 'anns', 'kolab', null)`))).toMatch(/channel_made_by/);
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    expect((await db.query(`select * from channel_message`)).rows).toStrictEqual(before);
    // After it: #kolab by no one, and no other; a message from no member.
    await db.exec(`insert into channel(id, kolab_id, name, made_by) values ('c2', 'anns', 'kolab', null)`);
    expect(await rejection(db.exec(`insert into channel(id, kolab_id, name, made_by) values ('c3', 'anns', 'random', null)`))).toMatch(/channel_made_by/);
    await db.exec(`insert into channel_message(id, kolab_id, channel_id, sent_by, body, agent_run, caused_by) values ('m2', 'anns', 'c2', null, 'Marked.', 0, 'ann')`);
    // Only Kolab's own message says who caused it.
    expect(await rejection(db.exec(`insert into channel_message(id, kolab_id, channel_id, sent_by, body, agent_run, caused_by) values ('m3', 'anns', 'c2', 'ann', 'Hi.', 0, 'ann')`))).toMatch(/channel_message_caused_by/);
    // A delegate: one agent for each of a person's tasks in a kolab, of the tasks there are.
    const delegate = (task: string, agent = 'ann-claude') => db.exec(`insert into doc_delegate(kolab_id, person, task, agent, set_by) values ('anns', 'ann', '${task}', '${agent}', 'ann')`);
    await delegate('reconcile');
    await delegate('analyse');
    expect(await rejection(delegate('reconcile'))).toMatch(/doc_delegate_pkey/);
    expect(await rejection(delegate('review'))).toMatch(/doc_delegate_task_check/);
    await db.exec(`delete from doc_delegate where task = 'analyse'`);
    expect(await rejection(delegate('analyse', 'nobody'))).toMatch(/doc_delegate_agent_fkey/);
    // Only Kolab's own writes reach it: a session's role holds nothing there.
    expect((await db.query(`select grantee, privilege_type from information_schema.role_table_grants where table_name = 'doc_delegate' and grantee like 'kj_%' order by 1, 2`)).rows)
      .toStrictEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((privilege_type) => ({ grantee: 'kj_system', privilege_type })));
  });
});

test('a database at 0065 reaches 0066: docs, statements, links and marks, seven new tables, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'docs');
  expect(MIGRATIONS[at].version).toBe(66);
  await withDb(async (db) => {
    await migrate(db);
    await db.exec(UNDO_0068);
    await db.exec(UNDO_0067);
    await db.exec(UNDO_0066);
    expect(await schemaOf(db)).toStrictEqual(await withDb(async (fresh) => { await migrate(fresh, { migrations: MIGRATIONS.slice(0, at) }); return schemaOf(fresh); }));
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    await db.exec(`insert into account(id, kind, name, created_by) values ('ann', 'user', 'ann', 'ann')`);
    await db.exec(`insert into actor(id, name, kind, created_by) values ('ann', 'ann', 'person', 'ann')`);
    await db.exec(`insert into kolab(id, owner_id, title, visibility, created_by) values ('anns', 'ann', 'anns', 'private', 'ann')`);
    const doc = (id: string, name: string) => db.exec(`insert into doc(id, kolab_id, name, owner, made_by) values ('${id}', 'anns', '${name}', 'ann', 'ann')`);
    await doc('d1', 'export');
    expect((await db.query(`select seq, placed_seq from doc`)).rows).toStrictEqual([{ seq: 0, placed_seq: 0 }]);
    // A name is one doc's in its kolab, and holds nothing an address couldn't.
    expect(await rejection(doc('d2', 'export'))).toMatch(/doc_kolab_name_key/);
    for (const bad of ['a b', 'a/b', 'a#b', 'a@b', 'a~b', '', 'x'.repeat(101), 'kj:export']) expect(await rejection(doc('d3', bad))).toMatch(/doc_name_check/);
    await db.exec(`insert into doc_version(doc_id, seq, kolab_id, by) values ('d1', 1, 'anns', 'ann')`);
    const statement = (id: string, extra = '', values = '') => db.exec(
      `insert into doc_statement(doc_id, id, kolab_id, seq, ord, text, fingerprint, tree_fingerprint${extra}) values ('d1', '${id}', 'anns', 1, 1, 'words', 'f', 'f'${values})`);
    await statement('R1');
    await statement('R2', ', parent_id', `, 'R1'`);
    // An id is one statement's in its doc; a statement is in a version that exists, under a statement that does, never itself.
    expect(await rejection(statement('R1'))).toMatch(/doc_statement_pkey/);
    expect(await rejection(statement('a b'))).toMatch(/doc_statement_id_check/);
    expect(await rejection(statement('a~b'))).toMatch(/doc_statement_id_check/);
    expect(await rejection(statement('R3', ', parent_id', `, 'R9'`))).toMatch(/doc_statement_doc_id_parent_id_fkey/);
    expect(await rejection(statement('R3', ', parent_id', `, 'R3'`))).toMatch(/doc_statement_not_own_parent/);
    expect(await rejection(statement('R3', ', became', `, '{R1}'`))).toMatch(/doc_statement_became/);
    expect(await rejection(db.exec(`update doc_statement set seq = 2 where id = 'R1'`))).toMatch(/doc_statement_doc_id_seq_fkey/);
    expect(await rejection(db.exec(`update doc_statement set text = '' where id = 'R1'`))).toMatch(/doc_statement_text_check/);
    const link = (id: string, cols: string, values: string) => db.exec(
      `insert into doc_link(id, kolab_id, target_doc, target_statement, pinned_fingerprint, pinned_seq, pinned_by, made_by, ${cols}) values ('${id}', 'anns', 'd1', 'R1', 'f', 1, 'ann', 'ann', ${values})`);
    await link('l1', 'ref', `'pr 1'`);
    await link('l2', 'holder_doc, holder_statement', `'d1', 'R2'`);
    // One link from a member's reference to a statement, and one from a statement; a holder is one or the other; nothing relies on itself.
    expect(await rejection(link('l3', 'ref', `'pr 1'`))).toMatch(/doc_link_ref/);
    expect(await rejection(link('l3', 'holder_doc, holder_statement', `'d1', 'R2'`))).toMatch(/doc_link_statement/);
    expect(await rejection(link('l3', 'holder_doc, holder_statement, ref', `'d1', 'R2', 'pr 2'`))).toMatch(/doc_link_holder/);
    expect(await rejection(link('l3', 'note', `'neither'`))).toMatch(/doc_link_holder/);
    expect(await rejection(link('l3', 'holder_doc, holder_statement', `'d1', 'R1'`))).toMatch(/doc_link_not_itself/);
    expect(await rejection(link('l3', 'ref', `'${'x'.repeat(301)}'`))).toMatch(/doc_link_ref_check/);
    const mark = (id: string, reason = 'changed', extra = '', values = '') => db.exec(`insert into doc_mark(id, kolab_id, link_id, reason, seq${extra}) values ('${id}', 'anns', 'l1', '${reason}', 1${values})`);
    await mark('m1');
    // At most one open mark for a link; a settled one says how.
    expect(await rejection(mark('m2'))).toMatch(/doc_mark_open/);
    expect(await rejection(mark('m2', 'stale'))).toMatch(/doc_mark_reason_check/);
    expect(await rejection(mark('m2', 'changed', ', settled_at', ', now()'))).toMatch(/doc_mark_settled/);
    await db.exec(`update doc_mark set settled_at = now(), settled_how = 'restored' where id = 'm1'`);
    await mark('m2', 'retired');
    // A link removed takes its marks.
    await db.exec(`delete from doc_link where id = 'l1'`);
    expect((await db.query(`select id from doc_mark`)).rows).toStrictEqual([]);
    // A removal names the statement relied on, who removed it, and a holder whole or not at all.
    const removal = (id: string, cols = '', values = '') => db.exec(`insert into doc_link_removal(id, kolab_id, target_doc, target_statement, removed_by${cols}) values ('${id}', 'anns', 'd1', 'R1', 'ann'${values})`);
    await removal('l1');
    expect(await rejection(removal('l1'))).toMatch(/doc_link_removal_pkey/);
    expect(await rejection(removal('l9', ', holder_doc', `, 'd1'`))).toMatch(/doc_link_removal_holder/);
    expect(await rejection(db.exec(`insert into doc_link_removal(id, kolab_id, target_doc, target_statement, removed_by) values ('l9', 'anns', 'd1', 'R9', 'ann')`))).toMatch(/doc_link_removal_target_doc_target_statement_fkey/);
    // No session's role reads or writes any of it: Kolab does, as kj_system.
    for (const t of ['doc', 'doc_version', 'doc_statement', 'doc_statement_rev', 'doc_link', 'doc_mark', 'doc_link_removal']) {
      expect((await db.query<{ agent: boolean; system: boolean }>(
        `select has_table_privilege('kj_agent', $1, 'select') as agent, has_table_privilege('kj_system', $1, 'select, insert, update, delete') as system`, [t])).rows[0]).toStrictEqual({ agent: false, system: true });
    }
    // An archived kolab's docs change no more.
    await db.exec(`update kolab set archived_at = now() where id = 'anns'`);
    expect(await rejection(db.exec(`update doc set title = 'x'`))).toMatch(/archived/);
    expect(await rejection(db.exec(`delete from doc_link`))).toMatch(/archived/);
  });
});

test('a database at 0064 reaches 0065: a layer for each team over instructions, profiles and memory, what is there now is the base, and erasing a kolab removes its layer', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'agent_config_layers');
  expect(MIGRATIONS[at].version).toBe(65);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
    // But the column 0067 adds since, null in each: who caused a message of Kolab's own.
    expect([(await db.query(`select * from message order by id`)).rows, (await db.query(`select * from channel_message order by id`)).rows])
      .toStrictEqual([before[0], before[1].map((m) => ({ ...(m as object), caused_by: null }))]);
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    // No session's role reads it: Kolab does, as kj_system.
    expect((await db.query<{ agent: boolean; system: boolean }>(`select has_table_privilege('kj_agent', 'agent_question', 'select') as agent, has_table_privilege('kj_system', 'agent_question', 'select, insert, update, delete') as system`)).rows[0]).toStrictEqual({ agent: false, system: true });
  });
});

test('a database at 0061 reaches 0062: instructions, profiles and memory, four new tables a person\'s alone, and nothing that exists changes', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'agent_config');
  expect(MIGRATIONS[at].version).toBe(62);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    // No session's role reads them: Kolab does, as kj_system.
    for (const t of ['agent_profile', 'agent_profile_version', 'agent_note', 'agent_note_version']) {
      expect((await db.query<{ agent: boolean; system: boolean }>(`select has_table_privilege('kj_agent', '${t}', 'select') as agent, has_table_privilege('kj_system', '${t}', 'select, insert, update, delete') as system`)).rows[0]).toStrictEqual({ agent: false, system: true });
    }
  });
});

test('a database at 0060 reaches 0061: a sign-in may wait for its person to choose a username, keeping the provider\'s id for them, never beside a person', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'oauth_request_username');
  expect(MIGRATIONS[at].version).toBe(61);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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

test('a database at 0057 reaches 0058: push devices and notification prefs, a person\'s alone, and push jobs that name no version beside the jobs that do', async () => {
  const at = MIGRATIONS.findIndex((x) => x.name === 'push_device');
  expect(MIGRATIONS[at].version).toBe(58);
  await withDb(async (db) => {
    await migrate(db);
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
    expect(await migrate(db)).toStrictEqual({ baselined: false, applied: [58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68] });
    expect(await schemaOf(db)).toStrictEqual(await currentSchema());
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
    // A push job names its kolab and no version; every other kind still needs one.
    await db.exec(`insert into outbox(id, kind, version_id, kolab_id, payload) values ('o1', 'push', null, 'anns', '{"message": "m1"}')`);
    expect((await db.query(`select kolab_id from outbox where id = 'o1'`)).rows).toStrictEqual([{ kolab_id: 'anns' }]);
    expect(await rejection(db.exec(`insert into outbox(id, kind, version_id, kolab_id) values ('o2', 'rebase', null, 'anns')`))).toMatch(/outbox_version/);
    // An archived kolab's prefs don't change; a device names no kolab, and goes on.
    await db.exec(`update kolab set archived_at = now() where id = 'anns'`);
    expect(await rejection(db.exec(`update notification_pref set level = 'none'`))).toMatch(/archived/);
    await device('ann', 'ExponentPushToken[late]');
    // The audit log takes push_device.unregistered.
    await db.exec(`insert into audit_event(action, kolab_id, subject, detail, done_by) values ('push_device.unregistered', 'anns', 'ann', '{"platform": "ios"}', 'ann')`);
  });
});

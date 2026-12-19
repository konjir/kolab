import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { MIGRATIONS } from '@konjir/db';
import { ADMIN_DOER, type AccessLevel, type ArchiveTarget, type Doer, type OrgRole, type Visibility } from '@konjir/types';
import { APP_REDIRECT_URI, Konnect } from './konnect.js';

/**
 * konnect as tests drive it. konnect itself makes every write name who made it, with no default
 * (W2.20, D70), so a caller that forgets is refused. A test is not such a caller: here, a write
 * that names no one is made as the admin token, ADMIN_DOER, as an admin's MCP verb makes it; and
 * a session a test ends signs itself out.
 * Each says so explicitly below. A test of who is recorded passes `by` as the real caller would.
 */
export class TestKonnect extends Konnect {
  static override async open(opts: Parameters<typeof Konnect.open>[0] = {}): Promise<TestKonnect> {
    return asTestKonnect(await Konnect.open(opts));
  }
  override retryOutboxJob(id: string, opts: { by?: Doer } = {}) { return super.retryOutboxJob(id, { by: opts.by ?? ADMIN_DOER }); }
  override addActor(id: string, opts: { name?: string; owner?: string; by?: Doer } = {}) { return super.addActor(id, { ...opts, by: opts.by ?? ADMIN_DOER }); }
  override openSession(actorId: string, opts: { team?: string; by?: Doer } = {}) { return super.openSession(actorId, { ...opts, by: opts.by ?? ADMIN_DOER }); }
  override endSession(which: string | { key: string } | { actor: string }, opts: { by?: Doer } | { signingOut: true } = {}) {
    return super.endSession(which, 'by' in opts && opts.by !== undefined ? { by: opts.by } : { signingOut: true });
  }
  override endSessions(which: string | { key: string } | { actor: string }, opts: { by?: Doer } | { signingOut: true } = {}) {
    return super.endSessions(which, 'by' in opts && opts.by !== undefined ? { by: opts.by } : { signingOut: true });
  }
  override linkIdentity(actorId: string, who: { provider: string; subject: string; login?: string }, opts: { by?: Doer } = {}) { return super.linkIdentity(actorId, who, { by: opts.by ?? ADMIN_DOER }); }
  override addOrganization(id: string, opts: { name?: string; by?: Doer } = {}) { return super.addOrganization(id, { ...opts, by: opts.by ?? ADMIN_DOER }); }
  override createTeam(name: string, opts: { owner: string; title?: string; visibility?: Visibility; base?: AccessLevel; by?: Doer }) { return super.createTeam(name, { ...opts, by: opts.by ?? ADMIN_DOER }); }
  override addMember(org: string, user: string, role: OrgRole = 'member', opts: { by?: Doer } = {}) { return super.addMember(org, user, role, { by: opts.by ?? ADMIN_DOER }); }
  override removeMember(org: string, user: string, opts: { by?: Doer } = {}) { return super.removeMember(org, user, { by: opts.by ?? ADMIN_DOER }); }
  override addOrgTeam(org: string, name: string, opts: { parent?: string; by?: Doer } = {}) { return super.addOrgTeam(org, name, { ...opts, by: opts.by ?? ADMIN_DOER }); }
  override addOrgTeamMember(team: string, user: string, opts: { by?: Doer } = {}) { return super.addOrgTeamMember(team, user, { by: opts.by ?? ADMIN_DOER }); }
  override removeOrgTeamMember(team: string, user: string, opts: { by?: Doer } = {}) { return super.removeOrgTeamMember(team, user, { by: opts.by ?? ADMIN_DOER }); }
  override grant(team: string, to: string, level: AccessLevel, opts: { by?: Doer } = {}) { return super.grant(team, to, level, { by: opts.by ?? ADMIN_DOER }); }
  override revoke(team: string, to: string, opts: { by?: Doer } = {}) { return super.revoke(team, to, { by: opts.by ?? ADMIN_DOER }); }
  override archive(target: ArchiveTarget, opts: { by?: Doer; breakGlass?: boolean } = {}) { return super.archive(target, { ...opts, by: opts.by ?? ADMIN_DOER }); }
  override makeAdmin(actor: string, opts: { by?: Doer } = {}) { return super.makeAdmin(actor, { by: opts.by ?? ADMIN_DOER }); }
  override removeAdmin(actor: string, opts: { by?: Doer; breakGlass?: boolean } = {}) { return super.removeAdmin(actor, { by: opts.by ?? ADMIN_DOER, breakGlass: opts.breakGlass ?? true }); }
  override unarchive(target: ArchiveTarget, opts: { by?: Doer } = {}) { return super.unarchive(target, { by: opts.by ?? ADMIN_DOER }); }
}

/** `team`, made a TestKonnect: what Konnect.open made, with TestKonnect's defaults. */
export function asTestKonnect(konnect: Konnect): TestKonnect {
  return Object.setPrototypeOf(konnect, TestKonnect.prototype) as TestKonnect;
}

/**
 * Set by jest.global-setup.js when the suite runs on Postgres (KONJIR_TEST_POSTGRES=1), or
 * by hand to point at a server you run. Each test then gets a database of its own on it.
 */
const POSTGRES = process.env.KONJIR_TEST_DATABASE_URL;
/**
 * Set by jest.global-setup.js; jest.global-teardown.js drops this run's databases by it.
 * Without it (a test run some other way), closeOpened drops each file's databases itself.
 */
const RUN = process.env.KONJIR_TEST_RUN;

const closers: (() => Promise<unknown>)[] = [];
const opened: Konnect[] = [];
const dirs: string[] = [];
const adhoc: string[] = [];

export type Store = { dataDir?: string; databaseUrl?: string };

/** An empty store that lasts until the test file ends: in memory on PGlite, a fresh database on Postgres. */
export async function testStore(): Promise<Store> {
  return POSTGRES ? { databaseUrl: await freshDatabase() } : {};
}

/** An empty store that survives closing and reopening konnect: a fresh directory on PGlite. */
export async function persistentStore(): Promise<Store> {
  if (POSTGRES) return { databaseUrl: await freshDatabase() };
  const dataDir = mkdtempSync(join(tmpdir(), 'konjir-'));
  dirs.push(dataDir);
  return { dataDir };
}

async function freshDatabase() {
  const name = `kj_test_${RUN ?? 'adhoc'}_${randomBytes(6).toString('hex')}`;
  await onServer(`create database ${name}`);
  if (!RUN) adhoc.push(name);
  const url = new URL(POSTGRES!);
  url.pathname = `/${name}`;
  return url.toString();
}

async function onServer(sql: string) {
  const client = new pg.Client({ connectionString: POSTGRES });
  await client.connect();
  try { await client.query(sql); } finally { await client.end(); }
}

/** How many statements every konnect openKonnect opened has run: statements reads it. */
let counted = 0;

/**
 * How many statements the konnects a test opened (openKonnect) ran on their databases while `fn`
 * did: queries and execs, in transactions or not, but not a transaction's begin and commit. For
 * the statement budgets (docs/plans/konnect-streamline.md, 1.9): a test that fails when one is
 * passed. Whatever else runs meanwhile (an outbox worker, a sweep) is counted too, so a budget's
 * test runs with neither.
 */
export async function statements(fn: () => Promise<unknown>): Promise<number> {
  const before = counted;
  await fn();
  return counted - before;
}

/**
 * Opens a server for a test. `closeOpened` closes the ones a test opened after it, and every one
 * after the file. Its outbox worker isn't started: a test drains the outbox (drainOutbox) or
 * starts the worker as it needs.
 */
export async function openKonnect(options: Parameters<typeof Konnect.open>[0] & { appDevSchemes?: boolean; selfRegistration?: boolean } = {}): Promise<TestKonnect> {
  const { appDevSchemes, selfRegistration, onStatement, ...rest } = options;
  const store = rest.dataDir || rest.databaseUrl ? {} : await testStore();
  const konnect = await TestKonnect.open({ ...rest, ...store, onStatement: (sql) => { counted += 1; onStatement?.(sql); } });
  // konnect's development builds' schemes are redirect URIs in tests, as in local-konnect (KONJIR_APP_DEV_SCHEMES=on); never in production.
  konnect.appRedirects.devSchemes = appDevSchemes ?? true;
  // Anyone signs up and makes teams, as before konnect was by invitation, unless a test says not:
  // most tests make their people that way. Never so outside tests.
  konnect.selfRegistration.open = selfRegistration ?? true;
  opened.push(konnect);
  return konnect;
}

/**
 * Closes `things` when the test that registered them ends (or the file, if registered outside a
 * test; markOpened), before the servers and databases: servers, clients,
 * child processes, anything that holds a server or a connection to a database. Everything
 * registered closes in the reverse of the order it was registered, so a client registered after
 * its server closes first. A test may close something itself as well; its `close` must then
 * do nothing the second time.
 */
export function closeAtEnd(...things: { close(): Promise<unknown> }[]) {
  for (const it of things) closers.push(() => it.close());
}

/** How much a file had opened at some moment (markOpened), so closeOpened can close only what came after. */
export interface OpenedMark { closers: number; opened: number; dirs: number; adhoc: number }
const NOTHING_OPENED: OpenedMark = { closers: 0, opened: 0, dirs: 0, adhoc: 0 };

/**
 * What the file has opened so far. jest.setup.js marks it before each test and, after the test,
 * closes only what the test opened (closeOpened(mark)): each test's servers (PGlite instances,
 * hundreds of megabytes each), servers and clients go when it ends, not when the file does, so a
 * file holds one test's at a time. What a file opens outside a test (at its top level, or in a
 * beforeAll) stays until the file ends.
 */
export function markOpened(): OpenedMark {
  return { closers: closers.length, opened: opened.length, dirs: dirs.length, adhoc: adhoc.length };
}

/**
 * Tears down what a test file opened (with `since`, only what it opened after that mark), in order: what it registered with `closeAtEnd` (its servers
 * and clients), then the servers `openKonnect` opened, then their databases (PGlite data directories,
 * and Postgres databases made without a run name). jest.setup.js runs it after each test, from the
 * mark it took before it, and after each file, as the file's only teardown, so no server is left
 * holding a server or a connection to a database that is going away. Each step runs even if an earlier one fails, and then the failures are thrown,
 * so a teardown error fails the file instead of hiding.
 *
 * The run's Postgres databases stay until jest.global-teardown.js drops them.
 */
export async function closeOpened(since: OpenedMark = NOTHING_OPENED) {
  const errors: unknown[] = [];
  const attempt = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { errors.push(e); } };
  for (const close of closers.splice(since.closers).reverse()) await attempt(close);
  for (const konnect of opened.splice(since.opened)) await attempt(() => konnect.close());
  for (const dir of dirs.splice(since.dirs)) await attempt(async () => rmSync(dir, { recursive: true, force: true }));
  for (const name of adhoc.splice(since.adhoc)) await attempt(() => onServer(`drop database if exists ${name} with (force)`));
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `${errors.length} teardown steps failed`);
}

/**
 * Signs `person` in through konnect's own app, straight through the engine, as its phone does over
 * HTTP: a client whose one redirect URI is the app's production one, APP_REDIRECT_URI (a new one each time, as each install
 * registers its own, unless `client` names one; `redirectUri` gives another of the app's, such as the browser's), a `choose:kolab` sign-in, the person identified,
 * consent to `team`, and the code exchanged. Its grant is the app's, which the app-only verbs
 * (switchTeam, registerPushDevice and the like) take.
 */
export async function appSignIn(konnect: Konnect, person: string, k: string, opts: { client?: string; redirectUri?: string } = {}) {
  const redirectUri = opts.redirectUri ?? APP_REDIRECT_URI;
  const client = opts.client ?? (await konnect.registerClient({ name: 'konnect', redirectUris: [redirectUri] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'konjir choose:kolab' });
  const { csrf } = await konnect.identifyAuthorization(binding, state, person);
  const { code } = await konnect.consentPerson(binding, csrf, { team: k });
  const t = await konnect.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier });
  return { access: t.accessToken, refresh: t.refreshToken, client, session: t.session };
}

/** The team tests work in, owned by the organization `test-org`. */
export const TEST_TEAM = 'test';

/**
 * Adds each person, with Write on the test team, which is made (owned by the organization
 * `test-org`) the first time. With `owner`, each is an agent of that account instead, granted
 * Write too. With `level`, another level of access than Write.
 */
export async function people(konnect: Konnect, ids: string | string[], opts: { owner?: string; level?: AccessLevel } = {}) {
  if (!(await konnect.listTeams()).some((k) => k.id === TEST_TEAM)) {
    await konnect.addOrganization('test-org', { by: ADMIN_DOER });
    await konnect.createTeam(TEST_TEAM, { owner: 'test-org', by: ADMIN_DOER });
  }
  for (const id of [ids].flat()) {
    await konnect.addActor(id, { owner: opts.owner, by: ADMIN_DOER });
    await konnect.grant(TEST_TEAM, id, opts.level ?? 'write', { by: ADMIN_DOER });
  }
}

/**
 * The test team with three people: Alice and Bob, who write, and Carol, who only reads; Alice's
 * and Bob's sessions.
 */
export async function setup() {
  const konnect = await openKonnect();
  await people(konnect, ['alice', 'bob']);
  await people(konnect, 'carol', { level: 'read' });
  const aliceSession = await konnect.openSession('alice', { by: ADMIN_DOER });
  const bobSession = await konnect.openSession('bob', { by: ADMIN_DOER });
  return { konnect, aliceSession, bobSession };
}

/**
 * What a promise rejected with, as `String(error)`: the error's name and message, which is
 * what a pattern matched against under node:assert. Jest's `toThrow(pattern)` sees only the
 * message, and some patterns name the error class.
 */
export async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return String(error);
  }
  throw new Error('expected the promise to reject, but it resolved');
}

/** What a function threw, as `String(error)`; see `rejection`. */
export function thrown(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return String(error);
  }
  throw new Error('expected the function to throw, but it returned');
}

/**
 * A trigger function as the newest migration before `before` made it, from that migration's own
 * text, as create or replace: so an undo puts back exactly what was there.
 */
export function definitionBefore(name: string, before: number): string {
  const pattern = new RegExp(`create (?:or replace )?function ${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`, 'g');
  const m = MIGRATIONS.filter((x) => x.version < before).reverse().map((x) => [...x.sql.matchAll(pattern)].at(-1)?.[0]).find(Boolean);
  if (!m) throw new Error(`no migration before ${before} makes ${name}`);
  return m.replace(/^create (?:or replace )?function/, 'create or replace function');
}

/** The functions 0060 makes again, to let a re-key through: each put back as it was. */
const REKEYED_FUNCTIONS = ['kj_message_fixed', 'kj_channel_fixed', 'kj_audit_event_fixed', 'kj_archive_event_fixed', 'kj_work_event_fixed',
  'kj_evidence_fixed', 'kj_repository_fixed', 'kj_job_fixed', 'kj_case_fixed', 'kj_actor_frozen', 'kj_kolab_writable', 'kj_admin_audited'];

/**
 * Undoes migration 0060's schema on a database at 0060, to 0059's exactly (migrations.test.ts checks
 * it): for a test of 0060 itself, and for one that rewinds a database to an older release and
 * migrates it again. It changes no row: forgetting that 0060 ran
 * (its kj_migration row) is the caller's, so no write but konnect's own is outside konnect.ts
 * (write-actors.test.ts).
 */
export const UNDO_0060_SCHEMA = String.raw`do $$
  declare t text;
  begin
    for t in select distinct x.tbl from kj_actor_columns() x loop execute format('drop trigger actor_named on %I', t); end loop;
    for t in select distinct c.relname::text from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'kolab_rekeyed' loop
      execute format('drop trigger kolab_rekeyed on %I', t);
    end loop;
  end
  $$;
  drop function kj_actor_named();
  drop function kj_kolab_rekeyed();
  drop trigger account_deleted_kept on account;
  drop function kj_account_deleted_kept();
  drop trigger actor_deleted_kept on actor;
  drop function kj_actor_deleted_kept();
  drop trigger account_name_free on account;
  drop trigger actor_name_free on actor;
  drop function kj_name_free();
  drop function kj_name_retired(text);
  drop function kj_name_digest(text);
  drop table retired_name;
  drop function kj_retired_name_fixed();
create or replace function kj_identity_of_person() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if not exists (select 1 from public.actor a where a.id = new.actor_id and a.kind = 'person') then
    raise exception 'only a person has an identity; % is not one', new.actor_id using errcode = 'check_violation';
  end if;
  return new;
end
$$;
` + REKEYED_FUNCTIONS.map((f) => definitionBefore(f, 60)).join('\n') + String.raw`
  drop function kj_rekey_scrubs(text, jsonb, jsonb);
  drop function kj_rekey_only(text, jsonb, jsonb);
  drop function kj_rekeyed_to(jsonb, jsonb, jsonb);
  drop function kj_rekey_columns(text);
  drop function kj_names_actor(text, text, jsonb);
  drop function kj_audit_subject_is_actor(text);
  drop function kj_actor_columns();
  drop function kj_rekeying();
  drop function kj_actor_deleted(text);
  do $$
  declare c record;
  begin
    for c in select f.conrelid::regclass::text as tbl, f.conname, pg_get_constraintdef(f.oid) as def from pg_constraint f
              where f.contype = 'f' and f.confupdtype = 'c' and f.confrelid in ('public.actor'::regclass, 'public.account'::regclass) loop
      execute format('alter table %s drop constraint %I, add constraint %I %s', c.tbl, c.conname, c.conname, replace(c.def, ' ON UPDATE CASCADE', ''));
    end loop;
  end
  $$;
  alter table actor alter constraint actor_person_is_user not deferrable;
  alter table account drop constraint account_deleted_check;
  alter table account drop column deleted_at;
  alter table audit_event drop constraint audit_event_action_check;
  alter table audit_event add constraint audit_event_action_check check (action in
    ('grant.set', 'grant.removed', 'member.set', 'member.removed',
     'team_member.added', 'team_member.removed', 'outbox.retried',
     'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
     'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
     'host.ended', 'kolab.erased', 'push_device.unregistered'));`;

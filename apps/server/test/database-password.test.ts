// The database's password, read from its secret as connections open: RDS changes it while konnect runs.
import { afterEach, expect, jest, test } from '@jest/globals';
import { log } from '@konjir/log';
import { PASSWORD_KEPT_MS, databasePasswordFromEnv } from '../src/database-password.js';

afterEach(() => { jest.restoreAllMocks(); });

const env = { KONJIR_DATABASE_SECRET: ' rds!db-1 ', KONJIR_DATABASE_URL: 'postgres://konnect:st%40rt@db/konnect' };

test('without a secret named, there is none, and the URL\'s password is used', () => {
  expect(databasePasswordFromEnv({ KONJIR_DATABASE_URL: env.KONJIR_DATABASE_URL })).toBeUndefined();
  expect(databasePasswordFromEnv({ KONJIR_DATABASE_SECRET: ' ' })).toBeUndefined();
});

test('it is read again once the last read is old, and a burst of connections reads it once', async () => {
  let now = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  const read = jest.fn(async (_id: string) => JSON.stringify({ username: 'konnect', password: `p${read.mock.calls.length}` }));
  const password = databasePasswordFromEnv(env, read)!;
  expect(await Promise.all([password(), password(), password()])).toStrictEqual(['p1', 'p1', 'p1']);
  expect(read.mock.calls).toStrictEqual([['rds!db-1']]);
  now += PASSWORD_KEPT_MS;
  expect(await password()).toBe('p2');
});

test('a read that fails is logged without the secret, and the last password known is used', async () => {
  let now = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  const warn = jest.spyOn(log, 'warn').mockImplementation(() => undefined);
  const answers: (() => Promise<string | undefined>)[] = [
    async () => { throw new Error('unreachable'); }, async () => '{"password":"new"}', async () => 'hunter2 is not JSON', async () => undefined,
  ];
  const password = databasePasswordFromEnv(env, () => answers.shift()!())!;
  const got: string[] = [];
  for (let i = 0; i < 4; i++) { got.push(await password()); now += PASSWORD_KEPT_MS; }
  expect(got).toStrictEqual(['st@rt', 'new', 'new', 'new']);
  expect(warn).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/hunter2|st@rt|"new"/);
});

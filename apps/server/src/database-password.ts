import { log } from '@konjir/log';

/** How long a password read is used for the connections that open after it: a burst of them reads it once. */
export const PASSWORD_KEPT_MS = 10_000;

/** Reads a secret's text by its name or ARN. */
export type ReadSecret = (id: string) => Promise<string | undefined>;

const fromSecretsManager = (): ReadSecret => {
  let client: Promise<{ read: ReadSecret }> | undefined;
  const make = async () => {
    const sdk = await import('@aws-sdk/client-secrets-manager');
    // Bounded, so an unanswered read falls back to the password held well within the 10 s the listener gives a connection.
    const c = new sdk.SecretsManagerClient({ maxAttempts: 2, requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000, throwOnRequestTimeout: true } });
    return { read: async (id: string) => (await c.send(new sdk.GetSecretValueCommand({ SecretId: id }))).SecretString };
  };
  return async (id) => (await (client ??= make())).read(id);
};

/**
 * The database's password as each connection opens, from the Secrets Manager secret
 * KONJIR_DATABASE_SECRET names (its name or ARN; JSON with a `password`, as RDS keeps the one it
 * manages). RDS changes that password every 7 days while konnect runs, and the one the task was
 * started with is refused from then on. Undefined without the variable: the URL's password is used.
 *
 * One read serves the connections of the next PASSWORD_KEPT_MS. A read that fails is logged, never
 * with the secret, and the last password read, or the URL's, is tried.
 */
export function databasePasswordFromEnv(env: Record<string, string | undefined>, read: ReadSecret = fromSecretsManager()): (() => Promise<string>) | undefined {
  const id = env.KONJIR_DATABASE_SECRET?.trim();
  if (!id) return undefined;
  let last = passwordIn(env.KONJIR_DATABASE_URL);
  let kept: { at: number; password: Promise<string> } | undefined;
  const now = async () => {
    try {
      const password = (JSON.parse(await read(id) ?? '{}') as { password?: unknown }).password;
      if (typeof password !== 'string' || !password) throw new TypeError('the secret holds no password');
      last = password;
    } catch (e) {
      // The error's name alone: a JSON error quotes what it was given.
      log.warn('the database\'s password could not be read from its secret, so the last one known is tried', { event: 'database_secret_unread', error: (e as Error)?.name ?? 'Error' });
    }
    return last;
  };
  return () => {
    if (!kept || Date.now() - kept.at >= PASSWORD_KEPT_MS) kept = { at: Date.now(), password: now() };
    return kept.password;
  };
}

function passwordIn(url: string | undefined): string {
  try { return decodeURIComponent(new URL(url ?? '').password); } catch { return ''; }
}

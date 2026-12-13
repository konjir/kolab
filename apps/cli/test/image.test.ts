// Kolab's Docker image (deploy/image, docs/plans/konnect-pwa-self-hosting.md, part 5): the
// workspaces it builds (the CLI and server's, and konnect's and Kolab's apps, never www), the
// database URL its entry makes from RDS's secret in parts, and what the Dockerfile promises
// (non-root, one port, a health check, installs that run no package's scripts).
import { expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '../../..');
const IMAGE = resolve(ROOT, 'deploy/image');
type Parts = (env: Record<string, string | undefined>) => string | undefined;
const { databaseUrlFromParts } = await import(pathToFileURL(resolve(IMAGE, 'entrypoint.mjs')).href) as { databaseUrlFromParts: Parts };

test('the image builds the server and CLI\'s workspaces, and konnect\'s and Kolab\'s apps with their libraries: never www, nor konnect\'s CLI', () => {
  const ws = spawnSync(process.execPath, [resolve(ROOT, 'deploy/release/workspaces.mjs'), '@konjir/kolab', '@konjir/browser-konnect', '@konjir/browser-kolab'], { cwd: ROOT, encoding: 'utf8' });
  expect([ws.status, ws.stderr]).toStrictEqual([0, '']);
  const list = ws.stdout.trim().split('\n');
  expect(list).toEqual(expect.arrayContaining(['@konjir/kolab', '@konjir/server', '@konjir/engine', '@konjir/browser-konnect', '@konjir/browser-kolab', '@konjir/browser-ui', '@konjir/kolab-client']));
  expect(list).not.toContain('@konjir/browser-www');
  expect(list).not.toContain('@konjir/konnect');
  const dockerfile = readFileSync(resolve(IMAGE, 'Dockerfile'), 'utf8');
  expect(dockerfile).toContain('node deploy/release/workspaces.mjs @konjir/kolab @konjir/browser-konnect @konjir/browser-kolab');
});

test('the Dockerfile: installs run no package\'s scripts, the image runs as node on one port with a health check on /healthz, and Node is production\'s', () => {
  const dockerfile = readFileSync(resolve(IMAGE, 'Dockerfile'), 'utf8');
  const installs = dockerfile.split('\n').filter((l) => /\bnpm ci\b/.test(l));
  expect(installs.length).toBe(2);
  for (const l of installs) expect([l, /--ignore-scripts/.test(l)]).toStrictEqual([l, true]);
  expect(dockerfile).toMatch(/^USER node$/m);
  expect(dockerfile.match(/^EXPOSE .*/gm)).toStrictEqual(['EXPOSE 7420']);
  expect(dockerfile).toMatch(/^HEALTHCHECK [\s\S]*\/healthz/m);
  expect(dockerfile).toMatch(/KONJIR_LISTEN_HOST=0\.0\.0\.0 KONJIR_PORT=7420/);
  const tf = readFileSync(resolve(ROOT, 'deploy/terraform/modules/kolab/main.tf'), 'utf8');
  const production = /variable "node_version" \{[^}]*default\s*=\s*"([0-9.]+)"/.exec(tf)?.[1];
  expect(dockerfile).toContain(`ARG NODE_VERSION=${production}`);
});

test('the database in parts, as ECS gives RDS\'s secret: every character of the password encoded, TLS as asked; refused beside a URL or without its host, user and password', () => {
  expect(databaseUrlFromParts({})).toBeUndefined();
  expect(databaseUrlFromParts({ KONJIR_DATABASE_URL: 'postgres://x' })).toBeUndefined();
  const password = 'p@ss:w/rd?#%& ]';
  const url = databaseUrlFromParts({
    KONJIR_DATABASE_HOST: 'kolab-db.abc.us-east-1.rds.amazonaws.com', KONJIR_DATABASE_USER: 'kolab', KONJIR_DATABASE_PASSWORD: password,
    KONJIR_DATABASE_SSLMODE: 'verify-full', KONJIR_DATABASE_SSLROOTCERT: '/etc/ssl/certs/rds-global-bundle.pem',
  })!;
  expect(url).toBe(`postgres://kolab:${encodeURIComponent(password)}@kolab-db.abc.us-east-1.rds.amazonaws.com:5432/kolab?sslmode=verify-full&sslrootcert=%2Fetc%2Fssl%2Fcerts%2Frds-global-bundle.pem`);
  const u = new URL(url);
  expect([decodeURIComponent(u.password), u.hostname, u.port, u.pathname, u.searchParams.get('sslmode'), u.searchParams.get('sslrootcert')])
    .toStrictEqual([password, 'kolab-db.abc.us-east-1.rds.amazonaws.com', '5432', '/kolab', 'verify-full', '/etc/ssl/certs/rds-global-bundle.pem']);
  expect(databaseUrlFromParts({ KONJIR_DATABASE_HOST: 'db', KONJIR_DATABASE_PORT: '6543', KONJIR_DATABASE_NAME: 'k', KONJIR_DATABASE_USER: 'u', KONJIR_DATABASE_PASSWORD: 'p' })).toBe('postgres://u:p@db:6543/k');
  expect(() => databaseUrlFromParts({ KONJIR_DATABASE_URL: 'postgres://x', KONJIR_DATABASE_HOST: 'db' })).toThrow(/give the URL or its parts, not both/);
  expect(() => databaseUrlFromParts({ KONJIR_DATABASE_HOST: 'db', KONJIR_DATABASE_USER: 'u' })).toThrow('KONJIR_DATABASE_PASSWORD is unset');
  expect(() => databaseUrlFromParts({ KONJIR_DATABASE_HOST: 'db/x', KONJIR_DATABASE_USER: 'u', KONJIR_DATABASE_PASSWORD: 'p' })).toThrow(/is a host name/);
  expect(() => databaseUrlFromParts({ KONJIR_DATABASE_HOST: 'db', KONJIR_DATABASE_PORT: 'x', KONJIR_DATABASE_USER: 'u', KONJIR_DATABASE_PASSWORD: 'p' })).toThrow('KONJIR_DATABASE_PORT is a port number');
});

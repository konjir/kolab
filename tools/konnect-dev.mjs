#!/usr/bin/env node
/**
 * konnect on this machine for design work: `npm run dev:local`.
 *
 * - The local server (apps/server/scripts/konnect-local.ts) at http://127.0.0.1:7470: its database
 *   in memory, seeded with the teams hub, ops and den, and a stub sign-in that makes you Ann.
 * - konnect's app from `vite dev` at http://localhost:5173, with hot reload, its calls sent on to
 *   that server (apps/browser/konnect/vite.config.ts).
 *
 * Open http://localhost:5173 and sign in. A change to the app's source shows at once; a change to
 * the server's needs a restart, which seeds afresh. Ctrl-C stops both.
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = (name) => join(root, 'node_modules', '.bin', name);
const port = process.env.KONNECT_DEV_PORT ?? '7470';

const children = [
  spawn(bin('tsx'), ['--conditions=@konjir/source', 'apps/server/scripts/konnect-local.ts'], {
    cwd: root, stdio: 'inherit', env: { ...process.env, PORT: port, TSX_TSCONFIG_PATH: join(root, 'tsconfig.json') },
  }),
  spawn(bin('vite'), ['dev'], {
    cwd: join(root, 'apps/browser/konnect'), stdio: 'inherit',
    env: { ...process.env, KONNECT_DEV_SERVER: `http://127.0.0.1:${port}` },
  }),
];
const stop = () => { for (const c of children) if (c.exitCode === null) c.kill('SIGTERM'); };
for (const c of children) c.on('exit', (code) => { stop(); process.exitCode = code ?? 0; });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

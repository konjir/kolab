// konnect's server and one machine that hosts, for hosts.test.tsx: the server as the app's MCP
// client sees it, and behind it the machine, which is the command line's own code. It opens what
// was sealed with apps/konnect/src/seal.ts and reads it with host-ask.ts's readHello, readStart and
// readStop, as cmd-host.ts serves a request, and answers sealed.
//
// The command line's modules are Node's, and the app's own TypeScript settings know nothing of
// Node: they are required here, and typed by what this file uses of them.

/** apps/konnect/src/seal.ts, as much of it as the tests use. */
export interface CliSeal {
  CODE: RegExp; SEALED: RegExp; FINGERPRINT: RegExp;
  newCode(): string; readCode(given: string): string | undefined;
  keyOf(code: string, team: string, host: string): Uint8Array & { toString(encoding: 'hex'): string };
  fingerprint(key: Uint8Array, team: string, host: string): string;
  seal(key: Uint8Array, text: string, bound: string): string;
  unseal(key: Uint8Array, sealed: string, bound: string): string;
}
/** apps/konnect/src/host-ask.ts's readers, which a machine that hosts reads a request with. */
interface CliReads {
  requestBound(kind: string, team: string, host: string): string;
  answerBound(team: string, host: string, id: string): string;
  readHello(text: string): { id: string };
  readStart(text: string): Record<string, unknown>;
  readStop(text: string): Record<string, unknown>;
}
/* eslint-disable @typescript-eslint/no-require-imports */
export const cliSeal = require('../../konnect/src/seal') as CliSeal;
const reads = require('../../konnect/src/host-ask') as CliReads;
/* eslint-enable @typescript-eslint/no-require-imports */
const cli = cliSeal;
const randomBytes = (n: number) => ({ toString: (_: 'hex') => Array.from({ length: n }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('') });

export const TEAM = 'hub', HOST = 'desktop';

/** What the machine does with the next start it opens. */
export type Does = 'start' | 'needs_login' | 'older' | 'fail' | 'unpaired' | 'forged' | 'never' | 'silent';
export const mockState = {
  tools: [] as string[],
  code: '', publishes: '', serving: true, running: [] as string[], agents: ['helper'],
  does: 'start' as Does, allowance: 'edits' as string,
  /** Whether the server lists the machine at all, and what else it lists, whatever that is. */
  listed: true, others: [] as unknown[],
  /** The profile of the agent's own name, helper, when the person has one. */
  own: undefined as { act_for: string; wake_on: string[] } | undefined,
  /** Every request the machine opened and read, as the command line's own readers gave it. */
  opened: [] as { kind: string; read: Record<string, unknown> }[],
  /** Sealed bodies as they passed through the server. */
  bodies: [] as string[],
  words: new Set<string>(), requests: new Map<string, { state: string; ok?: boolean; result?: string }>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
};
const mockRefuse = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });


export const mockHostServer = {
    close: async () => undefined,
    listTools: async () => ({ tools: mockState.tools.map((name) => ({ name, inputSchema: { properties: {} } })) }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      const s = mockState;
      s.calls.push({ name, args });
      const ok = (structuredContent: unknown) => ({ structuredContent });
      switch (name) {
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: TEAM, role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_list_members': return ok({ members: [{ actor: 'ann', kind: 'person', owner: null, here: true, you: true }, { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper', here: false }] });
        case 'konjir_list_profiles': return ok({ profiles: [{ name: 'reviewer', purpose: 'Reviews pull requests', act_for: 'me', directed_by: [], wake_on: ['reviews'], permissions: null, version: 1, updated_by: 'ann', updated_at: '2026-12-10T10:00:00Z', instructions_chars: 4, notes: 0 }] });
        case 'konjir_read_agent_config': {
          if (s.own && args.profile === 'helper') return ok({ owner: 'ann', instructions: { text: '', version: 0 }, profile: { name: 'helper', purpose: '', instructions: '', act_for: s.own.act_for, directed_by: [], wake_on: s.own.wake_on, permissions: null, version: 1, updated_by: 'ann', updated_at: '2026-12-10T10:00:00Z' } });
          return ok({ owner: 'ann', instructions: { text: '', version: 0 }, profile: args.profile === 'reviewer' ? { name: 'reviewer', purpose: '', instructions: 'Read.', act_for: 'team', directed_by: [], wake_on: ['reviews'], permissions: { level: 'all' }, version: 1, updated_by: 'ann', updated_at: '2026-12-10T10:00:00Z' } : null, notes: [] });
        }
        case 'konjir_list_hosts': return ok({ hosts: [...(s.listed ? [{ name: HOST, folder: '/home/ann/work', serving: s.serving, started_at: '2026-12-10T09:00:00Z', seen_at: new Date().toISOString(), agents: s.agents, running: s.running, public_key: s.publishes }] : []), ...s.others] });
        case 'konjir_ask_host': {
          if (args.host !== HOST) return mockRefuse('TenancyError: you have no host of that name (konjir_list_hosts)');
          const [kind, body] = [args.kind as string, args.body as string];
          s.bodies.push(body);
          const request = randomBytes(8).toString('hex');
          s.requests.set(request, { state: 'taken' });
          if (s.does === 'never') { s.requests.set(request, { state: 'expired' }); return ok({ request, expires_at: '' }); }
          if (s.does === 'silent' && kind !== 'hello') return ok({ request, expires_at: '' });
          // The machine, as cmd-host.ts serves: open with its own code, read with the command line's readers, answer sealed.
          const key = cli.keyOf(s.code, TEAM, HOST);
          let text: string;
          try { text = cli.unseal(key, body, reads.requestBound(kind, TEAM, HOST)); } catch {
            s.requests.set(request, { state: 'done', ok: false, result: JSON.stringify({ v: 1, why: 'unpaired' }) });
            return ok({ request, expires_at: '' });
          }
          const sealed = (id: string, a: Record<string, unknown>, with_ = key) => s.requests.set(request, { state: 'done', ok: a.ok === true, result: cli.seal(with_, JSON.stringify(a), reads.answerBound(TEAM, HOST, id)) });
          try {
            if (kind === 'hello') {
              const h = reads.readHello(text);
              s.opened.push({ kind, read: h });
              const word = randomBytes(16).toString('hex');
              s.words.add(word);
              sealed(h.id, { v: 1, ok: true, word });
            } else {
              const read = (kind === 'start' ? reads.readStart(text) : reads.readStop(text)) as unknown as Record<string, unknown> & { id: string; word: string };
              // A word is taken once.
              if (!s.words.delete(read.word)) { sealed(read.id, { v: 1, ok: false, why: 'that word was used already, or was never given' }); return ok({ request, expires_at: '' }); }
              s.opened.push({ kind, read });
              if (kind === 'stop') {
                const was = s.running.includes(read.agent as string);
                s.running = s.running.filter((a) => a !== read.agent);
                sealed(read.id, was ? { v: 1, ok: true, stopped: true } : { v: 1, ok: false, why: `your agent ${String(read.agent)} isn't running in the background there` });
              } else if (s.does === 'forged') {
                sealed(read.id, { v: 1, ok: true, started: [{ name: 'helper', session: 'x', level: 'all' }], failed: [], needs_login: [], kept: [] }, cli.keyOf(cli.newCode(), TEAM, HOST));
              } else if (s.does === 'older') {
                // konnect 0.10.0's reader, on a request written as 2: refused whole, in its own words.
                sealed(read.id, { v: 1, ok: false, why: 'the request is from a newer konnect than this machine\'s: update konnect on this machine', started: [], failed: [], needs_login: [], kept: [] });
              } else if (s.does === 'needs_login') {
                sealed(read.id, { v: 1, ok: false, started: [], failed: [], needs_login: ['helper'], kept: [] });
              } else if (s.does === 'fail') {
                sealed(read.id, { v: 1, ok: false, started: [], failed: [{ name: 'helper', why: 'claude isn\'t installed there‮\nsecond line' }], needs_login: [], kept: [] });
              } else {
                s.running = [...s.running, 'helper'];
                const asks = read.permissions as string | undefined;
                sealed(read.id, {
                  v: 1, ok: true, in: 'tmux', folder: '/home/ann/work', allowance: s.allowance, untrusted: true,
                  started: [{ name: 'helper', session: 'konnect-hub-helper', ...(read.profile ? { profile: read.profile } : {}), level: asks === 'all' ? s.allowance : asks ?? 'ask', said: asks === 'all' ? [`all was asked for; this machine allows ${s.allowance}: running at ${s.allowance}.`] : [] }],
                  failed: [], needs_login: [], kept: [],
                });
              }
            }
          } catch (e) {
            // What the command line's reader refuses, the machine answers sealed, as cmd-host.ts does.
            let id = '0'.repeat(32);
            try { id = (JSON.parse(text) as { id: string }).id; } catch { /* none */ }
            sealed(id, { v: 1, ok: false, why: (e as Error).message, started: [], failed: [], needs_login: [], kept: [] });
          }
          return ok({ request, expires_at: '' });
        }
        case 'konjir_read_host_request': return ok({ request: { id: args.request, host: HOST, kind: 'start', ...(s.requests.get(args.request as string) ?? { state: 'waiting' }) } });
        default: return ok({ agents: [], items: [], conversations: [], channels: [] });
      }
    },
};

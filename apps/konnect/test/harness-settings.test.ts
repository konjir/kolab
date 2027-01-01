// A profile's MCP servers and models, and the same settings in every harness
// (docs/plans/konnect-agent-config.md, 10 and 11): toolCommand, a cell of section 11's table at a
// time; what a machine can't start left out, and said; konnect profile mcp and --model against a
// server started here, written by the person alone; and konnect agent run giving them to the harness.
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterEach, expect, test } from '@jest/globals';
import type { ProfileMcp } from '../src/mcp-check.js';
import { serversFor, toolCommand, writeInstructions } from '../src/konnect.js';
import { browse, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

test('konnect\'s copy of the check is @konjir/types\'s, word for word below its first comment: the bundle carries no other library, and the two never drift', () => {
  const body = (path: string) => { const s = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'); return s.slice(s.indexOf('*/') + 2); };
  expect(body('../src/mcp-check.ts')).toBe(body('../../../libs/types/src/mcp.ts'));
});

const entry = { command: 'node', args: ['k.mjs', 'mcp'], env: { KONNECT_AGENT: 'a' } };
const github: ProfileMcp = { name: 'github', url: 'https://api.example.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}', 'X-Key': '${API_KEY}', 'X-Team': 'hub' }, unasked: true };
const files: ProfileMcp = { name: 'files', command: 'npx', args: ['-y', 'server-files', '.'], env: { HOME: '${HOME}', MODE: 'read' }, unasked: false };
const claudeOf = (args: string[]) => ({
  servers: JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers as Record<string, Record<string, unknown>>,
  allow: (JSON.parse(args[args.indexOf('--settings') + 1]) as { permissions: { allow: string[] } }).permissions.allow,
});
const openCodeOf = (env: Record<string, string>) => JSON.parse(env.OPENCODE_CONFIG_CONTENT) as { model?: string; instructions?: string[]; permission?: Record<string, string>; mcp: Record<string, Record<string, unknown>> };
/** Codex's -c overrides, as key and value. */
const codexOf = (args: string[]) => args.flatMap((w, i) => (args[i - 1] === '-c' ? [w] : []));

test('instructions reach all three as instructions: Claude Code\'s system prompt, Codex\'s developer instructions, and a file OpenCode reads', () => {
  expect(toolCommand('claude', 'konnect-a', entry, [], 'Be brief.').args).toEqual(expect.arrayContaining(['--append-system-prompt', 'Be brief.']));
  expect(codexOf(toolCommand('codex', 'konnect-a', entry, [], 'Be "brief".\nNow.').args)).toContain('developer_instructions="Be \\"brief\\".\\nNow."');
  // A -c of the person's for the same key would replace konnect's, as Codex keeps one value: theirs is joined after konnect's in the one given (prompt-once.test.ts).
  const own = toolCommand('codex', 'konnect-a', entry, ['-c', 'developer_instructions="Mine."'], 'Be brief.').args;
  expect(codexOf(own).filter((kv) => kv.startsWith('developer_instructions='))).toStrictEqual(['developer_instructions="Be brief.\\n\\nMine."']);
  // OpenCode: the prompt in a file of the person's own beside the agent's login, by its full path.
  const login = join(machine('http://127.0.0.1:1', 'ann').root, 'helper.json');
  const file = writeInstructions(login, 'helper', 'Be brief.');
  expect(file).toBe(join(login, '..', 'helper.instructions.md'));
  expect(readFileSync(file, 'utf8')).toBe('Be brief.');
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(openCodeOf(toolCommand('opencode', 'konnect-a', entry, [], 'Be brief.', undefined, 'ask', 1, { instructionsFile: file }).env).instructions).toStrictEqual([file]);
  expect(openCodeOf(toolCommand('opencode', 'konnect-a', entry, [], 'Be brief.', undefined, 'ask', 2, { instructionsFile: file }).env).instructions).toStrictEqual([file]);
});

test('OpenCode is held to each level by rules, with konnect\'s own tools allowed and the profile\'s servers asked unless unasked', () => {
  const rules = (level: 'ask' | 'edits' | 'all', mcp: ProfileMcp[] = []) => openCodeOf(toolCommand('opencode', 'konnect-a', entry, [], undefined, undefined, level, 1, { mcp }).env).permission;
  expect(rules('ask')).toStrictEqual({ edit: 'ask', bash: 'ask', webfetch: 'ask', 'konnect-a_*': 'allow' });
  expect(rules('edits')).toStrictEqual({ edit: 'allow', bash: 'ask', webfetch: 'ask', 'konnect-a_*': 'allow' });
  expect(rules('all')).toStrictEqual({ edit: 'allow', bash: 'allow', webfetch: 'allow', 'konnect-a_*': 'allow' });
  // A server with its switch off asks at ask and edits; at all, nothing asks.
  expect(rules('ask', [github, files])).toStrictEqual({ edit: 'ask', bash: 'ask', webfetch: 'ask', 'konnect-a_*': 'allow', 'files_*': 'ask' });
  expect(rules('edits', [files])).toMatchObject({ 'files_*': 'ask' });
  expect(rules('all', [files])).toStrictEqual({ edit: 'allow', bash: 'allow', webfetch: 'allow', 'konnect-a_*': 'allow' });
  // With no level, no rules.
  expect(openCodeOf(toolCommand('opencode', 'konnect-a', entry, []).env).permission).toBeUndefined();
});

test('a profile\'s MCP servers, beside konnect\'s own, in each harness\'s own words: a secret by its name, and the switch', () => {
  // Claude Code: in --mcp-config, values as written (it reads ${NAME} itself); unasked in permissions.allow.
  const claude = claudeOf(toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, 'ask', undefined, { mcp: [github, files] }).args);
  expect(claude.servers.github).toStrictEqual({ type: 'http', url: github.url, headers: github.headers });
  expect(claude.servers.files).toStrictEqual({ type: 'stdio', command: 'npx', args: ['-y', 'server-files', '.'], env: { HOME: '${HOME}', MODE: 'read' } });
  expect(claude.servers['konnect-a']).toMatchObject({ type: 'stdio', command: 'node' });
  expect(claude.allow).toStrictEqual(['mcp__konnect-a', 'mcp__github']);

  // Codex: -c mcp_servers.<name>.…, a bearer token and a header by the variable's name, a program's by env_vars.
  const codex = codexOf(toolCommand('codex', 'konnect-a', entry, [], undefined, undefined, 'ask', undefined, { mcp: [github, { ...files, env: { HOME: '${HOME}', MODE: 'read' } }] }).args);
  expect(codex).toEqual(expect.arrayContaining([
    'mcp_servers.konnect-a.default_tools_approval_mode="approve"',
    // konnect's own tools are in front of the model, never left for it to search for; the profile's are as Codex has them.
    'mcp_servers.konnect-a.omit_tools_from=["deferred", "code_mode"]',
    'mcp_servers.github.url="https://api.example.com/mcp/"',
    'mcp_servers.github.bearer_token_env_var="GITHUB_TOKEN"',
    'mcp_servers.github.http_headers={ X-Team = "hub" }',
    'mcp_servers.github.env_http_headers={ X-Key = "API_KEY" }',
    'mcp_servers.github.default_tools_approval_mode="approve"',
    'mcp_servers.files.command="npx"',
    'mcp_servers.files.args=["-y", "server-files", "."]',
    'mcp_servers.files.env={ MODE = "read" }',
    'mcp_servers.files.env_vars=["HOME"]',
    'mcp_servers.files.default_tools_approval_mode="prompt"',
  ]));
  expect(codex.filter((w) => w.includes('omit_tools_from'))).toHaveLength(1);
  expect(codex.join('\n')).not.toMatch(/\$\{/);

  // OpenCode: mcp.<name>, remote or local, a name written {env:NAME}.
  const open = openCodeOf(toolCommand('opencode', 'konnect-a', entry, [], undefined, undefined, 'ask', 1, { mcp: [github, files] }).env);
  expect(open.mcp.github).toStrictEqual({ type: 'remote', url: github.url, headers: { Authorization: 'Bearer {env:GITHUB_TOKEN}', 'X-Key': '{env:API_KEY}', 'X-Team': 'hub' }, enabled: true });
  expect(open.mcp.files).toStrictEqual({ type: 'local', command: ['npx', '-y', 'server-files', '.'], environment: { HOME: '{env:HOME}', MODE: 'read' }, enabled: true });
  expect(open.mcp['konnect-a']).toMatchObject({ type: 'local' });
});

test('the model, in each harness\'s own way; a --model the person gives the harness stands', () => {
  expect(toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, 'ask', undefined, { model: 'claude-sonnet-5-5' }).args).toEqual(expect.arrayContaining(['--model', 'claude-sonnet-5-5']));
  expect(toolCommand('codex', 'konnect-a', entry, [], undefined, undefined, 'ask', undefined, { model: 'gpt-5.5' }).args).toEqual(expect.arrayContaining(['--model', 'gpt-5.5']));
  expect(openCodeOf(toolCommand('opencode', 'konnect-a', entry, [], undefined, undefined, 'ask', 1, { model: 'anthropic/claude-sonnet-5-5' }).env).model).toBe('anthropic/claude-sonnet-5-5');
  const models = (tool: 'claude' | 'codex' | 'opencode', own: string[]) => {
    const r = toolCommand(tool, 'konnect-a', entry, own, undefined, undefined, 'ask', 1, { model: 'ours' });
    return [...r.args.filter((w, i) => r.args[i - 1] === '--model'), ...(tool === 'opencode' ? [openCodeOf(r.env).model] : [])].filter(Boolean);
  };
  expect(models('claude', ['--model', 'theirs'])).toStrictEqual(['theirs']);
  expect(models('codex', ['-m', 'theirs'])).toStrictEqual([]);
  expect(models('codex', ['-c', 'model="theirs"'])).toStrictEqual([]);
  expect(models('opencode', ['--model', 'x/theirs'])).toStrictEqual(['x/theirs']);
});

test('a server is left out where it can\'t start, and said: a variable it names that isn\'t set, or for Codex one kept under another name', () => {
  const env = { GITHUB_TOKEN: 'set', HOME: '/home/ann' };
  expect(serversFor('claude', [github, files], env)).toStrictEqual({ servers: [files], said: ['MCP server github is left out: it needs API_KEY, which isn\'t set here.'] });
  expect(serversFor('claude', [github], {}).said).toStrictEqual(['MCP server github is left out: it needs GITHUB_TOKEN and API_KEY, which aren\'t set here.']);
  // An empty variable is as good as none.
  expect(serversFor('opencode', [files], { HOME: '' }).servers).toStrictEqual([]);
  // Codex passes a variable on under its own name: ROOT holding ${HOME} can't be given it.
  const root: ProfileMcp = { name: 'root', command: 'x', env: { ROOT: '${HOME}' }, unasked: false };
  expect(serversFor('codex', [root, files], env)).toStrictEqual({ servers: [files], said: ['In Codex, the agent starts without MCP server root: ROOT is set from HOME, and Codex can only pass a variable on under its own name. Set it as HOME = ${HOME}, or give ROOT a plain value.'] });
  expect(serversFor('claude', [root], env).servers).toStrictEqual([root]);
});

test('konnect profile mcp list, set and remove, and --model: checked as the service checks them, written by the person alone, and given to the harness konnect agent run starts', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  await ann.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.']);
  expect(await ann.run(['profile', 'mcp', 'list', 'researcher'])).toBe('Profile researcher has no MCP servers. Add one with: konnect profile mcp set researcher <server> --url <url>, or --command <program>');
  expect(await ann.run(['profile', 'mcp', 'set', 'researcher', 'github', '--url', 'https://api.example.com/mcp/', '--header', 'Authorization: Bearer ${GITHUB_TOKEN}', '--unasked']))
    .toBe('The MCP server github is set in profile researcher (version 2). An agent that runs with it has it from its next start, and uses its tools without asking.');
  expect(await ann.run(['profile', 'mcp', 'set', 'researcher', 'files', '--command', 'npx', '--arg', '-y', '--arg', 'server-files', '--env', 'MODE=read', '--env', 'TOKEN=${FILES_TOKEN}'])).toMatch(/^The MCP server files is set in profile researcher \(version 3\)\. /);
  expect(await ann.run(['profile', 'mcp', 'list', 'researcher'])).toBe([
    'github  https://api.example.com/mcp/  (its tools unasked)', '  header    Authorization: Bearer ${GITHUB_TOKEN}',
    'files  npx -y server-files', '  env       MODE=read', '  env       TOKEN=${FILES_TOKEN}',
  ].join('\n'));
  // A secret typed in is kept as written: said.
  expect(await ann.run(['profile', 'mcp', 'set', 'researcher', 'files', '--command', 'npx', '--env', 'API_TOKEN=abc123'])).toContain('\nA value that looks like a secret is kept as written');
  await ann.run(['profile', 'mcp', 'set', 'researcher', 'files', '--command', 'npx', '--arg', '-y', '--arg', 'server-files', '--env', 'MODE=read', '--env', 'TOKEN=${FILES_TOKEN}']);
  // Mistakes are said here, before anything is read.
  expect(await fails(ann.run(['profile', 'mcp', 'set', 'researcher', 'x', '--url', 'https://x.example', '--header', 'X-Key: key ${API_KEY}']))).toMatch(/^konnect profile mcp set <profile> <server>: MCP server x's header X-Key mixes words and a variable's name/);
  expect(await fails(ann.run(['profile', 'mcp', 'set', 'researcher', 'x', '--url', 'http://example.com']))).toMatch(/url is https, or http on the machine itself/);
  expect(await fails(ann.run(['profile', 'mcp', 'set', 'researcher', 'x']))).toMatch(/give one of --url <url>/);
  expect(await fails(ann.run(['profile', 'mcp', 'set', 'researcher', 'x', '--command', 'a', '--header', 'Y: z']))).toMatch(/has a command: headers are for a url/);
  expect(await fails(ann.run(['profile', 'mcp', 'set', 'researcher', 'konnect-x', '--command', 'a']))).toMatch(/doesn't start with konnect/);
  expect(await fails(ann.run(['profile', 'mcp', 'remove', 'researcher', 'nothing']))).toBe('profile researcher has no MCP server nothing: konnect profile mcp list researcher shows its servers');
  // --model, per harness; <harness>= clears it.
  await ann.run(['profile', 'set', 'researcher', '--model', 'claude=claude-sonnet-5-5', '--model', 'codex=gpt-5.5']);
  await ann.run(['profile', 'set', 'researcher', '--model', 'codex=']);
  expect(await fails(ann.run(['profile', 'set', 'researcher', '--model', 'gemini=x']))).toMatch(/^--model is <harness>=<model>, the harness one of claude, codex, opencode/);
  const shown = await ann.run(['profile', 'show', 'researcher']);
  expect(shown).toContain('\n  mcp servers       github (unasked), files: konnect profile mcp list researcher\n');
  expect(shown).toContain('\n  model             Claude Code claude-sonnet-5-5\n');

  // An agent writes neither: refused before anything is asked of the service.
  const asAgent = { env: { ...ann.env, KONNECT_AGENT: 'helper' } };
  expect(await fails(ann.run(['profile', 'mcp', 'set', 'researcher', 'x', '--command', 'a'], asAgent))).toMatch(/^konnect profile mcp set is a person's to run, and this command line is acting as agent helper/);
  expect(await fails(ann.run(['profile', 'mcp', 'remove', 'researcher', 'github'], asAgent))).toMatch(/^konnect profile mcp remove is a person's to run/);
  expect(await fails(ann.run(['profile', 'set', 'researcher', '--model', 'claude=x'], asAgent))).toMatch(/^konnect profile set --model is a person's to run/);

  // konnect agent run gives them to the harness: a server whose variable isn't set here is left out, and said.
  const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
  const started: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const start = async (c: { cmd: string; args: string[]; env: Record<string, string> }) => { started.push(c); return 0; };
  Object.assign(ann.env, { GITHUB_TOKEN: 'not read' });
  await ann.run(['agent', 'run', '--profile', 'researcher', 'helper', 'claude'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self, start });
  expect(ann.err.join('\n')).toContain('\nMCP server files is left out: it needs FILES_TOKEN, which isn\'t set here.');
  expect(ann.err.join('\n')).not.toContain('not read');
  const claude = claudeOf(started[0].args);
  expect(Object.keys(claude.servers)).toStrictEqual(['github', 'konnect-helper']);
  expect(claude.allow).toStrictEqual(['mcp__konnect-helper', 'mcp__github']);
  expect(started[0].args).toEqual(expect.arrayContaining(['--model', 'claude-sonnet-5-5']));
  // OpenCode: the prompt in a file beside the agent's login, and its rules.
  Object.assign(ann.env, { FILES_TOKEN: 'not read either' });
  await ann.run(['agent', 'run', 'helper', 'opencode'], { self, start, port: async () => 4999, wakeOpenCode: async () => async () => undefined, openCodeVersion: async () => 1 });
  const open = openCodeOf(started[1].env);
  expect(Object.keys(open.mcp).sort()).toStrictEqual(['files', 'github', 'konnect-helper']);
  expect(open.permission).toStrictEqual({ edit: 'ask', bash: 'ask', webfetch: 'ask', 'konnect-helper_*': 'allow', 'files_*': 'ask' });
  expect(open.instructions).toStrictEqual([join(ann.env.KONNECT_CONFIG_DIR, 'agents', 'hub', 'helper.instructions.md')]);
  expect(readFileSync(open.instructions![0], 'utf8')).toContain('Cite sources.');
  expect(open.model).toBeUndefined();
  // Removed: gone from the next start.
  expect(await ann.run(['profile', 'mcp', 'remove', 'researcher', 'github'])).toMatch(/^Removed the MCP server github from profile researcher \(version \d+\)\./);
}, 120_000);

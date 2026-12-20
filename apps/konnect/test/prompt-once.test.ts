// The prompt is given once (docs/plans/konnect-control-board.md, step 7): where konnect agent run
// hands a harness the agent's system prompt itself (Claude Code's --append-system-prompt, Codex's
// developer instructions, OpenCode's instructions file), the agent's `konnect mcp` is told so
// (KONNECT_PROMPT=given) and serves short instructions, not the prompt a second time; an entry
// agent add prints says nothing was given, and its server serves the whole prompt. Codex keeps one
// value for its developer instructions, so a person's own are joined after konnect's, read as
// Codex reads them, and one in Codex's config.toml, which konnect's replaces, is said as the agent starts.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from '@jest/globals';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { PROMPT_GIVEN } from '../src/agents.js';
import { codexKeptLine } from '../src/cmd-agent.js';
import { codexKeptInstructions, codexValue, ownDeveloperInstructions } from '../src/codex-own.js';
import { entryEnv, main, serveMcp, systemPrompt, toolCommand, writeInstructions, type McpOptions } from '../src/konnect.js';
import { PROMPT_IS_NOW, PROMPT_WAS_GIVEN, givenInstructions } from '../src/mcp.js';
import { systemPromptParts } from '../src/system-prompt.js';
import { browse, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

const entry = { command: 'node', args: ['k.mjs', 'mcp'], env: entryEnv({ team: 'hub', label: 'a' }) };
/** Codex's -c overrides, as key and value. */
const codexOf = (args: string[]) => args.flatMap((w, i) => (args[i - 1] === '-c' ? [w] : []));
/** The one value Codex is given for its developer instructions, read back as the string it spells. */
const developer = (args: string[]) => {
  const given = codexOf(args).filter((kv) => kv.startsWith('developer_instructions='));
  expect(given).toHaveLength(1);
  return JSON.parse(given[0].slice('developer_instructions='.length)) as string;
};
/** What the agent's own server is started with, in each harness's words for it. */
const serverEnv = {
  claude: (args: string[]) => (JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers['konnect-a'] as { env: Record<string, string> }).env,
  codex: (args: string[]) => codexOf(args).find((kv) => kv.startsWith('mcp_servers.konnect-a.env='))!,
  opencode: (env: Record<string, string>) => (JSON.parse(env.OPENCODE_CONFIG_CONTENT).mcp['konnect-a'] as { environment: Record<string, string> }).environment,
};

test('the entry always names KONNECT_PROMPT, empty; toolCommand says given where it hands the harness the prompt itself, in each of the three, and nowhere else', () => {
  // Named as the others are, so a harness started inside another agent's session hands nothing on; and empty in the entry agent add prints.
  expect(entryEnv({ team: 'hub', label: 'a' })).toStrictEqual({ KONNECT_TEAM: 'hub', KONNECT_AGENT: 'a', KONNECT_ACT_FOR: 'nobody', KONNECT_DIRECTED_BY: '', KONNECT_PROFILE: '', KONNECT_RUNS: '', KONNECT_PROMPT: '' });
  expect(entryEnv({ team: 'hub', label: 'a', actFor: 'me', systemPrompt: 'Be brief.', runs: { harness: 'claude', level: 'ask' } }).KONNECT_PROMPT).toBe('');
  expect(PROMPT_GIVEN).toBe('given');

  // Claude Code: the prompt on its command line, once, and its server told.
  const claude = toolCommand('claude', 'konnect-a', entry, [], 'Be brief.');
  expect(claude.args.filter((w) => w === '--append-system-prompt')).toHaveLength(1);
  expect(claude.args[claude.args.indexOf('--append-system-prompt') + 1]).toBe('Be brief.');
  expect(serverEnv.claude(claude.args)).toStrictEqual({ ...entry.env, KONNECT_PROMPT: 'given', KONNECT_WAKE: 'hook' });
  // With no prompt to give, nothing is said to have been given: the person's own words alone are theirs, not konnect's.
  for (const none of [toolCommand('claude', 'konnect-a', entry, []), toolCommand('claude', 'konnect-a', entry, [], '  '), toolCommand('claude', 'konnect-a', entry, ['--append-system-prompt', 'Mine.'])]) {
    expect(serverEnv.claude(none.args)).toStrictEqual({ ...entry.env, KONNECT_PROMPT: '', KONNECT_WAKE: 'hook' });
  }

  // Codex: as its developer instructions, once.
  const codex = toolCommand('codex', 'konnect-a', entry, [], 'Be brief.');
  expect(developer(codex.args)).toBe('Be brief.');
  expect(serverEnv.codex(codex.args)).toBe('mcp_servers.konnect-a.env={ KONNECT_TEAM = "hub", KONNECT_AGENT = "a", KONNECT_ACT_FOR = "nobody", KONNECT_DIRECTED_BY = "", KONNECT_PROFILE = "", KONNECT_RUNS = "", KONNECT_PROMPT = "given", KONNECT_WAKE = "codex" }');
  const bare = toolCommand('codex', 'konnect-a', entry, []);
  expect(codexOf(bare.args).filter((kv) => kv.startsWith('developer_instructions='))).toStrictEqual([]);
  expect(serverEnv.codex(bare.args)).toContain('KONNECT_PROMPT = "", KONNECT_WAKE = "codex"');

  // OpenCode: in the file it reads as instructions; without the file, nothing was given.
  const file = writeInstructions(join(machine('http://127.0.0.1:1', 'ann').root, 'a.json'), 'a', 'Be brief.');
  const openCode = toolCommand('opencode', 'konnect-a', entry, [], 'Be brief.', undefined, undefined, undefined, 2, { instructionsFile: file });
  expect(JSON.parse(openCode.env.OPENCODE_CONFIG_CONTENT).instructions).toStrictEqual([file]);
  expect(serverEnv.opencode(openCode.env)).toStrictEqual({ ...entry.env, KONNECT_PROMPT: 'given', KONNECT_WAKE: 'served' });
  expect(serverEnv.opencode(toolCommand('opencode', 'konnect-a', entry, [], 'Be brief.', undefined, undefined, undefined, 1, { instructionsFile: file }).env)).toStrictEqual({ ...entry.env, KONNECT_PROMPT: 'given', KONNECT_WAKE: 'beside' });
  expect(serverEnv.opencode(toolCommand('opencode', 'konnect-a', entry, [], 'Be brief.').env)).toStrictEqual({ ...entry.env, KONNECT_PROMPT: '', KONNECT_WAKE: 'beside' });
});

test('a person\'s own Codex developer instructions are joined after konnect\'s, in the one value Codex keeps: a basic string, a literal string and bare words, read as Codex reads each', () => {
  const run = (extra: string[], prompt: string | undefined = 'konnect\'s "own".') => toolCommand('codex', 'konnect-a', entry, extra, prompt).args;
  // A basic string, its escapes read; a literal string, taken as it stands; bare words, as typed.
  expect(developer(run(['-c', 'developer_instructions="Mine: \\"one\\".\\nTwo."']))).toBe('konnect\'s "own".\n\nMine: "one".\nTwo.');
  expect(developer(run(['-c', "developer_instructions='Mine \\n as typed'"]))).toBe('konnect\'s "own".\n\nMine \\n as typed');
  expect(developer(run(['-c', 'developer_instructions=Answer in French']))).toBe('konnect\'s "own".\n\nAnswer in French');
  // Theirs is taken out of what follows codex, and the rest is left as typed, in its order: Codex is given the key once.
  const args = run(['--model', 'o9', '-c', 'developer_instructions="Mine."', '-c', 'model_reasoning_effort="high"', 'exec', 'hi']);
  expect(args.slice(args.indexOf('--model'))).toStrictEqual(['--model', 'o9', '-c', 'model_reasoning_effort="high"', 'exec', 'hi']);
  expect(args.join(' ')).not.toContain('developer_instructions="Mine."');
  // Every way Codex takes the flag: --config, and either with its value joined on; the key trimmed, as Codex trims it.
  for (const extra of [['--config', 'developer_instructions="Mine."'], ['--config=developer_instructions="Mine."'], ['-cdeveloper_instructions="Mine."'], ['-c=developer_instructions="Mine."'], ['-c', ' developer_instructions = "Mine."'], ['exec', '-c', 'developer_instructions="Mine."', 'hi']]) {
    const given = run(extra);
    expect(developer(given)).toBe('konnect\'s "own".\n\nMine.');
    expect(given.filter((w) => /developer_instructions/.test(w))).toHaveLength(1);
  }
  // Of several, the last, as in Codex; one that says nothing adds nothing.
  expect(developer(run(['-c', 'developer_instructions="First."', '--config', 'developer_instructions=Second']))).toBe('konnect\'s "own".\n\nSecond');
  expect(developer(run(['-c', 'developer_instructions="  "']))).toBe('konnect\'s "own".');
  // What follows -- is the person's words to Codex, never a flag; and another key's value is never read.
  expect(run(['--', '-c', 'developer_instructions="Mine."']).slice(-3)).toStrictEqual(['--', '-c', 'developer_instructions="Mine."']);
  expect(run(['-c', 'instructions="developer_instructions=1"']).slice(-2)).toStrictEqual(['-c', 'instructions="developer_instructions=1"']);
  // With only theirs after codex, nothing else follows: as before, Codex is given no first turn when the person typed something.
  expect(run(['-c', 'developer_instructions="Mine."']).filter((w) => /konnect_receive/.test(w) && !w.startsWith('developer_instructions='))).toStrictEqual([]);
  // With no prompt of konnect's, theirs is left where they typed it.
  expect(toolCommand('codex', 'konnect-a', entry, ['-c', 'developer_instructions="Mine."']).args.slice(-2)).toStrictEqual(['-c', 'developer_instructions="Mine."']);
  // The value konnect gives is one Codex reads back as the same text, a DEL in it too (TOML wants it escaped).
  expect(codexValue(codexOf(run(['-c', 'developer_instructions="del \\u007f here"'])).find((kv) => kv.startsWith('developer_instructions='))!.slice('developer_instructions='.length))).toBe('konnect\'s "own".\n\ndel \u007f here');

  // The reading itself, each held to what Codex 0.179.0 puts in the prompt for the same value (codex debug prompt-input).
  expect(([
    ['"Basic \\"one\\".\\nTwo."', 'Basic "one".\nTwo.'],
    ["'Literal \\n one'", 'Literal \\n one'],
    ['bare words here', 'bare words here'],
    ['  padded  ', 'padded'],
    ['"a" # comment', 'a'],
    ['   "lead space"', 'lead space'],
    ['"uni \\u00e9 \\t tab \\\\ back"', 'uni é \t tab \\ back'],
    ['"esc \\e x"', 'esc \u001b x'],
    ['"hex \\x41 x"', 'hex A x'],
    ['"wide \\U0001F600"', 'wide 😀'],
    ['"tab\there"', 'tab\there'],
    ['"""multi\nline"""', 'multi\nline'],
    ["'''lit\nmulti'''", 'lit\nmulti'],
    ['"""\nfirst newline trimmed \\\n   and continued"""', 'first newline trimmed and continued'],
    ['"""with ""inner"" quotes"""', 'with ""inner"" quotes'],
    ['"""ends with two""""" ', 'ends with two""'],
    ["'''lit ''' # c", 'lit '],
    // Not a string, or not one alone: the words as typed, without the quotes and white space around them.
    ['"unbalanced words', 'unbalanced words'],
    ["'quoted' and more", "quoted' and more"],
    ['"bad \\q escape"', 'bad \\q escape'],
    ['"lone \\ud800 half"', 'lone \\ud800 half'],
    ['"x" trailing', 'x" trailing'],
    ["''two quotes''", 'two quotes'],
    ["'it''s'", "it''s"],
    ['say "quoted" middle', 'say "quoted" middle'],
    ['"a"x"', 'a"x'],
    ['equals=inside', 'equals=inside'],
    ['""" unterminated', ' unterminated'],
    ["'newline\nin literal'", 'newline\nin literal'],
  ] as const).filter(([typed, read]) => codexValue(typed) !== read).map(([typed, read]) => `${JSON.stringify(typed)} read as ${JSON.stringify(codexValue(typed))}, not ${JSON.stringify(read)}`)).toStrictEqual([]);
  expect(ownDeveloperInstructions(['-c', 'model="x"', 'exec'])).toStrictEqual({ rest: ['-c', 'model="x"', 'exec'] });
  expect(ownDeveloperInstructions(['-c'])).toStrictEqual({ rest: ['-c'] });
});

test('Codex\'s own config.toml: a top-level developer_instructions line is found and nothing else is read, and konnect agent run says that the agent isn\'t given it and how to add it', async () => {
  const home = mkdtempSync(join(tmpdir(), 'konnect-codex-'));
  const at = (dir: string, text: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'config.toml'), text); return join(dir, 'config.toml'); };
  // $CODEX_HOME when set, else .codex in the home the environment names; with neither named, nothing is looked for.
  const own = at(join(home, 'own'), 'model = "o9"\ndeveloper_instructions = "Answer in French."\n\n[features]\nx = true\n');
  expect(codexKeptInstructions({ CODEX_HOME: join(home, 'own') })).toBe(own);
  expect(codexKeptInstructions({ HOME: home })).toBeUndefined();
  const usual = at(join(home, '.codex'), '  developer_instructions="""\nSeveral\nlines."""\n');
  expect(codexKeptInstructions({ HOME: home })).toBe(usual);
  expect(codexKeptInstructions({ USERPROFILE: home })).toBe(usual);
  expect(codexKeptInstructions({ HOME: home, CODEX_HOME: join(home, 'own') })).toBe(own);
  expect(codexKeptInstructions({})).toBeUndefined();
  expect(codexKeptInstructions({ CODEX_HOME: join(home, 'nothing-here') })).toBeUndefined();
  // Only a line of the file's top level: one in a table is another key, and a comment or another key that holds the word is none.
  at(join(home, 'table'), 'model = "o9"\n\n[profiles.work]\ndeveloper_instructions = "In a profile."\n');
  at(join(home, 'other'), '# developer_instructions = "commented out"\nmy_developer_instructions = "x"\nnotes = "developer_instructions = 1"\n');
  expect([codexKeptInstructions({ CODEX_HOME: join(home, 'table') }), codexKeptInstructions({ CODEX_HOME: join(home, 'other') })]).toStrictEqual([undefined, undefined]);
  expect(codexKeptLine('coder', own)).toBe(`In Codex, coder isn't given the developer_instructions in ${own}: konnect gives Codex the agent's prompt in their place. To add them, pass them after codex, and konnect puts them after its own: konnect agent run coder codex -c 'developer_instructions="…"'`);

  // As the agent starts: said in Codex where the file names some, and not in another harness, nor where it names none.
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
  const allow = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const started: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const start = async (c: { cmd: string; args: string[]; env: Record<string, string> }) => { started.push(c); return 0; };
  const said = codexKeptLine('coder', own);
  await ann.run(['agent', 'run', 'coder', 'codex', '-c', 'developer_instructions="Mine."', 'exec', 'hi'], { open: allow, self, start, env: { ...ann.env, CODEX_HOME: join(home, 'own') } });
  expect(ann.err.join('\n').split('\n')).toContain(said);
  // What Codex is given: konnect's prompt and theirs from the command line, once; the file's is not read into it.
  const prompt = systemPrompt({ team: 'hub', name: 'coder', owner: 'ann', actFor: 'me', config: { owner: 'ann', instructions: { text: '', version: 0 }, profile: null, notes: [] } });
  expect(developer(started[0].args)).toBe(`${prompt}\n\nMine.`);
  expect(started[0].args.join(' ')).not.toContain('Answer in French.');
  expect(started[0].args.slice(-2)).toStrictEqual(['exec', 'hi']);
  await ann.run(['agent', 'run', 'coder', 'codex', 'exec', 'hi'], { self, start, env: { ...ann.env, CODEX_HOME: join(home, 'table') } });
  expect(ann.err.join('\n')).not.toContain('developer_instructions');
  await ann.run(['agent', 'run', 'coder', 'codex', 'exec', 'hi'], { self, start });
  expect(ann.err.join('\n')).not.toContain('developer_instructions');
  await ann.run(['agent', 'run', 'coder', 'claude', '-p', 'hi'], { self, start, env: { ...ann.env, CODEX_HOME: join(home, 'own') } });
  expect(ann.err.join('\n')).not.toContain('developer_instructions');
  expect(started).toHaveLength(4);
});

test('konnect mcp, told the prompt was given, serves who the agent is and where the rest is; untold, as from the entry agent add prints, it serves the whole prompt', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  await ann.run(['instructions', 'set', 'Be brief.']);
  // agent add's entry says nothing was given: its server is what tells an agent anything in a harness opened by hand.
  const added = JSON.parse((await ann.run(['agent', 'add', 'helper', '--act-for', 'me', '--json'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) }))) as { entry: { mcpServers: Record<string, { env: Record<string, string> }> } };
  const env = added.entry.mcpServers['konnect-helper'].env;
  expect(env.KONNECT_PROMPT).toBe('');

  // What `konnect mcp` is started with, from its environment: marked only by the word konnect agent run writes.
  const servedWith = async (more: Record<string, string>) => {
    let opts: McpOptions | undefined;
    await main(['mcp'], { env: { ...env, KONNECT_URL: server.url, ...more }, cwd: ann.cwd, out: () => undefined, err: () => undefined, serve: async (o) => { opts = o; } });
    return opts!;
  };
  const unmarked = await servedWith({});
  const marked = await servedWith({ KONNECT_PROMPT: 'given' });
  expect([unmarked.promptGiven, marked.promptGiven, (await servedWith({ KONNECT_PROMPT: 'yes' })).promptGiven, (await servedWith({ KONNECT_PROMPT: '' })).promptGiven]).toStrictEqual([undefined, true, undefined, undefined]);

  const connectTo = async (o: McpOptions) => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const s = await serveMcp({ ...o, wake: false }, b);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(a);
    return { c, instructions: s.instructions, close: async () => { await c.close(); await s.close(); } };
  };
  const whole = systemPrompt({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'me', config: { owner: 'ann', instructions: { text: 'Be brief.', version: 1 }, profile: null, notes: [] } });
  const first = 'You are @ann/helper, an agent of @ann\'s in the team hub. konnect is the team\'s chat, and its tools are how you talk with the team\'s people and their agents. They see only what you send with konnect_send. '
    + '@ann runs you here to answer the team without being asked each time. So when you are told that messages wait for you, receive them with konnect_receive and answer them, at once and on your own: nobody has to ask you to. '
    + 'The notice is not the messages; konnect_receive gives them to you.';

  // Unmarked: the whole prompt, as before, to the harness and to whoever reads the server's instructions.
  const byHand = await connectTo(unmarked);
  try {
    expect(byHand.instructions).toBe(whole);
    expect(byHand.c.getInstructions()).toBe(whole);
    expect(whole.startsWith(`${first}\n\n`)).toBe(true);
    expect(whole).toContain('Be brief.');
  } finally { await byHand.close(); }

  // Marked: the first paragraph of konnect's own part, then where the rest is. Nothing of the owner's instructions, which the harness holds already.
  const given = await connectTo(marked);
  try {
    expect(given.instructions).toBe(`${first}\n\nThe rest of what you run under was given to you as this session started. konnect_instructions gives it as it is now.`);
    expect(given.c.getInstructions()).toBe(given.instructions);
    expect(given.instructions).not.toContain('Be brief.');
    // And konnect_instructions does give it, whole, as it is now.
    const r = await given.c.callTool({ name: 'konnect_instructions', arguments: {} });
    expect((r.content as { text: string }[])[0].text.startsWith(`${whole}\n\n(Versions, for a write:`)).toBe(true);
  } finally { await given.close(); }

  // The words by themselves: the first paragraph is konnect's own part's, whoever the agent is; a service that keeps no configuration offers no konnect_instructions, so it isn't named.
  const parts = { team: 'hub', name: 'helper' };
  expect(givenInstructions(parts)).toBe(`${systemPromptParts(parts).konnect.split('\n\n')[0]}\n\n${PROMPT_WAS_GIVEN} ${PROMPT_IS_NOW}`);
  expect(givenInstructions(parts)).toMatch(/^You are helper, an agent of a member's in the team hub\. .* konnect_receive gives them to you\.\n\nThe rest of what you run under was given to you as this session started\. konnect_instructions gives it as it is now\.$/);
  expect(givenInstructions({ ...parts, owner: 'ann', actFor: 'team', own: 'Today: the importer.' }, false)).toBe(`${first}\n\nThe rest of what you run under was given to you as this session started.`);
});

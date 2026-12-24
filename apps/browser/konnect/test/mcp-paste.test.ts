// MCP servers read from what READMEs give to paste (src/lib/config/mcp-paste.ts): the same server
// from each program's way of writing it, and never a token kept.
import { describe, expect, test } from 'vitest';
import { checkMcp } from '@konjir/types';
import { COMMON_SERVERS, readMcp, reusable, serverName, shellWords } from '#lib/config/mcp-paste.ts';

const GITHUB = { name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' }, unasked: false };
const FILES = { name: 'files', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'], env: { ROOT: '/srv' }, unasked: false };
const one = (text: string) => { const r = readMcp(text); expect(r.problems).toEqual([]); expect(r.servers).toHaveLength(1); return r.servers[0]; };

describe('each program\'s way of writing a server is the one a profile keeps', () => {
  test('mcpServers, as Claude Code and Cursor have it', () => {
    expect(readMcp(JSON.stringify({ mcpServers: {
      github: { type: 'http', url: GITHUB.url, headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' } },
      files: { command: 'npx', args: FILES.args, env: FILES.env },
    } }))).toEqual({ servers: [GITHUB, FILES], notes: [], problems: [] });
  });
  test('servers, as VS Code has it, its inputs variables, with comments and a comma too many', () => {
    expect(one(`{
      // from the README
      "servers": { "github": { "type": "http", "url": "https://api.githubcopilot.com/mcp/", /* a token */ "headers": { "Authorization": "Bearer \${input:github_token}" }, }, },
      "inputs": [{ "id": "github_token" }],
    }`)).toEqual(GITHUB);
    expect(one('{"mcp":{"servers":{"github":{"url":"https://api.githubcopilot.com/mcp/","headers":{"Authorization":"Bearer ${env:GITHUB_TOKEN}"}}}}}')).toEqual(GITHUB);
  });
  test('mcp, as OpenCode has it: the command and its arguments in one list', () => {
    expect(one(JSON.stringify({ mcp: { files: { type: 'local', command: ['npx', ...FILES.args], environment: FILES.env, enabled: true } } }))).toEqual(FILES);
    expect(one(JSON.stringify({ mcp: { github: { type: 'remote', url: GITHUB.url, headers: { Authorization: 'Bearer {env:GITHUB_TOKEN}' } } } }))).toEqual(GITHUB);
  });
  test('Codex\'s TOML', () => {
    expect(one('# Codex\nmodel = "x"\n[mcp_servers.github]\nurl = "https://api.githubcopilot.com/mcp/"\nbearer_token_env_var = "GITHUB_TOKEN"\n')).toEqual(GITHUB);
    expect(one('[mcp_servers.files]\ncommand = "npx"\nargs = [\n  "-y",\n  "@modelcontextprotocol/server-filesystem", # here\n  \'.\',\n]\n[mcp_servers.files.env]\nROOT = "/srv"\n')).toEqual(FILES);
    expect(one('[mcp_servers.files]\ncommand = "npx"\nargs = ["-y", "@modelcontextprotocol/server-filesystem", "."]\nenv = { "ROOT" = "/srv" }')).toEqual(FILES);
  });
  test('a line that adds one, for Claude Code or Codex', () => {
    expect(one('claude mcp add --transport http github https://api.githubcopilot.com/mcp/ \\\n  --header "Authorization: Bearer ${GITHUB_TOKEN}"')).toEqual(GITHUB);
    expect(one('$ claude mcp add files -e ROOT=/srv -- npx -y @modelcontextprotocol/server-filesystem .')).toEqual(FILES);
    expect(one('codex mcp add files --env ROOT=/srv -- npx -y @modelcontextprotocol/server-filesystem .')).toEqual(FILES);
    expect(one(`claude mcp add-json github '{"type":"http","url":"https://api.githubcopilot.com/mcp/","headers":{"Authorization":"Bearer $GITHUB_TOKEN"}}'`)).toEqual(GITHUB);
    expect(readMcp('claude mcp add a https://a.example/mcp\nclaude mcp add b https://b.example/mcp').servers.map((s) => s.name)).toEqual(['a', 'b']);
  });
  test('a server alone, or without its outer braces, or in a code fence', () => {
    expect(one('"github": { "url": "https://api.githubcopilot.com/mcp/", "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" } }')).toEqual(GITHUB);
    expect(one('```json\n{ "url": "https://mcp.linear.app/mcp" }\n```')).toEqual({ name: 'linear', url: 'https://mcp.linear.app/mcp', unasked: false });
    expect(one('{"command":"npx","args":["-y","@playwright/mcp@latest"]}')).toMatchObject({ name: 'playwright', command: 'npx' });
    expect(one('{"command":"npx","args":["-y","@modelcontextprotocol/server-files","."]}')).toMatchObject({ name: 'files' });
  });
  test('a bridge to a URL is the URL', () => {
    expect(readMcp('{"mcpServers":{"linear":{"command":"npx","args":["-y","mcp-remote","https://mcp.linear.app/mcp"]}}}')).toMatchObject({ servers: [{ name: 'linear', url: 'https://mcp.linear.app/mcp' }], notes: [expect.stringContaining('without mcp-remote')] });
  });
});

describe('a token is never kept', () => {
  const SECRET = 'ghp_0123456789abcdefghijABCDEFGHIJ012345';
  test('one in a header or a variable becomes the name of a variable, and it says which to set', () => {
    const r = readMcp(JSON.stringify({ mcpServers: { github: { url: GITHUB.url, headers: { Authorization: `Bearer ${SECRET}` } }, db: { command: 'db-mcp', env: { DB_PASSWORD: 'hunter2', REGION: 'eu' } }, k: { url: 'https://k.example/mcp', headers: { 'X-API-Key': '<YOUR_KEY>' } } } }));
    expect(r.servers).toMatchObject([GITHUB, { env: { DB_PASSWORD: '${DB_PASSWORD}', REGION: 'eu' } }, { headers: { 'X-API-Key': '${K_API_KEY}' } }]);
    expect(r.notes).toEqual([expect.stringContaining('Set GITHUB_TOKEN'), expect.stringContaining('Set DB_PASSWORD'), expect.stringContaining('Set K_API_KEY')]);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(JSON.stringify(r)).not.toContain('hunter2');
  });
  test('one in an argument or a URL refuses the server, without repeating it', () => {
    for (const s of [{ command: 'x-mcp', args: ['--api-key', 'abc'] }, { command: 'x-mcp', args: [`--token=${SECRET}`] }, { command: 'x-mcp', args: [SECRET] }, { command: 'npx', args: ['mcp-remote', 'https://x.example', '--header', 'Authorization: Bearer abc'] }, { url: `https://x.example/mcp?token=${SECRET}` }]) {
      const r = readMcp(JSON.stringify({ mcpServers: { x: s } }));
      expect(r.servers).toEqual([]);
      expect(r.problems).toHaveLength(1);
      expect(JSON.stringify(r)).not.toContain(SECRET);
    }
  });
});

describe('what may be a secret is never kept, however it is written', () => {
  const S = ['hunter2', 'Zq8vR2mKx1pLw9Tn', '9f8e7d6c5b4a39281706f5e4d3c2b1a0'];
  const servers: Record<string, object> = {
    query: { url: `https://mcp.tavily.com/mcp/?tavilyApiKey=${S[1]}` }, query2: { url: `https://mcp.exa.ai/mcp?exaApiKey=hunter2` }, user: { url: 'https://hunter2@x.example/mcp' },
    path: { url: `https://mcp.firecrawl.dev/fc-${S[2]}/v2/mcp` }, path2: { url: `https://mcp.zapier.com/api/mcp/s/${S[1]}/mcp` }, encoded: { url: `https://x.example/mcp?q=${S[1].replace('Z', '%5A')}` },
    dsn: { command: 'x', env: { DATABASE_URL: 'postgres://admin:hunter2@host/app' } }, hook: { command: 'x', env: { SLACK_WEBHOOK_URL: `https://hooks.slack.com/services/T0/B0/${S[1]}` } },
    json: { command: 'x', env: { OPENAPI_MCP_HEADERS: `{"Authorization": "Bearer ${S[1]}"}` } }, pass: { command: 'x', env: { DB_PASS: 'hunter2', MYSQL_PWD: 'hunter2', THING: 'hunter2' } }, dollar: { command: 'x', env: { DB_PASSWORD: '$hunter2' } },
    pat: { url: 'https://x.example/mcp', headers: { 'X-PAT': 'hunter2', 'X-Pass': 'hunter2', Authorization: 'Basic hunter2' } },
    docker: { command: 'docker', args: ['run', '-e', 'DB_PASSWORD=hunter2', 'img'] }, env: { command: 'env', args: ['API_KEY=hunter2', 'npx', 'x'] }, sh: { command: 'sh', args: ['-c', 'API_KEY=hunter2 npx x'] }, sh2: { command: 'sh', args: ['-c', `curl -H "Authorization: hunter2" x`] },
    under: { command: 'x', args: ['--api_key=hunter2'] }, camel: { command: 'x', args: ['--clientSecret', 'hunter2'] }, key: { command: 'x', args: ['--key', 'hunter2'] }, p: { command: 'x', args: ['--pat', 'hunter2'] }, k: { command: 'x', args: ['-k', 'hunter2'] },
    conn: { command: 'x', args: ['--connection-string', 'Server=a;Password=hunter2'] }, conn2: { command: 'x', args: ['Server=a;Password=hunter2'] },
    redis: { command: 'x', args: ['redis://:hunter2@host'] }, slash: { command: 'x', args: ['postgresql://u:p/hunter2@host/db'] }, bare: { command: 'x', args: [S[1]] },
    command: { command: 'env API_KEY=hunter2 npx x' }, words: { command: 'API_KEY=hunter2 npx x' },
  };
  test.each(Object.entries(servers))('%s', (_, s) => {
    const r = readMcp(JSON.stringify({ mcpServers: { x: s } }));
    for (const v of S) expect(JSON.stringify(r)).not.toContain(v);
    expect(r.servers.length + r.problems.length).toBe(1);
    expect(r.notes.length + r.problems.length).toBeGreaterThan(0);
    expect(readMcp(`claude mcp add-json x '${JSON.stringify(s)}'`).servers).toEqual(r.servers);
  });
  test('a token where a variable\'s name goes', () => {
    const t = `ghp_${S[1]}`;
    for (const text of [`[mcp_servers.x]\nurl = "https://x.example/mcp"\nbearer_token_env_var = "${t}"`, `[mcp_servers.x]\ncommand = "x"\nenv_vars = ["${t}"]`, `claude mcp add x -e ${t} -- npx x`, `{"x":{"url":"https://x.example/mcp","headers":{"Authorization":"Bearer \${${t}}"}}}`]) {
      expect(JSON.stringify(readMcp(text).servers)).not.toContain(t);
    }
  });
  test('no two servers are given one variable for a key of each', () => {
    const r = readMcp(JSON.stringify({ mcpServers: { a: { url: 'https://a.example/mcp', headers: { 'X-API-Key': 'one' } }, b: { url: 'https://b.example/mcp', headers: { 'X-API-Key': 'two' } } } }));
    expect(r.servers).toMatchObject([{ headers: { 'X-API-Key': '${A_API_KEY}' } }, { headers: { 'X-API-Key': '${B_API_KEY}' } }]);
    expect(readMcp(JSON.stringify({ a: { command: 'a', env: { API_KEY: 'one' } }, b: { command: 'b', env: { API_KEY: 'two' } } })).notes).toContainEqual('a and b both read API_KEY, so they are given the same value.');
  });
});

describe('an ordinary configuration comes through as it is', () => {
  test('plain values are kept', () => {
    const env = { DB_NAME: 'my-database', MAX_TOKENS: '4000', AUTH_ENABLED: 'false', LOG_LEVEL: 'info', AWS_REGION: 'us-east-1', ROOT: '/Users/me/code', HOST: 'http://localhost:3000/v1', TOOLSETS: 'repos,issues', API_VERSION: '2025-06-18' };
    expect(readMcp(JSON.stringify({ mcpServers: { x: { command: 'npx', env } } }))).toEqual({ servers: [{ name: 'x', command: 'npx', env, unasked: false }], notes: [], problems: [] });
    expect(readMcp('{"x":{"url":"https://x.example/mcp?toolsets=repos,issues","headers":{"X-MCP-Readonly":"true","Accept":"application/json, text/event-stream"}}}')).toMatchObject({ servers: [{ headers: { 'X-MCP-Readonly': 'true', Accept: 'application/json, text/event-stream' } }], notes: [], problems: [] });
  });
  test.each([
    ['docker', 'run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'ghcr.io/github/github-mcp-server:latest'], ['uvx', 'mcp-server-sqlite', '--db-path', '/tmp/test.db'], ['npx', '-y', '@modelcontextprotocol/server-sequential-thinking@2025.7.1'],
    ['uv', '--directory', '/Users/me/src/server', 'run', 'main.py'], ['npx', '@playwright/mcp@latest', '--port', '8931', '--caps=vision,pdf'], ['npx', '-y', 'firebase-tools@latest', 'experimental:mcp'],
  ])('%s %s %s %s', (command, ...args) => {
    expect(readMcp(JSON.stringify({ mcpServers: { x: { command, args } } }))).toEqual({ servers: [{ name: 'x', command, args, unasked: false }], notes: [], problems: [] });
  });
  test('what a profile has no place for is said', () => {
    expect(readMcp('{"x":{"command":"x","cwd":"/srv","disabled":true,"timeout":5}}').notes).toEqual(['x: cwd, timeout aren\'t kept: a profile has no place for them.', 'x: it is turned off where this came from. Here it is on.']);
    expect(readMcp('{"x":{"command":"x","env":{"LOG_LEVEL":"${LOG_LEVEL:-info}"}}}').notes).toEqual([expect.stringContaining('LOG_LEVEL has no default')]);
    expect(readMcp('{"mcpServers":{"Google Drive":{"command":"a"},"google-drive":{"command":"b"}}}').servers.map((s) => s.name)).toEqual(['google-drive', 'google-drive-2']);
  });
  test('what no harness, or only one, would run is refused', () => {
    for (const s of ['{"x":{"type":"sse","url":"https://x.example/events"}}', '{"x":{"url":"https://x.example/sse"}}', 'claude mcp add --transport sse x https://x.example/events', '{"x":{"command":"npx","args":["mcp-remote","https://x.example/sse"]}}']) expect(readMcp(s)).toMatchObject({ servers: [], problems: [expect.stringContaining('SSE')] });
    expect(readMcp('{"x":{"command":"x","args":["${workspaceFolder}"]}}')).toMatchObject({ servers: [], problems: [expect.stringContaining('variable in it')] });
  });
  test('a command is read to its end and no further, with its options known', () => {
    expect(one('claude mcp add playwright npx @playwright/mcp@latest  # adds it\n\nnpx playwright install')).toMatchObject({ name: 'playwright', command: 'npx', args: ['@playwright/mcp@latest'] });
    expect(one('claude mcp add --transport http --client-id abc --callback-port 8080 my-server https://x.example/mcp')).toMatchObject({ name: 'my-server', url: 'https://x.example/mcp' });
    expect(readMcp('claude mcp add --novel x y z')).toMatchObject({ servers: [], problems: [expect.stringContaining('--novel')] });
  });
});

test('what holds no server says so, and nothing pasted says nothing', () => {
  expect(readMcp('  ')).toEqual({ servers: [], notes: [], problems: [] });
  expect(readMcp('hello there').problems).toEqual([expect.stringContaining('can\'t be read')]);
  expect(readMcp('{"a": 1}').problems).toEqual(['There is no MCP server in that.']);
  expect(readMcp('[mcp_servers.x]\ncommand = "unclosed').problems).toHaveLength(1);
  expect(readMcp('{"mcpServers":{"x":{"url":"http://far.example/mcp"}}}').problems).toEqual([expect.stringContaining('https')]);
  expect(readMcp('claude mcp add').problems).toHaveLength(1);
});

test('names are made a profile\'s, words are split as a shell does, and what is offered is what the service takes', () => {
  expect(serverName('GitHub MCP (official)')).toBe('github-mcp-official');
  expect(serverName('***')).toBe('server');
  expect(shellWords(`a "b c" 'd "e"' f\\ g ""`)).toEqual(['a', 'b c', 'd "e"', 'f g', '']);
  const all = COMMON_SERVERS.map((c) => c.server);
  expect(checkMcp(all)).toEqual(all);
  expect(reusable([{ name: 'a', mcp: [GITHUB] }, { name: 'b', mcp: [{ ...GITHUB, unasked: true }, FILES] }, { name: 'c' }], 'a', [])).toEqual([{ from: 'b', server: { ...GITHUB, unasked: true } }, { from: 'b', server: FILES }]);
  expect(reusable([{ name: 'b', mcp: [FILES] }], 'a', [FILES])).toEqual([]);
});

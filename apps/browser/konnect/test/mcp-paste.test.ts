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

describe('a secret with its name beside it is found wherever the two are', () => {
  const args: string[][] = [
    ['run', '--env=DB_PASSWORD=hunter2', 'img'], ['-e=API_KEY=hunter2'], ['--set=db.password=hunter2'], ['--header=X-Api-Key: hunter2'], ['--config={"apiKey":"hunter2"}'], ['--config', '{"db":{"password":"hunter2"}}'], ['--config', '{ "db": { "tokens": [ "hunter2" ] } }'],
    ['-c', 'npx -y db-mcp --password hunter2'], ['-lc', 'x --api-key "hunter2" y'], ['--db.password', 'hunter2'], ['--password', '-hunter2'], ['-c', 'x --config "{\\"apiKey\\":\\"hunter2\\"}"'], ['--password="no hunter2"'],
    ['root:hunter2@tcp(localhost:3306)/app'], ['root:p/hunter2@tcp(localhost:3306)/app'], ['admin:hunter2@db.example.com:5432/app'], ['--proxy', 'user:hunter2@proxy:80'], ['--user', 'admin:hunter2'], ['--user=admin:hunter2'],
    ['--dbpass', 'hunter2'], ['--dbpass=hunter2'], ['--accesskey', 'hunter2'], ['jdbc:sqlserver://h:1433;user=sa;password=hunter2'], ['https://x.example/token=hunter2/mcp'],
    ['Driver={ODBC Driver 18 for SQL Server};Server=h;UID=sa;PWD={hunter2}'], ['--server', 'name=a,url=https://x.example,token=hunter2'], ['//admin:hunter2@host/db'], ['-c', 'curl -uadmin:hunter2 x'], ['--login', 'admin:hunter2'], ['-c', 'x `y --password hunter2`'], ['/password:hunter2'], ['password[]=hunter2'],
    ['--connectionString', 'mongodb://u:hunter2@localhost/db'], ['--auth', 'hunter2'], ['--set', 'password', 'hunter2'], ['--header', 'X-Api-Key', 'hunter2'],
  ];
  test.each(args)('%s %s %s', (...a) => {
    const r = readMcp(JSON.stringify({ x: { command: 'x', args: a.filter((v) => typeof v === 'string') } }));
    expect(r).toMatchObject({ servers: [], problems: [expect.stringContaining('may hold a token')] });
    expect(JSON.stringify(r)).not.toContain('hunter2');
  });
  test('in a program written with its arguments, a path or not', () => {
    for (const command of ['/usr/local/bin/db-mcp --password hunter2', 'db-mcp --password hunter2']) expect(readMcp(JSON.stringify({ x: { command } }))).toMatchObject({ servers: [], problems: [expect.any(String)] });
  });
  test('in an address', () => {
    for (const url of ['https://x.example/token=hunter2/mcp', 'https://x.example/key/hunter2/mcp', 'https://x.example/mcp;key=hunter2', 'https://x.example,token=hunter2', 'https://x.example/auth-token/hunter2/mcp', 'https://x.example/authToken/hunter2', 'https://x.example/mcp?account_key=482913']) expect(readMcp(JSON.stringify({ x: { url } })), url).toMatchObject({ servers: [], problems: [expect.stringContaining('may hold a token')] });
    expect(readMcp('{"x":{"command":"x","env":{"DB_URL":"sqlserver://h:1433;user=sa;password=hunter2","J":"jdbc:sqlserver://h;password=hunter2"}}}').servers).toMatchObject([{ env: { DB_URL: '${DB_URL}', J: '${J}' } }]);
  });
  test('a number is a secret under a secret\'s name, unless it is a count of them', () => {
    const env = { ACCOUNT_PASSWORD: '4829136', ACCOUNT_PIN: '482913', PGPASS: 'letmein', ACCESSKEY: 'letmein', DB_PASSWORD: '$UMMER24' };
    expect(readMcp(JSON.stringify({ x: { command: 'x', env } })).servers[0]!.env).toEqual({ ACCOUNT_PASSWORD: '${ACCOUNT_PASSWORD}', ACCOUNT_PIN: '${ACCOUNT_PIN}', PGPASS: '${PGPASS}', ACCESSKEY: '${ACCESSKEY}', DB_PASSWORD: '${DB_PASSWORD}' });
    expect(readMcp('{"x":{"command":"x","args":["--account-password","482913"]}}').servers).toEqual([]);
    expect(readMcp('{"x":{"command":"x","args":["--max-tokens","4000","--token-limit=4000"]}}').servers).toHaveLength(1);
  });
  test('and one made at random with no name beside it, base64 too', () => {
    for (const t of ['wJalrXUtnFEMI/K7MDENG/bPxRfiCYzR8mQ2vLpT', 'aGVsbG8+d29ybGQ/Zm9vYmFy1x9Kq2Vw', 'qwmzkxjvhtplbncrydgfsaowuieq']) expect(readMcp(JSON.stringify({ x: { command: 'x', args: [t] } })).servers, t).toEqual([]);
  });
});

describe('nothing is dropped or altered in silence', () => {
  const said = (text: string) => { const r = readMcp(text); return [...r.notes, ...r.problems].join('\n'); };
  test.each([
    ['{"x":{"url":"https://x.example/mcp","env":{"API_KEY":"hunter2"}}}', 'API_KEY isn\'t kept'], ['[mcp_servers.x]\nurl = "https://x.example/mcp"\n[mcp_servers.x.env]\nAPI_KEY = "a"', 'API_KEY isn\'t kept'], ['claude mcp add --transport http x https://x.example/mcp -e API_KEY=hunter2', 'API_KEY isn\'t kept'],
    ['{"x":{"command":"npx","args":["foo"],"headers":{"X-A":"b"}}}', 'headers isn\'t kept'], ['claude mcp add x --header "X-A: b" -- npx foo', 'headers isn\'t kept'], ['{"x":{"command":"npx","args":["mcp-remote","https://x.example/mcp"],"env":{"A_B":"c"}}}', 'A_B isn\'t kept'],
    ['{"x":{"url":"https://x.example/mcp","command":"npx","args":["foo"]}}', 'command, args aren\'t kept'], ['{"x":{"command":"npx","args":"-y foo"}}', 'aren\'t a list'], ['{"x":{"command":"npx","args":["a",null]}}', 'aren\'t all text'], ['{"x":{"command":"x","env":{"A":null,"B":{}}}}', 'A is left out'],
    ['{"mcpServers":{"a":{"command":"a"},"b":{"type":"http","endpoint":"https://b.example"}}}', 'b: it has neither'], ['claude mcp add a https://a.example/mcp\nclaude mcp add-json b \'{"url\'', 'b: its JSON'], ['claude mcp add a https://a.example/mcp more', 'more after its address'],
    ['claude mcp add a https://a.example/mcp\nThen run claude mcp add b https://b.example/mcp', 'Another line'],
    ['{"x":{"command":"x","env":["A=b"]}}', 'its env isn\'t'], ['{"x":{"command":"x","env":"A=b"}}', 'its env isn\'t'], ['{"x":{"command":"x","env_vars":"A"}}', 'its env_vars isn\'t'], ['{"x":{"url":"https://x.example/mcp","headers":["A: b"]}}', 'its headers isn\'t'],
    ['claude mcp add x https://x.example/mcp\n  --header "X-Region: eu"', 'starts with an option'], ['claude mcp add x https://x.example/mcp?region=eu&project=abc', 'needs quotes'], ['claude mcp add x -- npx foo | tee log', 'isn\'t read'],
    ['claude mcp add a https://a.example/mcp\n{"mcpServers":{"b":{"command":"b"}}}', 'Another line'], ['claude mcp add a https://a.example/mcp\ngemini mcp add b https://b.example/mcp', 'Another line'], ['{"x":{"type":"ws","url":"https://x.example/mcp"}}', 'WebSocket'], ['{"x":{"url":"https://x.example/mcp","serverUrl":"https://y.example/mcp"}}', 'more than one address'], ['{"x":{"command":"cd /srv && npx foo"}}', 'a line for a shell'], ['claude mcp add a -- npx "foo', 'isn\'t closed'],
    ['claude mcp add --transport http --client-secret hunter2 x https://x.example/mcp', '--client-secret takes no value'],
  ])('%s', (text, says) => { expect(said(text)).toContain(says); expect(said(text)).not.toContain('hunter2'); });
  test('every server is read, wherever it is listed', () => {
    expect(readMcp('{"mcpServers":{"a":{"command":"a"}},"servers":{"b":{"command":"b"}}}').servers.map((s) => s.name)).toEqual(['a', 'b']);
    expect(one('claude mcp add x https://x.example/mcp --header "X-Region: eu" "X-Project: abc"')).toMatchObject({ headers: { 'X-Region': 'eu', 'X-Project': 'abc' } });
    expect(one('sudo claude mcp add x https://x.example/mcp')).toMatchObject({ name: 'x' });
    expect(readMcp('If you\'re using Claude Code:\nclaude mcp add a https://a.example/mcp\nIf you\'re on b:\nclaude mcp add b https://b.example/mcp')).toMatchObject({ servers: [{ name: 'a' }, { name: 'b' }], problems: [] });
  });
  test('what a shell would have filled in is refused in a command, and named in a header', () => {
    for (const a of ['uvx serena --project "$(pwd)"', 'npx fs ~/Documents', 'docker run --volume=$PWD:/w img', 'npx fs `pwd`', 'npx fs "$HOME/x"', 'npx fs ${HOME}']) expect(readMcp(`claude mcp add x -- ${a}`), a).toMatchObject({ servers: [], problems: [expect.stringContaining('variable in it')] });
    expect(readMcp('claude mcp add x -e API_KEY=$(op read op://v/i/f) -- npx foo').servers).toMatchObject([{ command: 'npx', args: ['foo'], env: { API_KEY: '${API_KEY}' } }]);
    expect(one(`claude mcp add x -- sh -c 'npx foo $HOME'`)).toMatchObject({ args: ['-c', 'npx foo $HOME'] });
    expect(JSON.stringify(readMcp('claude mcp add x https://x.example/mcp -H "X-Dir: $HOME/x"'))).not.toMatch(/\ue000/);
  });
  test('a program on Windows keeps its folders, and an empty key is asked for', () => {
    expect(one('{"x":{"command":"node_modules\\\\.bin\\\\foo.cmd --stdio"}}')).toMatchObject({ command: 'node_modules\\.bin\\foo.cmd', args: ['--stdio'] });
    expect(readMcp('{"x":{"command":"%APPDATA%\\\\npm\\\\foo.cmd"}}').problems).toHaveLength(1);
    expect(readMcp('{"x":{"command":"x","env":{"API_KEY":"","LOG_LEVEL":""}}}')).toMatchObject({ servers: [{ env: { API_KEY: '${API_KEY}' } }], notes: [expect.stringContaining('Set API_KEY'), expect.stringContaining('LOG_LEVEL is left out')] });
  });
  test('a big paste is read without holding the page up', () => {
    const at = performance.now();
    readMcp(JSON.stringify({ x: { command: 'x', args: ['a'.repeat(60_000), 'a:='.repeat(5_000)] } }));
    readMcp(JSON.stringify({ x: { command: 'x', args: ['QUJD'.repeat(15_000)] } }));
    // The most that is looked through, made of what patterns are slowest on.
    for (const u of [':', '=:', 'a:=', 'a://:', 'key: ', '"', 'a@', '/']) { const s = u.repeat(1000 / u.length); readMcp(JSON.stringify({ x: { command: 'x', args: Array(20).fill(s) }, y: { url: `https://x.example/${s.slice(20)}` }, z: { command: 'x', env: { A: s } } })); }
    expect(performance.now() - at).toBeLessThan(1000);
    for (const odd of ['{"command":[{"toString":1}]}', '{"url":"https://x.example/mcp","type":{"toString":1}}']) expect(() => readMcp(odd)).not.toThrow();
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
    ['docker', 'run', '-u', '1000:1000', '-p', '8080:80', '-v', '/srv/a:/b', `ghcr.io/x/token-server:1.2@sha256:${'0a'.repeat(32)}`], ['npx', '-y', 'npm:foo@1.2.3', '--no-auth', 'server.js'], ['uvx', '--from', 'git+https://github.com/oraios/serena', 'serena', 'start-mcp-server', '--context', 'ide-assistant'],
    ['npx', 'x', '--token-file', '/run/token', '--no-auth', '--verbose', '--key-path=/etc/key.pem'], ['npx', '-y', '@supabase/mcp-server-supabase@latest', '--read-only', '--project-ref=abc'], ['python', '-m', 'server', '--registry', 'https://registry.npmjs.org/'],
    ['npx', 'x', '--config', '{"package":"@scope/x"}'], ['npx', 'x', '--config', '{"email":"me@x.example"}'], ['npx', '-y', 'github:foo/bar@v1.2'], ['docker', 'run', '--user', 'node:node', 'img'], ['uvx', '--from', 'git+https://github.com/turnkey/mcp-server', 'x'], ['npx', 'x', 'https://x.example/session/default/mcp', 'https://auth.example.com:8443/mcp'],
    ['npx', '-y', 'mongodb-mcp-server', '--connectionString', 'mongodb://localhost:27017/db'], ['npx', 'x', '--auth', 'none', '--auth-timeout', '60', '--model', 'claude-3-5-sonnet-20241022'],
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

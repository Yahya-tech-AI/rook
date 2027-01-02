import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'rook.js');

function runCli(args, { cwd, env, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: '1', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input ?? '');
  });
}

async function startMockServer({ replies = [], models = ['mock'] } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: models.map((id) => ({ id, object: 'model' })) }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const json = JSON.parse(body || '{}');
        requests.push({ path: req.url, headers: req.headers, body: json });
        const next = replies.shift();
        if (!next) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Mock ran out of replies.' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'mock-completion',
          model: json.model,
          choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(next) }, finish_reason: 'stop' }],
        }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Not found' } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('CLI runs a one-shot task end to end against an OpenAI-compatible mock endpoint', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  const workspace = path.join(base, 'work');
  const home = path.join(base, 'home');
  await fs.mkdir(workspace);
  await fs.mkdir(home);
  await fs.writeFile(path.join(workspace, 'input.txt'), 'hello\n');
  t.after(async () => fs.rm(base, { recursive: true, force: true }));

  const mock = await startMockServer({
    replies: [
      { thinking: 'Read input.txt first.', tool: 'read_file', args: { path: 'input.txt' } },
      { thinking: 'Write the result file.', tool: 'write_file', args: { path: 'output.txt', content: 'from mock\n' } },
      { thinking: 'Run a small check.', tool: 'run_command', args: { command: 'node -e "console.log(6 * 7)"' } },
      { thinking: 'Done.', answer: 'Created output.txt and ran the check.' },
    ],
  });
  t.after(() => mock.close());

  const result = await runCli(
    ['--offline', '--yes', '--base-url', mock.baseUrl, '--model', 'mock', 'Create output.txt from input.txt'],
    { cwd: workspace, env: { ROOK_HOME: home, ARK_API_KEY: '', ROOK_API_KEY: '' } },
  );

  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Created output\.txt and ran the check\./);
  assert.match(result.stdout, /read_file\s+input\.txt/);
  assert.match(result.stdout, /write_file\s+output\.txt/);
  assert.match(result.stdout, /run_command\s+node -e/);
  assert.equal(await fs.readFile(path.join(workspace, 'output.txt'), 'utf8'), 'from mock\n');
  assert.equal(mock.requests.length, 4);
  assert.equal(mock.requests[0].headers.authorization, 'Bearer ollama');
  assert.equal(mock.requests[0].body.model, 'mock');
  assert.equal(mock.requests[0].body.messages[0].role, 'system');
  const config = JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8'));
  assert.equal(config.profiles.local.model, 'qwen3:4b');
  assert.equal(config.profiles.online.apiKeyEnv, 'ARK_API_KEY');
});

test('CLI refuses online mode without a key and points to the fix', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const result = await runCli(['--online', 'hello'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /No API key for the online profile/);
  assert.match(result.stderr, /ARK_API_KEY/);
  assert.match(result.stderr, /rook --offline/);
});

test('CLI reports a clear error when the offline endpoint is not running', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const result = await runCli(['--offline', '--yes', '--base-url', 'http://127.0.0.1:9/v1', '--model', 'mock', 'say hi'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Cannot reach the local model/);
  assert.match(result.stderr, /ollama pull mock/);
});

test('rook doctor passes with an offline endpoint that lists the model', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const mock = await startMockServer({ models: ['mock', 'other'] });
  t.after(() => mock.close());

  const result = await runCli(['--offline', '--base-url', mock.baseUrl, '--model', 'mock', 'doctor'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Endpoint reachable \(2 models listed\)/);
  assert.match(result.stdout, /Model "mock" is available/);
  assert.match(result.stdout, /Ready\./);
});

test('rook doctor fails when the offline model is missing and shows the pull command', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const mock = await startMockServer({ models: ['other'] });
  t.after(() => mock.close());

  const result = await runCli(['--offline', '--base-url', mock.baseUrl, '--model', 'qwen3:4b', 'doctor'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /is not in the local list/);
  assert.match(result.stdout, /ollama pull qwen3:4b/);
  assert.match(result.stdout, /Not ready yet/);
});

test('online mode auto-selects when ARK_API_KEY exists, and config hides the key value', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const result = await runCli(['config'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: 'super-secret-test-key', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Mode\s+auto/);
  assert.match(result.stdout, /API key\s+set \(ARK_API_KEY\)/);
  assert.doesNotMatch(result.stdout + result.stderr, /super-secret-test-key/);
});

test('rook models lists the endpoint models and marks the current one', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const mock = await startMockServer({ models: ['mock', 'other'] });
  t.after(() => mock.close());

  const result = await runCli(['--offline', '--base-url', mock.baseUrl, '--model', 'mock', 'models'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /\* mock/);
  assert.match(result.stdout, /other/);
  assert.match(result.stdout, /2 models\. \* is the current model \(mock\)/);
});

test('rook help lists models, tiers, uninstall, and --purge', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const result = await runCli(['--help'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /rook models/);
  assert.match(result.stdout, /rook tiers/);
  assert.match(result.stdout, /--tier <level>/);
  assert.match(result.stdout, /rook uninstall/);
  assert.match(result.stdout, /--purge/);
});

test('rook tiers lists the three local model tiers', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const result = await runCli(['tiers'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /low\s+qwen3:4b\s+2\.6 GB\s+Low-memory computers/);
  assert.match(result.stdout, /mid\s+qwen3:8b\s+5\.2 GB\s+Mid-range computers/);
  assert.match(result.stdout, /high\s+qwen3-coder:30b\s+19 GB\s+High-end computers/);
  assert.match(result.stdout, /rook --tier low\|mid\|high/);
});

test('--tier high runs the local high-end model and leaves the config default alone', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const mock = await startMockServer({ replies: [{ answer: 'High-end tier answered.' }] });
  t.after(() => mock.close());
  const home = path.join(base, 'home');
  const result = await runCli(
    ['--yes', '--tier', 'high', '--base-url', mock.baseUrl, 'say hi'],
    { cwd: base, env: { ROOK_HOME: home, ARK_API_KEY: '', ROOK_API_KEY: '' } },
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].body.model, 'qwen3-coder:30b');
  assert.match(result.stdout, /High-end tier answered\./);
  const config = JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8'));
  assert.equal(config.profiles.local.model, 'qwen3:4b');
});

test('ROOK_TIER selects the local tier and an unknown --tier is a usage error', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const bad = await runCli(['--tier', 'ultra', 'hello'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--tier must be low, mid, or high/);

  const mock = await startMockServer({ models: ['qwen3:8b'] });
  t.after(() => mock.close());
  const doctor = await runCli(['doctor'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: 'test-key', ROOK_TIER: 'mid', ROOK_BASE_URL: mock.baseUrl },
  });
  assert.equal(doctor.code, 0, doctor.stdout + doctor.stderr);
  assert.match(doctor.stdout, /Model\s+qwen3:8b/);
  assert.match(doctor.stdout, /Tier\s+mid \(Mid-range computers, 16 GB RAM\)/);
});

test('rook uninstall refuses to remove a repo or unpacked copy', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const result = await runCli(['uninstall', '--yes'], {
    cwd: base,
    env: { ROOK_HOME: path.join(base, 'home'), ARK_API_KEY: '', ROOK_API_KEY: '' },
  });
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /not installed/);
  assert.ok(await fs.stat(BIN).then(() => true), 'the repo CLI must not be removed');
});

test('malformed config JSON gives a clear error', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-cli-')));
  t.after(async () => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(home, 'config.json'), '{ not json');
  const result = await runCli(['config'], { cwd: base, env: { ROOK_HOME: home } });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /not valid JSON/);
});

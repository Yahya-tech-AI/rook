import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTools } from '../src/tools.js';

async function setup() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'rook-tools-'));
  const workspace = path.join(base, 'work');
  const outside = path.join(base, 'outside');
  await fs.mkdir(workspace);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.txt'), 'secret');
  const root = await fs.realpath(workspace);
  return { base, workspace: root, outside, tools: createTools({ workspace: root, config: { shellTimeoutSeconds: 10 } }) };
}

test('write_file, read_file, and replace_in_file work together', async (t) => {
  const { tools } = await setup();
  t.after(async () => {});

  const wrote = await tools.write_file.run({ path: 'notes/plan.md', content: 'line one\nline two\nline three\n' });
  assert.equal(wrote.ok, true);
  assert.match(wrote.output, /Created notes\/plan\.md/);

  const read = await tools.read_file.run({ path: 'notes/plan.md', start_line: 2, end_line: 3 });
  assert.match(read.output, /lines 2–3 of 3/);
  assert.match(read.output, /line two\nline three/);

  const edited = await tools.replace_in_file.run({
    path: 'notes/plan.md',
    old_text: 'line two',
    new_text: 'line 2',
  });
  assert.equal(edited.ok, true);
  assert.match(edited.output, /Replaced 1 occurrence/);

  const after = await tools.read_file.run({ path: 'notes/plan.md' });
  assert.match(after.output, /line 2/);
  assert.doesNotMatch(after.output, /line two/);
});

test('replace_in_file rejects missing and ambiguous matches', async () => {
  const { tools } = await setup();
  await tools.write_file.run({ path: 'dup.txt', content: 'same\nsame\n' });
  await assert.rejects(() => tools.replace_in_file.run({ path: 'dup.txt', old_text: 'same', new_text: 'new' }), /appears 2 times/);
  await assert.rejects(() => tools.replace_in_file.run({ path: 'dup.txt', old_text: 'missing', new_text: 'new' }), /not found/);
});

test('replace_in_file preserves CRLF line endings', async () => {
  const { workspace, tools } = await setup();
  await fs.writeFile(path.join(workspace, 'win.txt'), 'alpha\r\nbeta\r\n');
  await tools.replace_in_file.run({ path: 'win.txt', old_text: 'beta', new_text: 'gamma' });
  const raw = await fs.readFile(path.join(workspace, 'win.txt'), 'utf8');
  assert.equal(raw, 'alpha\r\ngamma\r\n');
});

test('paths outside the workspace are blocked', async () => {
  const { workspace, outside, tools } = await setup();
  await assert.rejects(() => tools.read_file.run({ path: '../outside/secret.txt' }), /outside the workspace/);
  await assert.rejects(() => tools.read_file.run({ path: path.join(outside, 'secret.txt') }), /outside the workspace/);
  await assert.rejects(() => tools.write_file.run({ path: '../escape.txt', content: 'no' }), /outside the workspace/);
  const escaped = await fs.stat(path.join(outside, '..', 'escape.txt')).catch(() => null);
  assert.equal(escaped, null);
  assert.equal((await fs.readFile(path.join(workspace, '..', 'outside', 'secret.txt'), 'utf8')), 'secret');
});

test('symlinks that point outside the workspace are blocked', async (t) => {
  const { workspace, outside, tools } = await setup();
  try {
    await fs.symlink(outside, path.join(workspace, 'link'), 'dir');
  } catch {
    t.skip('symlinks are not available here');
    return;
  }
  await assert.rejects(() => tools.read_file.run({ path: 'link/secret.txt' }), /outside the workspace/);
  await assert.rejects(() => tools.write_file.run({ path: 'link/new.txt', content: 'no' }), /outside the workspace/);
});

test('list_files skips build and dependency folders and respects depth', async () => {
  const { workspace, tools } = await setup();
  await fs.mkdir(path.join(workspace, 'src', 'deep'), { recursive: true });
  await fs.mkdir(path.join(workspace, 'node_modules', 'pkg'), { recursive: true });
  await fs.mkdir(path.join(workspace, '.git'), { recursive: true });
  await fs.writeFile(path.join(workspace, 'src', 'a.js'), 'a');
  await fs.writeFile(path.join(workspace, 'src', 'deep', 'b.js'), 'b');
  await fs.writeFile(path.join(workspace, 'node_modules', 'pkg', 'index.js'), 'x');
  await fs.writeFile(path.join(workspace, '.git', 'HEAD'), 'x');

  const shallow = await tools.list_files.run({ path: '.', depth: 1 });
  assert.match(shallow.output, /src\//);
  assert.doesNotMatch(shallow.output, /src\/a\.js/);
  assert.doesNotMatch(shallow.output, /node_modules/);
  assert.doesNotMatch(shallow.output, /\.git/);

  const deeper = await tools.list_files.run({ path: '.', depth: 3 });
  assert.match(deeper.output, /src\/a\.js/);
  assert.match(deeper.output, /src\/deep\/b\.js/);
  assert.doesNotMatch(deeper.output, /node_modules/);
});

test('search_files finds matches in text files and skips ignored folders', async () => {
  const { workspace, tools } = await setup();
  await fs.mkdir(path.join(workspace, 'src'));
  await fs.mkdir(path.join(workspace, 'node_modules'));
  await fs.writeFile(path.join(workspace, 'src', 'app.js'), 'export function helloWorld() {}\n');
  await fs.writeFile(path.join(workspace, 'node_modules', 'lib.js'), 'function helloWorld() {}\n');
  await fs.writeFile(path.join(workspace, 'bin.dat'), Buffer.from([0, 1, 2, 3]));

  const result = await tools.search_files.run({ pattern: 'helloworld' });
  assert.match(result.output, /src\/app\.js:1:/);
  assert.doesNotMatch(result.output, /node_modules/);
  assert.match(result.note, /1 match/);

  const none = await tools.search_files.run({ pattern: 'nothing-here' });
  assert.match(none.output, /No matches/);
  await assert.rejects(() => tools.search_files.run({ pattern: '(' }), /Invalid regular expression/);
});

test('run_command returns output, exit codes, and timeout notes', async () => {
  const { tools } = await setup();
  const ok = await tools.run_command.run({ command: 'node -e "console.log(6 * 7)"' });
  assert.equal(ok.ok, true);
  assert.match(ok.output, /42/);
  assert.match(ok.output, /Exit code: 0/);

  const bad = await tools.run_command.run({ command: 'node -e "process.exit(3)"' });
  assert.equal(bad.ok, false);
  assert.match(bad.output, /Exit code: 3/);

  const slow = await tools.run_command.run({ command: 'node -e "setTimeout(() => {}, 5000)"', timeout_seconds: 1 });
  assert.equal(slow.ok, false);
  assert.match(slow.output, /Stopped after the 1s timeout/);
});

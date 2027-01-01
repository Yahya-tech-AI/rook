import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectInstall, removeRookPathBlock } from '../src/uninstall.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('removeRookPathBlock removes the bash and fish blocks and keeps other lines', () => {
  const bash = 'export FOO=1\n\n# rook path\nexport PATH="$HOME/.local/bin:$PATH"\nexport BAR=2\n';
  const bashResult = removeRookPathBlock(bash);
  assert.equal(bashResult.changed, true);
  assert.equal(bashResult.text, 'export FOO=1\nexport BAR=2\n');
  assert.doesNotMatch(bashResult.text, /rook path/);
  assert.doesNotMatch(bashResult.text, /\.local\/bin/);

  const fish = 'set -gx FOO 1\n\n# rook path\nfish_add_path "$HOME/.local/bin"\n';
  const fishResult = removeRookPathBlock(fish);
  assert.equal(fishResult.changed, true);
  assert.equal(fishResult.text, 'set -gx FOO 1\n');

  const untouched = '# rook path\nsomething else\n';
  const untouchedResult = removeRookPathBlock(untouched);
  assert.equal(untouchedResult.changed, false);
  assert.equal(untouchedResult.text, untouched);
});

test('detectInstall refuses a repo or unpacked bundle', () => {
  assert.equal(detectInstall({ appRoot: ROOT, platform: 'linux', env: {}, home: os.tmpdir() }), null);
  assert.equal(detectInstall({ appRoot: path.join(ROOT, 'app'), platform: 'linux', env: {}, home: os.tmpdir() }), null);
  assert.equal(detectInstall({ appRoot: '/tmp/rook-0.1.0/app', platform: 'win32', env: {}, home: os.tmpdir() }), null);
});

test('detectInstall finds the Windows uninstaller in the install folder', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-detect-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const appRoot = path.join(base, 'app');
  fs.mkdirSync(path.join(appRoot, 'bin'), { recursive: true });
  assert.equal(detectInstall({ appRoot, platform: 'win32', env: {}, home: base }), null);
  fs.writeFileSync(path.join(base, 'uninstall.ps1'), '# uninstall\n');
  let found = detectInstall({ appRoot, platform: 'win32', env: {}, home: base });
  assert.equal(found?.kind, 'windows');
  assert.equal(found.uninstaller, path.join(base, 'uninstall.ps1'));
  fs.writeFileSync(path.join(base, 'uninstall.exe'), 'MZ');
  found = detectInstall({ appRoot, platform: 'win32', env: {}, home: base });
  assert.equal(found.uninstaller, path.join(base, 'uninstall.exe'));
});

test('detectInstall finds a Unix install only when the launcher points at it', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-detect-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const appRoot = path.join(home, '.local', 'share', 'rook', 'app');
  fs.mkdirSync(path.join(appRoot, 'bin'), { recursive: true });
  const launcher = path.join(home, '.local', 'bin', 'rook');
  fs.mkdirSync(path.dirname(launcher), { recursive: true });
  fs.writeFileSync(launcher, `#!/bin/sh\nexec node "${path.join(appRoot, 'bin', 'rook.js')}" "$@"\n`);
  const found = detectInstall({ appRoot, platform: 'linux', env: { HOME: home }, home });
  assert.equal(found?.kind, 'unix');
  assert.equal(found.installDir, path.join(home, '.local', 'share', 'rook'));
  assert.equal(found.launcher, launcher);
});

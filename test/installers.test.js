import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const DOWNLOADS = path.join(ROOT, 'site', 'downloads');
const EXE = path.join(DOWNLOADS, `rook-${VERSION}-windows-setup.exe`);
const ARCHIVE = path.join(DOWNLOADS, `rook-${VERSION}-macos-linux.tar.gz`);
const NSI = path.join(ROOT, 'site', 'installer', 'windows', 'rook-setup.nsi');
const PS1 = path.join(ROOT, 'site', 'installer', 'windows', 'install.ps1');
const SH = path.join(ROOT, 'site', 'installer', 'unix', 'install.sh');

const isWindows = process.platform === 'win32';

function parseTarGz(file) {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  const entries = [];
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const text = (start, end) => header.subarray(start, end).toString('utf8').replace(/\0.*$/, '').trim();
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const size = parseInt(text(124, 136) || '0', 8);
    const mode = parseInt(text(100, 108) || '0', 8);
    entries.push({ name, size, mode });
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function extractArchive(dest) {
  fs.mkdirSync(dest, { recursive: true });
  const result = spawnSync('tar', ['-xzf', ARCHIVE, '-C', dest], { encoding: 'utf8' });
  assert.equal(result.status, 0, `tar failed: ${result.stderr}`);
  return path.join(dest, `rook-${VERSION}`);
}

function findPowerShell() {
  const candidates = [];
  if (process.env.ROOK_PWSH) candidates.push(process.env.ROOK_PWSH);
  candidates.push(isWindows ? 'powershell' : 'pwsh', 'pwsh');
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return '';
}

test('installer sources are ASCII', () => {
  for (const file of [NSI, PS1, SH]) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/[^\x00-\x7F]/.test(text), `${path.relative(ROOT, file)} has non-ASCII characters`);
  }
});

test('Windows setup .exe is a PE file', () => {
  const bytes = fs.readFileSync(EXE);
  assert.equal(bytes.subarray(0, 2).toString('ascii'), 'MZ');
  const peOffset = bytes.readUInt32LE(0x3c);
  assert.equal(bytes.subarray(peOffset, peOffset + 4).toString('ascii'), 'PE\0\0');
  assert.ok(bytes.length > 100 * 1024, 'the setup .exe is too small');
});

test('macOS/Linux archive has the installer, guide, and app files', () => {
  const entries = parseTarGz(ARCHIVE);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const bundle = `rook-${VERSION}`;
  assert.equal(byName.get(`${bundle}/INSTALL.txt`)?.mode, 0o644);
  assert.equal(byName.get(`${bundle}/install.sh`)?.mode, 0o755);
  assert.equal(byName.get(`${bundle}/app/bin/rook.js`)?.mode, 0o755);
  assert.equal(byName.get(`${bundle}/app/package.json`)?.mode, 0o644);
  assert.ok(byName.has(`${bundle}/app/src/cli.js`));
  assert.equal(byName.has(`${bundle}/app/install.ps1`), false);
});

test('Windows setup .exe and PowerShell fallback use the same default folder and Ollama install', () => {
  const nsi = fs.readFileSync(NSI, 'utf8');
  const ps1 = fs.readFileSync(PS1, 'utf8');
  for (const text of [nsi, ps1]) {
    assert.match(text, /https:\/\/ollama\.com\/download\/OllamaSetup\.exe/);
    assert.match(text, /\/VERYSILENT/);
    assert.match(text, /\/SUPPRESSMSGBOXES/);
  }
  assert.match(nsi, /MUI_PAGE_DIRECTORY/);
  assert.match(nsi, /InstallDir "\$PROGRAMFILES64\\Rook"/);
  assert.match(ps1, /Join-Path \$env:ProgramFiles 'Rook'/);
  assert.match(ps1, /Read-Host/);
  assert.match(ps1, /ROOK_INSTALL_DIR/);
  assert.match(ps1, /WindowsBuiltInRole\]::Administrator/);
  assert.match(ps1, /SetEnvironmentVariable\('Path', \$newPath, 'Machine'\)/);
  assert.match(ps1, /New-ItemProperty -Path \$RookKey -Name 'OldPath'/);
  assert.match(ps1, /uninstall\.ps1/);
});

test('PowerShell fallback scripts parse', (t) => {
  const pwsh = findPowerShell();
  if (!pwsh) {
    t.skip('PowerShell is not available');
    return;
  }
  const ps1Text = fs.readFileSync(PS1, 'utf8');
  const hereString = ps1Text.match(/\$uninstallScript = @'\r?\n([\s\S]*?)\r?\n'@/);
  assert.ok(hereString, 'the uninstaller here-string was not found in install.ps1');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-ps1-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const uninstallPath = path.join(dir, 'uninstall.ps1');
  fs.writeFileSync(uninstallPath, hereString[1]);
  const command = [
    '$failed = $false',
    'foreach ($file in @($env:ROOK_PS1, $env:ROOK_UNINSTALL_PS1)) {',
    '  $errors = $null',
    '  $tokens = $null',
    '  $ast = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)',
    '  if ($errors -and $errors.Count -gt 0) {',
    '    $errors | ForEach-Object { Write-Output ("{0}: {1}" -f $file, $_.Message) }',
    '    $failed = $true',
    '  }',
    '}',
    'if ($failed) { exit 1 }',
    'exit 0',
  ].join('\n');
  const result = spawnSync(pwsh, ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    env: { ...process.env, ROOK_PS1: PS1, ROOK_UNINSTALL_PS1: uninstallPath },
  });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});

test('macOS/Linux installer installs into a clean HOME', { skip: isWindows }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-install-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bundle = extractArchive(path.join(home, 'bundle'));
  const env = { HOME: home, PATH: process.env.PATH, SHELL: '/bin/sh', ROOK_MODELS: 'none' };
  const result = spawnSync('sh', [path.join(bundle, 'install.sh')], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);

  const installed = path.join(home, '.local', 'share', 'rook', 'app', 'bin', 'rook.js');
  const launcher = path.join(home, '.local', 'bin', 'rook');
  assert.ok(fs.existsSync(installed), 'the app was not installed');
  assert.ok(fs.existsSync(launcher), 'the launcher was not created');

  const version = spawnSync(launcher, ['--version'], { env, encoding: 'utf8' });
  assert.equal(version.status, 0, `${version.stdout}${version.stderr}`);
  assert.match(version.stdout, new RegExp(VERSION.replace(/\./g, '\\.')));

  const profile = path.join(home, '.profile');
  const profileText = fs.existsSync(profile) ? fs.readFileSync(profile, 'utf8') : '';
  assert.match(profileText, /# rook path/);
});

test('macOS/Linux installer queues models when Ollama is missing', { skip: isWindows }, (t) => {
  const pathWithoutOllama = [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter);
  const probe = spawnSync('sh', ['-c', 'command -v ollama'], { env: { PATH: pathWithoutOllama }, encoding: 'utf8' });
  if (probe.status === 0) {
    t.skip('Ollama is on PATH, so the missing-Ollama path cannot run');
    return;
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-install-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bundle = extractArchive(path.join(home, 'bundle'));
  const env = { HOME: home, PATH: pathWithoutOllama, SHELL: '/bin/sh', ROOK_MODELS: 'qwen3:8b,qwen3:4b' };
  const result = spawnSync('sh', [path.join(bundle, 'install.sh')], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);

  const pullScript = path.join(home, '.local', 'share', 'rook', 'pull-models.sh');
  assert.ok(fs.existsSync(pullScript), 'pull-models.sh was not written');
  const text = fs.readFileSync(pullScript, 'utf8');
  assert.match(text, /ollama pull qwen3:4b/);
  assert.match(text, /ollama pull qwen3:8b/);
  const config = path.join(home, '.rook', 'config.json');
  assert.ok(fs.existsSync(config), 'the default model config was not written');
  assert.match(fs.readFileSync(config, 'utf8'), /"model": "qwen3:8b"/);
});

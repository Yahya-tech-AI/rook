import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
const ZIP = path.join(DOWNLOADS, `rook-${VERSION}-windows.zip`);
const NSI = path.join(ROOT, 'site', 'installer', 'windows', 'rook-setup.nsi');
const PS1 = path.join(ROOT, 'site', 'installer', 'windows', 'install.ps1');
const CMD = path.join(ROOT, 'site', 'installer', 'windows', 'install-windows.cmd');
const ROOK_CMD = path.join(ROOT, 'site', 'installer', 'windows', 'rook.cmd');
const ICO = path.join(ROOT, 'brand', 'rook.ico');
const SH = path.join(ROOT, 'site', 'installer', 'unix', 'install.sh');
const BUILD = path.join(ROOT, 'scripts', 'build-installers.mjs');
const WINGET = path.join(ROOT, 'packaging', 'winget', 'manifests', 'r', 'Rook', 'Rook', VERSION);

const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';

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

function parseZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'zip end record not found');
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n += 1) {
    assert.equal(buf.readUInt32LE(offset), 0x02014b50, 'bad zip central directory entry');
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(data.length, size, `zip entry size mismatch for ${name}`);
    entries.push({ name, data });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractArchive(dest) {
  fs.mkdirSync(dest, { recursive: true });
  const result = spawnSync('tar', ['-xzf', ARCHIVE, '-C', dest], { encoding: 'utf8' });
  assert.equal(result.status, 0, `tar failed: ${result.stderr}`);
  return path.join(dest, `rook-${VERSION}`);
}

function extractZip(dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of parseZip(ZIP)) {
    const target = path.join(dest, entry.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.data);
  }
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

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('installer sources are ASCII', () => {
  for (const file of [NSI, PS1, SH, CMD, ROOK_CMD]) {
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

test('Windows zip has the PowerShell installer, launcher, and app files', () => {
  const entries = parseZip(ZIP);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const bundle = `rook-${VERSION}`;
  for (const rel of ['INSTALL.txt', 'install.ps1', 'install-windows.cmd', 'bin/rook.cmd', 'app/bin/rook.js', 'app/src/cli.js', 'app/src/uninstall.js', 'app/package.json', 'app/brand/rook.ico']) {
    assert.ok(byName.has(`${bundle}/${rel}`), `zip is missing ${rel}`);
  }
  const launcher = byName.get(`${bundle}/bin/rook.cmd`).data.toString('utf8');
  assert.match(launcher, /node\.exe/);
  assert.match(launcher, /"%ROOK_NODE%" "%~dp0\.\.\\app\\bin\\rook\.js" %\*/);
  assert.match(byName.get(`${bundle}/app/src/config.js`).data.toString('utf8'), /qwen3-coder:30b/);
});

test('zip .cmd installers find node, npm, or npx before asking to download Node.js', () => {
  const entries = parseZip(ZIP);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const bundle = `rook-${VERSION}`;
  const installer = byName.get(`${bundle}/install-windows.cmd`).data.toString('utf8');
  const launcher = byName.get(`${bundle}/bin/rook.cmd`).data.toString('utf8');
  for (const text of [installer, launcher]) {
    assert.match(text, /node\.exe/);
    assert.match(text, /npm/);
    assert.match(text, /npx/);
    assert.match(text, /%ProgramFiles%\\nodejs\\node\.exe/);
    assert.match(text, /%LOCALAPPDATA%\\Programs\\nodejs\\node\.exe/);
    assert.match(text, /NVM_SYMLINK/);
    assert.match(text, /NVM_HOME/);
    assert.match(text, /Volta/);
    assert.match(text, /scoop/);
    assert.doesNotMatch(text.replace(/\r\n/g, ''), /\n/, 'zip .cmd file has a bare LF line ending');
  }
  assert.match(installer, /nodejs\.org/);
  assert.match(installer, /ROOK_NO_BROWSER/);
  assert.match(installer, /%ROOK_NODE_EXE%/);
  assert.match(installer, /-File "%~dp0install\.ps1" %\*/);
  assert.match(installer, /where powershell/);
  assert.match(installer, /pwsh/);
  assert.match(installer, /FindNode/);
});

test('Windows setup .exe uses the Rook icon and searches for Node.js first', () => {
  const nsi = fs.readFileSync(NSI, 'utf8');
  const ico = fs.readFileSync(ICO);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 4, 'the Rook icon should contain several sizes');
  assert.equal(ico[6], 16);
  assert.equal(ico[7], 16);
  assert.equal(ico.readUInt16LE(10), 1);
  assert.equal(ico.readUInt16LE(12), 32);
  assert.ok(ico.length > 100 * 1024);
  assert.match(nsi, /!define MUI_ICON "\$\{ROOT\}\\brand\\rook\.ico"/);
  assert.match(nsi, /!define MUI_UNICON "\$\{ROOT\}\\brand\\rook\.ico"/);
  assert.match(nsi, /File \/oname=rook\.ico "\$\{ROOT\}\\brand\\rook\.ico"/);
  assert.match(nsi, /"DisplayIcon" "\$INSTDIR\\rook\.ico"/);
  assert.match(nsi, /"\$INSTDIR\\rook\.ico" 0 SW_SHOWNORMAL/);
  assert.match(nsi, /Function FindNode/);
  assert.match(nsi, /ROOK_NODE_EXE/);
  assert.match(nsi, /node, npm, and npx/);
  assert.match(nsi, /App Paths\\node\.exe/);
  assert.match(nsi, /NVM_SYMLINK/);
  assert.match(nsi, /%ProgramFiles%|\$PROGRAMFILES64\\nodejs\\node\.exe/);
  const exe = fs.readFileSync(EXE);
  const dib16 = Buffer.from([0x28, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00]);
  assert.ok(exe.includes(dib16), 'the setup .exe should embed the Rook icon resource');
});

test('installers and download page offer the three model tiers', () => {
  const nsi = fs.readFileSync(NSI, 'utf8');
  const ps1 = fs.readFileSync(PS1, 'utf8');
  const sh = fs.readFileSync(SH, 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'site', 'download.html'), 'utf8');
  for (const model of ['qwen3:4b', 'qwen3:8b', 'qwen3-coder:30b']) {
    assert.ok(nsi.includes(model), `NSIS setup is missing ${model}`);
    assert.ok(ps1.includes(model), `PowerShell installer is missing ${model}`);
    assert.ok(sh.includes(model), `Unix installer is missing ${model}`);
    assert.ok(html.includes(`data-model="${model}"`), `download page is missing ${model}`);
  }
  for (const old of ['llama3.2:3b', 'qwen2.5-coder:7b']) {
    assert.ok(!nsi.includes(old), `NSIS setup still lists ${old}`);
    assert.ok(!ps1.includes(old), `PowerShell installer still lists ${old}`);
    assert.ok(!sh.includes(old), `Unix installer still lists ${old}`);
    assert.ok(!html.includes(old), `download page still lists ${old}`);
  }
  assert.match(nsi, /Section \/o "Model: qwen3:4b/);
  assert.match(nsi, /Section \/o "Model: qwen3:8b/);
  assert.match(nsi, /Section \/o "Model: qwen3-coder:30b/);
  assert.match(ps1, /4\) none/);
  assert.match(sh, /4\) none/);
  assert.match(html, /Low memory/);
  assert.match(html, /Mid range/);
  assert.match(html, /High end/);
});

test('download page links all three downloads and keeps the uninstall notes', () => {
  const html = fs.readFileSync(path.join(ROOT, 'site', 'download.html'), 'utf8');
  for (const file of ['rook-0.1.0-windows-setup.exe', 'rook-0.1.0-windows.zip', 'rook-0.1.0-macos-linux.tar.gz']) {
    assert.ok(html.includes(`downloads/${file}`), `download page is missing the link to ${file}`);
    assert.ok(fs.existsSync(path.join(DOWNLOADS, file)), `download file is missing: ${file}`);
  }
  assert.match(html, /rook uninstall/);
  assert.match(html, /--purge/);
  assert.match(html, /install-windows\.cmd/);
  assert.match(html, /uninstall\.exe/);
  assert.match(html, /rook --tier/);
});

test('winget manifests match the setup .exe', () => {
  const installer = fs.readFileSync(path.join(WINGET, 'Rook.Rook.installer.yaml'), 'utf8');
  const versionYaml = fs.readFileSync(path.join(WINGET, 'Rook.Rook.yaml'), 'utf8');
  const locale = fs.readFileSync(path.join(WINGET, 'Rook.Rook.locale.en-US.yaml'), 'utf8');
  const digest = sha256(EXE);
  assert.match(versionYaml, new RegExp(`PackageVersion: ${VERSION.replace(/\./g, '\\.')}`));
  assert.match(locale, /PackageName: Rook/);
  assert.match(locale, /ShortDescription: /);
  assert.match(installer, /InstallerType: nsis/);
  assert.match(installer, new RegExp(`InstallerSha256: ${digest.toUpperCase()}`));
  assert.match(installer, new RegExp(`InstallerSize: ${fs.statSync(EXE).size}`));
  assert.match(installer, new RegExp(`InstallerUrl: https://[^\\s]+/rook-${VERSION.replace(/\./g, '\\.')}-windows-setup\\.exe`));
  assert.match(installer, /Architecture: x64/);
});

test('Windows setup .exe and PowerShell fallback use the same default folder and Ollama install', () => {
  const nsi = fs.readFileSync(NSI, 'utf8');
  const ps1 = fs.readFileSync(PS1, 'utf8');
  for (const text of [nsi, ps1]) {
    assert.match(text, /https:\/\/ollama\.com\/download\/OllamaSetup\.exe/);
    assert.match(text, /\/VERYSILENT/);
    assert.match(text, /\/SUPPRESSMSGBOXES/);
    assert.match(text, /OllamaSetup\.exe/);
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

test('Windows installers add Start Menu shortcuts and remove them on uninstall', () => {
  const nsi = fs.readFileSync(NSI, 'utf8');
  const ps1 = fs.readFileSync(PS1, 'utf8');
  assert.match(nsi, /CreateShortCut "\$SMPROGRAMS\\Rook\\Rook\.lnk"/);
  assert.match(nsi, /CreateShortCut "\$SMPROGRAMS\\Rook\\Uninstall Rook\.lnk"/);
  assert.match(nsi, /CreateShortCut "\$SMPROGRAMS\\Rook\\Rook\.lnk"[^\n]*"\$INSTDIR\\rook\.ico" 0 SW_SHOWNORMAL/);
  assert.match(nsi, /Section "Uninstall"[\s\S]*RMDir \/r "\$SMPROGRAMS\\Rook"/);
  assert.match(nsi, /\$EXEDIR\\OllamaSetup\.exe/);
  assert.match(ps1, /New-RookShortcut/);
  assert.match(ps1, /Join-Path \$StartMenuDir 'Rook\.lnk'/);
  assert.match(ps1, /Join-Path \$StartMenuDir 'Uninstall Rook\.lnk'/);
  assert.match(ps1, /Remove-Item -Recurse -Force -ErrorAction SilentlyContinue \$startMenuDir/);
  assert.match(ps1, /Join-Path \$PSScriptRoot 'OllamaSetup\.exe'/);
});

test('PowerShell fallback supports a user-scope install without admin rights', () => {
  const ps1 = fs.readFileSync(PS1, 'utf8');
  assert.match(ps1, /\[switch\]\$UserScope/);
  assert.match(ps1, /ROOK_USER_SCOPE/);
  assert.match(ps1, /HKCU:\\Software\\Rook/);
  assert.match(ps1, /Join-Path \$env:LOCALAPPDATA 'Programs\\Rook'/);
  assert.match(ps1, /SetEnvironmentVariable\('Path', \$newPath, 'User'\)/);
  assert.match(ps1, /if \(-not \$useUserScope -and -not \$isAdmin\) \{/);
  assert.match(ps1, /No admin rights found\. Installing Rook for your user only\./);
});

test('PowerShell fallback finds Node.js, npm, or npx before asking to download it', () => {
  const ps1 = fs.readFileSync(PS1, 'utf8');
  assert.match(ps1, /function Find-Node/);
  assert.match(ps1, /ROOK_NODE_EXE/);
  assert.match(ps1, /Get-Command \$tool/);
  assert.match(ps1, /'npm\.cmd', 'npm', 'npx\.cmd', 'npx'/);
  assert.match(ps1, /App Paths\\node\.exe/);
  assert.match(ps1, /NVM_SYMLINK/);
  assert.match(ps1, /LOCALAPPDATA 'Programs\\nodejs\\node\.exe'/);
  assert.match(ps1, /checked node, npm, and npx/);
  assert.match(ps1, /\$env:Path = "\$nodeDir;\$env:Path"/);
  assert.match(ps1, /Join-Path \$BundleDir 'bin\\rook\.cmd'/);
  assert.match(ps1, /IconLocation/);
  assert.match(ps1, /Join-Path \$installDir 'rook\.ico'/);
  assert.match(ps1, /New-ItemProperty -Path \$UninstallKey -Name 'DisplayIcon'/);
});

test('build script pins tools and supports code signing', () => {
  const build = fs.readFileSync(BUILD, 'utf8');
  assert.match(build, /ROOK_SIGN_CERT/);
  assert.match(build, /ROOK_SIGN_CERT_BASE64/);
  assert.match(build, /ROOK_SIGN_PASSWORD/);
  assert.match(build, /signtool/);
  assert.match(build, /osslsigncode/);
  assert.match(build, /ROOK_SIGNTOOL/);
  const nsisInstaller = fs.readFileSync(path.join(ROOT, 'scripts', 'install-nsis.sh'), 'utf8');
  assert.match(nsisInstaller, /NSIS_VERSION=3\.13-1/);
  const pwshInstaller = fs.readFileSync(path.join(ROOT, 'scripts', 'install-pwsh.sh'), 'utf8');
  assert.match(pwshInstaller, /PWSH_VERSION=7\.4\.6/);
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8');
  assert.match(workflow, /ubuntu-latest, macos-latest, windows-latest/);
  assert.match(workflow, /scripts\/install-nsis\.sh/);
  assert.match(workflow, /ROOK_TEST_INSTALL/);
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

test('macOS/Linux installed rook uninstall needs --yes, then removes app, launcher, and PATH block', { skip: isWindows }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-uninstall-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bundle = extractArchive(path.join(home, 'bundle'));
  const env = { HOME: home, PATH: process.env.PATH, SHELL: '/bin/sh', ROOK_MODELS: 'none' };
  const install = spawnSync('sh', [path.join(bundle, 'install.sh')], { env, encoding: 'utf8' });
  assert.equal(install.status, 0, `${install.stdout}${install.stderr}`);

  const appDir = path.join(home, '.local', 'share', 'rook');
  const launcher = path.join(home, '.local', 'bin', 'rook');
  const config = path.join(home, '.rook', 'config.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{}\n');

  const refuse = spawnSync(launcher, ['uninstall'], { env, encoding: 'utf8', input: '' });
  assert.equal(refuse.status, 1, `${refuse.stdout}${refuse.stderr}`);
  assert.match(refuse.stderr, /--yes/);
  assert.ok(fs.existsSync(path.join(appDir, 'app')), 'uninstall removed files without --yes');

  const removed = spawnSync(launcher, ['uninstall', '--yes'], { env, encoding: 'utf8' });
  assert.equal(removed.status, 0, `${removed.stdout}${removed.stderr}`);
  assert.match(removed.stdout, /Rook was removed/);
  assert.equal(fs.existsSync(appDir), false, 'install folder still exists');
  assert.equal(fs.existsSync(launcher), false, 'launcher still exists');
  const profile = path.join(home, '.profile');
  const profileText = fs.existsSync(profile) ? fs.readFileSync(profile, 'utf8') : '';
  assert.doesNotMatch(profileText, /# rook path/);
  assert.ok(fs.existsSync(config), 'config was removed without --purge');
});

test('macOS/Linux rook uninstall --purge removes the config folder too', { skip: isWindows }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-uninstall-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bundle = extractArchive(path.join(home, 'bundle'));
  const configHome = path.join(home, 'cfg');
  const env = { HOME: home, PATH: process.env.PATH, SHELL: '/bin/sh', ROOK_MODELS: 'none', ROOK_HOME: configHome };
  const install = spawnSync('sh', [path.join(bundle, 'install.sh')], { env, encoding: 'utf8' });
  assert.equal(install.status, 0, `${install.stdout}${install.stderr}`);
  fs.mkdirSync(configHome, { recursive: true });
  fs.writeFileSync(path.join(configHome, 'config.json'), '{}\n');

  const launcher = path.join(home, '.local', 'bin', 'rook');
  const removed = spawnSync(launcher, ['uninstall', '--yes', '--purge'], { env, encoding: 'utf8' });
  assert.equal(removed.status, 0, `${removed.stdout}${removed.stderr}`);
  assert.equal(fs.existsSync(configHome), false, 'config folder still exists after --purge');
  assert.equal(fs.existsSync(path.join(home, '.local', 'share', 'rook')), false);
});

test('PowerShell fallback installs, runs, and uninstalls in user scope on Windows', { skip: !isWindows || process.env.ROOK_TEST_INSTALL !== '1' }, (t) => {
  const pwsh = findPowerShell();
  if (!pwsh) {
    t.skip('PowerShell is not available');
    return;
  }
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rook-win-'));
  const installDir = path.join(base, 'Rook');
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const bundle = extractZip(path.join(base, 'bundle'));
  const bundleInstaller = path.join(bundle, 'install.ps1');
  const startMenu = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Rook');
  const env = {
    ...process.env,
    ROOK_HOME: home,
    ROOK_MODELS: 'none',
    ROOK_SKIP_OLLAMA: '1',
    ROOK_INSTALL_DIR: installDir,
    ROOK_USER_SCOPE: '1',
  };
  t.after(() => {
    try {
      const script = path.join(installDir, 'uninstall.ps1');
      if (fs.existsSync(script)) {
        spawnSync(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { env, encoding: 'utf8' });
      }
    } catch {
      // Ignore cleanup errors.
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  const install = spawnSync(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', bundleInstaller], { env, encoding: 'utf8' });
  assert.equal(install.status, 0, `${install.stdout}${install.stderr}`);

  const launcher = path.join(installDir, 'bin', 'rook.cmd');
  assert.ok(fs.existsSync(launcher), 'rook.cmd was not created');
  assert.ok(fs.existsSync(path.join(installDir, 'app', 'bin', 'rook.js')), 'app files were not copied');
  assert.ok(fs.existsSync(path.join(installDir, 'uninstall.ps1')), 'uninstall.ps1 was not created');
  assert.ok(fs.existsSync(path.join(installDir, 'rook.ico')), 'rook.ico was not copied');
  assert.ok(fs.existsSync(path.join(startMenu, 'Rook.lnk')), 'Rook Start Menu shortcut was not created');
  assert.ok(fs.existsSync(path.join(startMenu, 'Uninstall Rook.lnk')), 'Uninstall Start Menu shortcut was not created');

  const version = spawnSync('cmd.exe', ['/c', launcher, '--version'], { env, encoding: 'utf8' });
  assert.equal(version.status, 0, `${version.stdout}${version.stderr}`);
  assert.match(version.stdout, new RegExp(VERSION.replace(/\./g, '\\.')));

  const appEntry = path.join(installDir, 'app', 'bin', 'rook.js');
  const uninstall = spawnSync(process.execPath, [appEntry, 'uninstall', '--yes'], { env, encoding: 'utf8' });
  assert.equal(uninstall.status, 0, `${uninstall.stdout}${uninstall.stderr}`);

  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && fs.existsSync(path.join(installDir, 'app'))) {
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 300)']);
  }
  assert.equal(fs.existsSync(path.join(installDir, 'app')), false, 'app files were not removed');
  assert.equal(fs.existsSync(startMenu), false, 'Start Menu folder was not removed');
  const userPath = spawnSync(pwsh, ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','User')"], { env, encoding: 'utf8' });
  assert.ok(!String(userPath.stdout).toLowerCase().includes(installDir.toLowerCase()), 'install folder is still on the user PATH');
});

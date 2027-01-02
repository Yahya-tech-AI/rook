#!/usr/bin/env node
/**
 * Build the downloadable installers for the Rook website.
 * No third-party packages. Writes:
 *   site/downloads/rook-<version>-windows-setup.exe  (needs makensis / NSIS 3)
 *   site/downloads/rook-<version>-macos-linux.tar.gz
 *   site/downloads/rook-<version>-windows.zip        (portable fallback)
 *   packaging/winget/manifests/r/Rook/Rook/<version>/ (winget manifests)
 *
 * Set MAKENSIS=/path/to/makensis if makensis is not on PATH.
 * Set NSISDIR=/path/to/nsis/share if NSIS is installed outside the default place.
 *
 * Optional code signing (for the Windows .exe):
 *   ROOK_SIGN_CERT=/path/to/cert.pfx   or   ROOK_SIGN_CERT_BASE64=<base64 .pfx>
 *   ROOK_SIGN_PASSWORD=<cert password>
 *   Uses signtool.exe (Windows) or osslsigncode (Linux/macOS) when available.
 *   Override the tool with ROOK_SIGNTOOL or ROOK_OSSLSIGNCODE.
 *   Override the timestamp URL with ROOK_SIGN_TIMESTAMP.
 *
 * Optional winget installer URL base (default: the Rook download site):
 *   ROOK_DOWNLOAD_BASE_URL=https://example.com/downloads
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version;
const BUNDLE = `rook-${VERSION}`;
const DOWNLOADS = path.join(ROOT, 'site', 'downloads');
const WINGET_DIR = path.join(ROOT, 'packaging', 'winget', 'manifests', 'r', 'Rook', 'Rook', VERSION);
const FIXED_EPOCH = 1767225600; // 2026-01-01T00:00:00Z, for repeatable archives
const FIXED_DOS_DATE = 0x5c21; // 2026-01-01 in DOS format, for repeatable zip files
const DOWNLOAD_BASE = (process.env.ROOK_DOWNLOAD_BASE_URL || 'https://rook-site-six.vercel.app/downloads').replace(/\/+$/, '');
const PACKAGE_ID = 'Rook.Rook';

function fail(message) {
  console.error(`build-installers: ${message}`);
  process.exit(1);
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs, base));
    else if (entry.isFile()) out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out;
}

function readText(rel) {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  if (/[^\x00-\x7F]/.test(text)) fail(`${rel} contains non-ASCII characters. Installer scripts must be ASCII.`);
  return text.replace(/\r\n/g, '\n');
}

function toLf(text) {
  return Buffer.from(text.replace(/\n/g, '\n'), 'utf8');
}

function toCrlf(text) {
  return Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8');
}

function appFileEntries() {
  const files = [
    'package.json',
    'README.md',
    'bin/rook.js',
    ...walk(path.join(ROOT, 'src')).map((rel) => `src/${rel}`),
    ...walk(path.join(ROOT, 'brand')).map((rel) => `brand/${rel}`),
  ];
  return files.map((rel) => ({
    name: `${BUNDLE}/app/${rel}`,
    data: fs.readFileSync(path.join(ROOT, rel)),
    mode: rel === 'bin/rook.js' ? 0o755 : 0o644,
  }));
}

function unixReadme() {
  return [
    `ROOK ${VERSION} FOR MACOS AND LINUX`,
    '==================================',
    '',
    'Rook is an agent in your terminal. It works offline and online.',
    '',
    'BEFORE YOU START',
    '- Install Node.js 20 or newer: https://nodejs.org/ (choose LTS).',
    '',
    'INSTALL',
    '1. Open Terminal in the folder that contains this file.',
    '   If you downloaded the archive to Downloads:',
    `   tar -xzf ~/Downloads/${BUNDLE}-macos-linux.tar.gz`,
    `   cd ${BUNDLE}`,
    '2. Run the installer:',
    '   sh install.sh',
    '   It asks which local model tier to download. Models are optional.',
    '   Pick a tier number, or skip with 4. Press Enter for qwen3:4b (low memory).',
    '3. Open a new terminal and run:',
    '   rook --offline',
    '',
    'WHERE IT GOES',
    '- App:     ~/.local/share/rook/app',
    '- Command: ~/.local/bin/rook',
    '- The installer adds ~/.local/bin to your PATH if it is not there.',
    '  It writes one small block to your shell profile.',
    '',
    'MODEL TIERS (OPTIONAL)',
    'Local models need Ollama: https://ollama.com/download',
    '  1) qwen3:4b         2.6 GB  low memory (8 GB RAM, default)',
    '  2) qwen3:8b         5.2 GB  mid range (16 GB RAM)',
    '  3) qwen3-coder:30b  19 GB   high end, complex tasks (32 GB RAM)',
    '  4) none',
    'If Ollama is installed, the installer pulls the tier you pick.',
    'If Ollama is missing, the installer writes ~/.local/share/rook/pull-models.sh.',
    'After install, switch tiers with: rook --tier low|mid|high',
    'You can also set the choice without a prompt:',
    '   ROOK_MODELS="qwen3:8b" sh install.sh',
    '   ROOK_MODELS=none sh install.sh',
    '',
    'ONLINE USE',
    'Set ARK_API_KEY to a BytePlus ModelArk key, then run:',
    '   rook --online',
    'Rook also accepts any OpenAI-compatible API in ~/.rook/config.json.',
    '',
    'UNINSTALL',
    '   rook uninstall',
    'This removes the app, the rook command, and the PATH block.',
    'It keeps ~/.rook (your config). Add --purge to remove the config too.',
    '',
    'Full guide: see app/README.md in this bundle.',
    '',
  ].join('\n');
}

function windowsReadme() {
  return [
    `ROOK ${VERSION} FOR WINDOWS (PORTABLE ZIP)`,
    '==========================================',
    '',
    'Rook is an agent in your terminal. It works offline and online.',
    'Use this .zip when you cannot run the setup .exe.',
    '',
    'BEFORE YOU START',
    '- Install Node.js 20 or newer: https://nodejs.org/ (choose LTS).',
    '',
    'OPTION A: INSTALL ROOK (RECOMMENDED)',
    '1. Extract this .zip. Keep the folders together: app, bin, install.ps1, install-windows.cmd.',
    '2. Right-click install-windows.cmd, then pick "Run as administrator".',
    '   Or double-click it to install for your user only (no admin prompt).',
    '   The installer checks for node, npm, or npx in PATH, common folders,',
    '   and the registry before it asks you to download Node.js.',
    '   It asks for a folder. The default is C:\\Program Files\\Rook.',
    '   It adds the rook command to the system PATH, can install Ollama from',
    '   ollama.com, and can pull optional local models.',
    '3. Open a new terminal and run:',
    '   rook --offline',
    '',
    'NO ADMIN RIGHTS? Install for your user only:',
    '   powershell -NoProfile -ExecutionPolicy Bypass -File .\\install.ps1 -UserScope',
    '   This puts Rook in %LOCALAPPDATA%\\Programs\\Rook and changes only your user PATH.',
    '',
    'OPTION B: RUN WITHOUT INSTALLING',
    '   .\\bin\\rook.cmd --version',
    '   .\\bin\\rook.cmd --offline',
    '   This runs Rook straight from this folder. No PATH change.',
    '',
    'SKIP THE OLLAMA DOWNLOAD',
    'Put OllamaSetup.exe next to install.ps1 and the installer uses that file',
    'instead of downloading Ollama from ollama.com.',
    '',
    'MODEL TIERS (OPTIONAL)',
    '  1) qwen3:4b         2.6 GB  low memory (8 GB RAM, default)',
    '  2) qwen3:8b         5.2 GB  mid range (16 GB RAM)',
    '  3) qwen3-coder:30b  19 GB   high end, complex tasks (32 GB RAM)',
    '  4) none',
    'If Ollama is installed, the installer pulls the tier you pick.',
    'If Ollama is missing, the installer writes pull-models.cmd in the install folder.',
    'After install, switch tiers with: rook --tier low|mid|high',
    'You can also set the choice without a prompt:',
    '   set ROOK_MODELS=qwen3:8b',
    '   set ROOK_MODELS=none',
    '',
    'ONLINE USE',
    'Set ARK_API_KEY to a BytePlus ModelArk key, then run:',
    '   rook --online',
    '',
    'UNINSTALL',
    '   rook uninstall',
    'Or run uninstall.cmd in the install folder as Administrator.',
    'Or open Apps & features and remove Rook.',
    '',
    'Full guide: see app\\README.md in this bundle.',
    '',
  ].join('\n');
}

function octal(value, length) {
  return `${Math.max(0, value).toString(8).padStart(length - 1, '0')}\0`;
}

/** Minimal ustar writer, gzipped. Supports names up to 100 bytes. */
function buildTarGz(entries) {
  const parts = [];
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    if (name.length > 100) fail(`Tar path is too long: ${entry.name}`);
    const header = Buffer.alloc(512, 0);
    name.copy(header, 0);
    header.write(octal(entry.mode || 0o644, 8), 100, 'ascii');
    header.write(octal(0, 8), 108, 'ascii');
    header.write(octal(0, 8), 116, 'ascii');
    header.write(octal(entry.data.length, 12), 124, 'ascii');
    header.write(octal(FIXED_EPOCH, 12), 136, 'ascii');
    header.fill(0x20, 148, 156);
    header.write('0', 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');
    header.write(octal(0, 8), 329, 'ascii');
    header.write(octal(0, 8), 337, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += header[i];
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    parts.push(header, entry.data);
    const pad = (512 - (entry.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal zip writer (deflate, UTF-8 names, Unix modes). Repeatable output. */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    if (name.length > 0xffff) fail(`Zip path is too long: ${entry.name}`);
    const data = entry.data;
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(FIXED_DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(FIXED_DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((0o100000 | (entry.mode || 0o644)) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuffer, end]);
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function findMakensis() {
  const candidates = [];
  if (process.env.MAKENSIS) candidates.push(process.env.MAKENSIS);
  candidates.push('makensis');
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-VERSION'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  return '';
}

function signWindowsExe(exePath) {
  const certEnv = process.env.ROOK_SIGN_CERT || '';
  const certBase64 = process.env.ROOK_SIGN_CERT_BASE64 || '';
  const password = process.env.ROOK_SIGN_PASSWORD || '';
  if (!certEnv && !certBase64) return false;

  let tempCert = '';
  let pfx = certEnv;
  if (!pfx && certBase64) {
    tempCert = path.join(os.tmpdir(), `rook-sign-${process.pid}.pfx`);
    try {
      fs.writeFileSync(tempCert, Buffer.from(certBase64, 'base64'));
    } catch (error) {
      fail(`Could not decode ROOK_SIGN_CERT_BASE64: ${error.message}`);
    }
    pfx = tempCert;
  }
  if (!fs.existsSync(pfx)) fail(`ROOK_SIGN_CERT points to a file that does not exist: ${pfx}`);

  const timestamp = process.env.ROOK_SIGN_TIMESTAMP || 'http://timestamp.digicert.com';
  const signtool = process.env.ROOK_SIGNTOOL || (process.platform === 'win32' ? 'signtool.exe' : 'signtool');
  const osslsigncode = process.env.ROOK_OSSLSIGNCODE || 'osslsigncode';
  try {
    const signArgs = ['sign', '/fd', 'sha256', '/f', pfx];
    if (password) signArgs.push('/p', password);
    signArgs.push('/tr', timestamp, '/td', 'sha256', exePath);
    const winResult = spawnSync(signtool, signArgs, { stdio: 'inherit' });
    if (!winResult.error && winResult.status === 0) {
      console.log(`Signed ${path.basename(exePath)} with ${signtool}.`);
      return true;
    }

    const signedOut = `${exePath}.signed`;
    const osslsArgs = ['sign', '-pkcs12', pfx];
    if (password) osslsArgs.push('-pass', password);
    osslsArgs.push('-h', 'sha256', '-nest', '-ts', timestamp, '-in', exePath, '-out', signedOut);
    const osslsResult = spawnSync(osslsigncode, osslsArgs, { stdio: 'inherit' });
    if (!osslsResult.error && osslsResult.status === 0 && fs.existsSync(signedOut)) {
      fs.renameSync(signedOut, exePath);
      console.log(`Signed ${path.basename(exePath)} with ${osslsigncode}.`);
      return true;
    }
    fs.rmSync(signedOut, { force: true });
    fail([
      'Code signing failed: ROOK_SIGN_CERT is set, but neither signtool nor osslsigncode signed the file.',
      'Install signtool (Windows) or osslsigncode (Linux/macOS).',
      'You can also set ROOK_SIGNTOOL or ROOK_OSSLSIGNCODE to the tool path.',
    ].join('\n'));
  } finally {
    if (tempCert) fs.rmSync(tempCert, { force: true });
  }
}

function buildWindowsExe() {
  const makensis = findMakensis();
  if (!makensis) {
    fail([
      'makensis (NSIS 3) was not found, so the Windows .exe cannot be built.',
      'Install NSIS from https://nsis.sourceforge.io/ or with your package manager,',
      'or set MAKENSIS=/path/to/makensis and run `npm run build:installers` again.',
      'On Debian or Ubuntu you can run `sh scripts/install-nsis.sh` to get the pinned version.',
    ].join('\n'));
  }
  const outFile = path.join(DOWNLOADS, `${BUNDLE}-windows-setup.exe`);
  const script = path.join(ROOT, 'site', 'installer', 'windows', 'rook-setup.nsi');
  const env = { ...process.env };
  if (!env.NSISDIR) {
    const probe = spawnSync(makensis, ['-VERSION'], { encoding: 'utf8' });
    if (probe.stderr && probe.stderr.includes('/usr/share/nsis')) {
      const guess = path.join(path.dirname(path.dirname(path.dirname(makensis))), 'share', 'nsis');
      if (fs.existsSync(path.join(guess, 'Stubs'))) env.NSISDIR = guess;
    }
  }
  const args = [
    '-V2',
    `-DVERSION=${VERSION}`,
    `-DROOT=${ROOT}`,
    `-DOUTFILE=${outFile}`,
    script,
  ];
  const result = spawnSync(makensis, args, { stdio: 'inherit', env });
  if (result.status !== 0 || !fs.existsSync(outFile)) {
    fail('makensis failed. Read the NSIS output above.');
  }
  const signed = signWindowsExe(outFile);
  return { name: path.basename(outFile), bytes: fs.statSync(outFile).size, signed };
}

function writeWingetManifests(exeName, sha256, bytes) {
  fs.mkdirSync(WINGET_DIR, { recursive: true });
  const installerUrl = `${DOWNLOAD_BASE}/${exeName}`;
  const versionYaml = [
    `# Created by scripts/build-installers.mjs. Do not edit by hand.`,
    `PackageIdentifier: ${PACKAGE_ID}`,
    `PackageVersion: ${VERSION}`,
    'DefaultLocale: en-US',
    'ManifestType: version',
    'ManifestVersion: 1.6.0',
    '',
  ].join('\n');
  const localeYaml = [
    `# Created by scripts/build-installers.mjs. Do not edit by hand.`,
    `PackageIdentifier: ${PACKAGE_ID}`,
    `PackageVersion: ${VERSION}`,
    'PackageLocale: en-US',
    'Publisher: Rook',
    'PublisherUrl: https://github.com/Yahya-tech-AI/rook',
    'PackageName: Rook',
    'License: See repository',
    'LicenseUrl: https://github.com/Yahya-tech-AI/rook',
    'ShortDescription: An agentic terminal coding assistant that works offline and online.',
    'Description: Rook is an agent in your terminal. Give it a task in plain language. It inspects your project, edits files, runs checks, and asks before it writes files or runs commands. Use a local model with Ollama for offline mode, or an OpenAI-compatible cloud API for online mode.',
    'Moniker: rook',
    'Tags: ai, agent, cli, coding-assistant, ollama, offline',
    'ManifestType: defaultLocale',
    'ManifestVersion: 1.6.0',
    '',
  ].join('\n');
  const installerYaml = [
    `# Created by scripts/build-installers.mjs. Do not edit by hand.`,
    `PackageIdentifier: ${PACKAGE_ID}`,
    `PackageVersion: ${VERSION}`,
    'InstallerLocale: en-US',
    'InstallerType: nsis',
    'Scope: machine',
    'InstallModes:',
    '  - interactive',
    '  - silent',
    '  - silentWithProgress',
    'InstallerSwitches:',
    '  Silent: /S',
    '  SilentWithProgress: /S',
    'UpgradeBehavior: install',
    'Installers:',
    '  - Architecture: x64',
    `    InstallerUrl: ${installerUrl}`,
    `    InstallerSha256: ${sha256.toUpperCase()}`,
    `    InstallerSize: ${bytes}`,
    'ManifestType: installer',
    'ManifestVersion: 1.6.0',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(WINGET_DIR, `${PACKAGE_ID}.yaml`), versionYaml);
  fs.writeFileSync(path.join(WINGET_DIR, `${PACKAGE_ID}.locale.en-US.yaml`), localeYaml);
  fs.writeFileSync(path.join(WINGET_DIR, `${PACKAGE_ID}.installer.yaml`), installerYaml);
  return { dir: path.relative(ROOT, WINGET_DIR).split(path.sep).join('/'), url: installerUrl };
}

function main() {
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  const appEntries = appFileEntries();
  const appCheck = appEntries.find((entry) => entry.name.endsWith('/bin/rook.js'));
  if (!appCheck) fail('bin/rook.js was not included in the bundle.');

  readText('site/installer/unix/install.sh');
  readText('site/installer/windows/install.ps1');
  readText('site/installer/windows/install-windows.cmd');
  readText('site/installer/windows/rook.cmd');

  const exe = buildWindowsExe();
  const exePath = path.join(DOWNLOADS, exe.name);
  const exeSha256 = sha256File(exePath);
  const winget = writeWingetManifests(exe.name, exeSha256, exe.bytes);

  const unixEntries = [
    { name: `${BUNDLE}/INSTALL.txt`, data: toLf(unixReadme()), mode: 0o644 },
    { name: `${BUNDLE}/install.sh`, data: toLf(readText('site/installer/unix/install.sh')), mode: 0o755 },
    ...appEntries,
  ];
  const unixName = `${BUNDLE}-macos-linux.tar.gz`;
  const unixTarGz = buildTarGz(unixEntries);
  fs.writeFileSync(path.join(DOWNLOADS, unixName), unixTarGz);

  const zipEntries = [
    { name: `${BUNDLE}/INSTALL.txt`, data: toCrlf(windowsReadme()), mode: 0o644 },
    { name: `${BUNDLE}/install.ps1`, data: toCrlf(readText('site/installer/windows/install.ps1')), mode: 0o644 },
    { name: `${BUNDLE}/install-windows.cmd`, data: toCrlf(readText('site/installer/windows/install-windows.cmd')), mode: 0o644 },
    { name: `${BUNDLE}/bin/rook.cmd`, data: toCrlf(readText('site/installer/windows/rook.cmd')), mode: 0o644 },
    ...appEntries.map((entry) => ({
      ...entry,
      data: /\.(js|json|md|svg|html|css|txt)$/.test(entry.name) ? toCrlf(entry.data.toString('utf8')) : entry.data,
    })),
  ];
  const zipName = `${BUNDLE}-windows.zip`;
  const zip = buildZip(zipEntries);
  fs.writeFileSync(path.join(DOWNLOADS, zipName), zip);

  const list = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  console.log(`Built site/downloads/${exe.name} (${list(exe.bytes)})${exe.signed ? ' [signed]' : ''}`);
  console.log(`Built site/downloads/${unixName} (${list(unixTarGz.length)})`);
  console.log(`Built site/downloads/${zipName} (${list(zip.length)})`);
  console.log(`Wrote ${winget.dir} (${VERSION}, sha256 ${exeSha256.slice(0, 12)}...)`);
  console.log(`Version: ${VERSION}. App files per bundle: ${appEntries.length}.`);
}

main();

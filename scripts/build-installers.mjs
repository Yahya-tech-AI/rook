#!/usr/bin/env node
/**
 * Build the downloadable installers for the Rook website.
 * No third-party packages. Writes:
 *   site/downloads/rook-<version>-windows-setup.exe  (needs makensis / NSIS 3)
 *   site/downloads/rook-<version>-macos-linux.tar.gz
 *
 * Set MAKENSIS=/path/to/makensis if makensis is not on PATH.
 * Set NSISDIR=/path/to/nsis/share if NSIS is installed outside the default place.
 */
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
const FIXED_EPOCH = 1767225600; // 2026-01-01T00:00:00Z, for repeatable archives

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
  return Buffer.from(text.replace(/\n/g, '\n'), 'ascii');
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
    '   It asks which local models to download. Models are optional.',
    '   Pick numbers, or skip with 5. Press Enter for qwen3:4b.',
    '3. Open a new terminal and run:',
    '   rook --offline',
    '',
    'WHERE IT GOES',
    '- App:     ~/.local/share/rook/app',
    '- Command: ~/.local/bin/rook',
    '- The installer adds ~/.local/bin to your PATH if it is not there.',
    '  It writes one small block to your shell profile.',
    '',
    'MODELS (OPTIONAL)',
    'Local models need Ollama: https://ollama.com/download',
    'If Ollama is installed, the installer pulls the models you pick.',
    'If Ollama is missing, the installer writes ~/.local/share/rook/pull-models.sh.',
    'You can also set the choice without a prompt:',
    '   ROOK_MODELS="qwen3:4b,qwen3:8b" sh install.sh',
    '   ROOK_MODELS=none sh install.sh',
    '',
    'ONLINE USE',
    'Set ARK_API_KEY to a BytePlus ModelArk key, then run:',
    '   rook --online',
    'Rook also accepts any OpenAI-compatible API in ~/.rook/config.json.',
    '',
    'Full guide: see app/README.md in this bundle.',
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

function buildWindowsExe() {
  const makensis = findMakensis();
  if (!makensis) {
    fail([
      'makensis (NSIS 3) was not found, so the Windows .exe cannot be built.',
      'Install NSIS from https://nsis.sourceforge.io/ or with your package manager,',
      'or set MAKENSIS=/path/to/makensis and run `npm run build:installers` again.',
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
  const bytes = fs.statSync(outFile).size;
  const tmpCheck = path.join(os.tmpdir(), `rook-setup-${process.pid}`);
  fs.mkdirSync(tmpCheck, { recursive: true });
  fs.rmSync(tmpCheck, { recursive: true, force: true });
  return { name: path.basename(outFile), bytes };
}

function main() {
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  const appEntries = appFileEntries();
  const appCheck = appEntries.find((entry) => entry.name.endsWith('/bin/rook.js'));
  if (!appCheck) fail('bin/rook.js was not included in the bundle.');

  readText('site/installer/unix/install.sh');
  readText('site/installer/windows/install.ps1');

  const exe = buildWindowsExe();

  const unixEntries = [
    { name: `${BUNDLE}/INSTALL.txt`, data: toLf(unixReadme()), mode: 0o644 },
    { name: `${BUNDLE}/install.sh`, data: toLf(readText('site/installer/unix/install.sh')), mode: 0o755 },
    ...appEntries,
  ];
  const unixName = `${BUNDLE}-macos-linux.tar.gz`;
  const unixTarGz = buildTarGz(unixEntries);
  fs.writeFileSync(path.join(DOWNLOADS, unixName), unixTarGz);

  // The old Windows .zip is replaced by the .exe installer.
  const legacyZip = path.join(DOWNLOADS, `${BUNDLE}-windows.zip`);
  if (fs.existsSync(legacyZip)) fs.rmSync(legacyZip);

  const list = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  console.log(`Built site/downloads/${exe.name} (${list(exe.bytes)})`);
  console.log(`Built site/downloads/${unixName} (${list(unixTarGz.length)})`);
  console.log(`Version: ${VERSION}. App files per bundle: ${appEntries.length}.`);
}

main();

#!/usr/bin/env node
/**
 * Build the downloadable installers for the Rook website.
 * No third-party packages. Writes:
 *   site/downloads/rook-<version>-windows.zip
 *   site/downloads/rook-<version>-macos-linux.tar.gz
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version;
const BUNDLE = `rook-${VERSION}`;
const DOWNLOADS = path.join(ROOT, 'site', 'downloads');
const FIXED_EPOCH = 1767225600; // 2026-01-01T00:00:00Z, for repeatable archives
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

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

function toCrlf(text) {
  return Buffer.from(text.replace(/\n/g, '\r\n'), 'ascii');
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

function windowsReadme() {
  return [
    `ROOK ${VERSION} FOR WINDOWS`,
    '========================',
    '',
    'Rook is an agent in your terminal. It works offline and online.',
    '',
    'BEFORE YOU START',
    '- Install Node.js 20 or newer: https://nodejs.org/ (choose LTS).',
    '- No admin rights are needed.',
    '',
    'INSTALL',
    '1. Extract this zip file.',
    `2. Open the ${BUNDLE} folder.`,
    '3. Double-click install-windows.cmd.',
    '   If Windows blocks the script, right-click the zip, choose Properties,',
    '   select Unblock, and extract it again. Or run this in PowerShell:',
    '   powershell -NoProfile -ExecutionPolicy Bypass -File .\\install.ps1',
    '4. Open a new terminal and run:',
    '   rook --offline',
    '',
    'WHERE IT GOES',
    '- App:     %LOCALAPPDATA%\\Programs\\Rook\\app',
    '- Command: %LOCALAPPDATA%\\Programs\\Rook\\bin\\rook.cmd',
    '- The installer adds the bin folder to your user PATH.',
    '',
    'OFFLINE USE',
    'Offline tasks need Ollama and one local model. Install Ollama from',
    'https://ollama.com/download, then run once:',
    '   ollama pull qwen3:4b',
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
    '3. Open a new terminal and run:',
    '   rook --offline',
    '',
    'WHERE IT GOES',
    '- App:     ~/.local/share/rook/app',
    '- Command: ~/.local/bin/rook',
    '- The installer adds ~/.local/bin to your PATH if it is not there.',
    '  It writes one small block to your shell profile.',
    '',
    'OFFLINE USE',
    'Offline tasks need Ollama and one local model. Install Ollama from',
    'https://ollama.com/download, then run once:',
    '   ollama pull qwen3:4b',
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

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal stored (uncompressed) ZIP writer. The bundles are small. */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // made by Unix, version 3.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    const unixMode = (0o100000 | (entry.mode || 0o644)) << 16;
    central.writeUInt32LE(unixMode >>> 0, 38);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, name, data);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, end]);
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

function main() {
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  const appEntries = appFileEntries();
  const appCheck = appEntries.find((entry) => entry.name.endsWith('/bin/rook.js'));
  if (!appCheck) fail('bin/rook.js was not included in the bundle.');

  const windowsEntries = [
    { name: `${BUNDLE}/INSTALL.txt`, data: toCrlf(windowsReadme()), mode: 0o644 },
    { name: `${BUNDLE}/install-windows.cmd`, data: toCrlf(readText('site/installer/windows/install-windows.cmd')), mode: 0o644 },
    { name: `${BUNDLE}/install.ps1`, data: toCrlf(readText('site/installer/windows/install.ps1')), mode: 0o644 },
    ...appEntries,
  ];
  const unixEntries = [
    { name: `${BUNDLE}/INSTALL.txt`, data: toLf(unixReadme()), mode: 0o644 },
    { name: `${BUNDLE}/install.sh`, data: toLf(readText('site/installer/unix/install.sh')), mode: 0o755 },
    ...appEntries,
  ];

  const windowsName = `${BUNDLE}-windows.zip`;
  const unixName = `${BUNDLE}-macos-linux.tar.gz`;
  const windowsZip = buildZip(windowsEntries);
  const unixTarGz = buildTarGz(unixEntries);
  fs.writeFileSync(path.join(DOWNLOADS, windowsName), windowsZip);
  fs.writeFileSync(path.join(DOWNLOADS, unixName), unixTarGz);

  const list = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  console.log(`Built site/downloads/${windowsName} (${list(windowsZip.length)})`);
  console.log(`Built site/downloads/${unixName} (${list(unixTarGz.length)})`);
  console.log(`Version: ${VERSION}. App files per bundle: ${appEntries.length}.`);
}

main();

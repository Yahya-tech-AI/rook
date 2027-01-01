import fs from 'node:fs/promises';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PATH_MARKER = '# rook path';
const ROOK_PATH_LINES = [
  'export PATH="$HOME/.local/bin:$PATH"',
  'fish_add_path "$HOME/.local/bin"',
];

/**
 * Remove the "rook path" block that install.sh added to a shell profile.
 * The block is two lines: the marker and the PATH line below it.
 */
export function removeRookPathBlock(text) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  let changed = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === PATH_MARKER) {
      const next = (lines[i + 1] ?? '').trim();
      if (ROOK_PATH_LINES.includes(next)) {
        changed = true;
        i += 1;
        // The installer added a blank line before the block. Drop it too.
        if (out.length && out[out.length - 1] === '') out.pop();
        continue;
      }
    }
    out.push(lines[i]);
  }
  return { text: out.join('\n'), changed };
}

function userHome(env, home) {
  return env.HOME || env.USERPROFILE || home;
}

function candidateProfiles(env, home) {
  const base = userHome(env, home);
  return [
    path.join(base, '.profile'),
    path.join(base, '.bashrc'),
    path.join(base, '.bash_profile'),
    path.join(base, '.zshrc'),
    path.join(base, '.config', 'fish', 'config.fish'),
  ];
}

export function launcherPath({ env = process.env, home = os.homedir() } = {}) {
  return path.join(userHome(env, home), '.local', 'bin', 'rook');
}

export function configDirFor({ env = process.env, home = os.homedir() } = {}) {
  return env.ROOK_HOME ? path.resolve(env.ROOK_HOME) : path.join(userHome(env, home), '.rook');
}

function canonicalPath(value) {
  try {
    return realpathSync(value);
  } catch {
    return value;
  }
}

function launcherPointsAt(launcherText, entry) {
  if (!launcherText) return false;
  const target = canonicalPath(entry);
  if (launcherText.includes(entry) || launcherText.includes(target)) return true;
  // On macOS /var is a symlink to /private/var. Node resolves it, but the
  // installer writes the path the user had, so compare both forms.
  if (target.startsWith('/private/') && launcherText.includes(target.slice('/private'.length))) return true;
  for (const match of launcherText.matchAll(/"([^"\r\n]+)"/g)) {
    if (canonicalPath(match[1]) === target) return true;
  }
  return false;
}

/**
 * Find out if appRoot is an installed copy of Rook that can be removed.
 * Returns null when Rook runs from a repo or an unpacked bundle.
 */
export function detectInstall({
  appRoot,
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
}) {
  if (!appRoot || path.basename(appRoot) !== 'app') return null;
  const installDir = path.dirname(appRoot);
  if (platform === 'win32') {
    for (const name of ['uninstall.exe', 'uninstall.ps1', 'uninstall.cmd']) {
      const uninstaller = path.join(installDir, name);
      if (existsSync(uninstaller)) {
        return { kind: 'windows', installDir, uninstaller };
      }
    }
    return null;
  }
  const launcher = launcherPath({ env, home });
  const entry = path.join(appRoot, 'bin', 'rook.js');
  let launcherText = '';
  try {
    // Synchronous check keeps detection simple for the CLI.
    launcherText = readFileSync(launcher, 'utf8');
  } catch {
    launcherText = '';
  }
  if (launcherPointsAt(launcherText, entry)) {
    return { kind: 'unix', installDir, launcher, entry };
  }
  return null;
}

/**
 * Remove an installed copy on macOS or Linux.
 * Returns the actions it took (or would take when dryRun is true).
 */
export async function uninstallUnix({
  appRoot,
  env = process.env,
  home = os.homedir(),
  dryRun = false,
  purge = false,
}) {
  const installDir = path.dirname(appRoot);
  const launcher = launcherPath({ env, home });
  const actions = [];
  const entry = path.join(appRoot, 'bin', 'rook.js');

  let launcherText = '';
  try {
    launcherText = await fs.readFile(launcher, 'utf8');
  } catch {
    launcherText = '';
  }
  if (launcherPointsAt(launcherText, entry)) {
    actions.push(`Remove command ${launcher}`);
    if (!dryRun) await fs.rm(launcher, { force: true });
  }

  for (const profile of candidateProfiles(env, home)) {
    let text = '';
    try {
      text = await fs.readFile(profile, 'utf8');
    } catch {
      continue;
    }
    const { text: next, changed } = removeRookPathBlock(text);
    if (!changed) continue;
    actions.push(`Clean PATH block in ${profile}`);
    if (!dryRun) {
      const trimmed = next.replace(/\n*$/, '\n');
      await fs.writeFile(profile, trimmed === '\n' ? '' : trimmed, 'utf8');
    }
  }

  actions.push(`Remove app files in ${installDir}`);
  if (!dryRun) await fs.rm(installDir, { recursive: true, force: true });

  if (purge) {
    const configDir = configDirFor({ env, home });
    actions.push(`Remove config in ${configDir}`);
    if (!dryRun) await fs.rm(configDir, { recursive: true, force: true });
  }

  return { actions, keptConfig: !purge ? configDirFor({ env, home }) : '' };
}

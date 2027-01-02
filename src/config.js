import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const MODEL_TIERS = [
  {
    key: 'low',
    label: 'Low-memory computers',
    model: 'qwen3:4b',
    size: '2.6 GB',
    memory: '8 GB RAM',
    note: 'Small and fast for short tasks and small edits.',
  },
  {
    key: 'mid',
    label: 'Mid-range computers',
    model: 'qwen3:8b',
    size: '5.2 GB',
    memory: '16 GB RAM',
    note: 'Better reasoning for multi-file changes and longer tasks.',
  },
  {
    key: 'high',
    label: 'High-end computers',
    model: 'qwen3-coder:30b',
    size: '19 GB',
    memory: '32 GB RAM or 24 GB VRAM',
    note: 'Built for complex tasks: bigger codebases and long multi-step work.',
  },
];

export function findModelTier(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return MODEL_TIERS.find((tier) => tier.key === key) || null;
}

export const DEFAULT_CONFIG = {
  mode: 'auto',
  maxSteps: 16,
  approvals: true,
  shellTimeoutSeconds: 30,
  profiles: {
    local: {
      label: 'Offline model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen3:4b',
      apiKeyEnv: '',
      apiKey: 'ollama',
    },
    online: {
      label: 'Online · BytePlus ModelArk',
      baseUrl: 'https://ark.ap-southeast.bytepluses.com/api/v3',
      model: 'dola-seed-2-1-turbo-260628',
      apiKeyEnv: 'ARK_API_KEY',
      apiKey: '',
    },
  },
};

export function configDir(env = process.env) {
  return env.ROOK_HOME ? path.resolve(env.ROOK_HOME) : path.join(os.homedir(), '.rook');
}

export function configPath(env = process.env) {
  return path.join(configDir(env), 'config.json');
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function mergeProfile(base, user) {
  const next = { ...base, ...(user && typeof user === 'object' ? user : {}) };
  for (const key of ['label', 'baseUrl', 'model', 'apiKeyEnv', 'apiKey']) {
    if (typeof next[key] !== 'string') next[key] = base[key] ?? '';
  }
  next.baseUrl = next.baseUrl.replace(/\/+$/, '');
  return next;
}

export function mergeConfig(base, user = {}) {
  const source = user && typeof user === 'object' ? user : {};
  const modes = ['auto', 'offline', 'online'];
  const mode = source.mode === undefined ? base.mode : String(source.mode).toLowerCase();
  if (!modes.includes(mode)) {
    throw new Error('config.mode must be "auto", "offline", or "online".');
  }
  const rawProfiles = source.profiles && typeof source.profiles === 'object' ? source.profiles : {};
  const profiles = {
    local: mergeProfile(base.profiles.local, rawProfiles.local),
    online: mergeProfile(base.profiles.online, rawProfiles.online),
  };
  for (const name of ['local', 'online']) {
    if (!profiles[name].baseUrl) throw new Error(`config.profiles.${name}.baseUrl must not be empty.`);
    if (!profiles[name].model) throw new Error(`config.profiles.${name}.model must not be empty.`);
  }
  return {
    mode,
    maxSteps: positiveInt(source.maxSteps, base.maxSteps),
    approvals: source.approvals === undefined ? base.approvals : Boolean(source.approvals),
    shellTimeoutSeconds: positiveInt(source.shellTimeoutSeconds, base.shellTimeoutSeconds),
    profiles,
  };
}

/**
 * Read the config file. If it does not exist, try to write the defaults.
 * A read-only home folder is not fatal: Rook falls back to built-in defaults.
 */
export async function loadConfig(env = process.env) {
  const file = configPath(env);
  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      return { config: structuredClone(DEFAULT_CONFIG), path: file, created: false, warning: `Could not read ${file}: ${error.message}` };
    }
    const defaults = structuredClone(DEFAULT_CONFIG);
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, `${JSON.stringify(defaults, null, 2)}\n`, { flag: 'wx' });
      return { config: defaults, path: file, created: true, warning: '' };
    } catch (writeError) {
      if (writeError.code === 'EEXIST') return loadConfig(env);
      return { config: defaults, path: file, created: false, warning: `Could not write ${file}: ${writeError.message}` };
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Config file is not valid JSON: ${file}`);
  }
  return { config: mergeConfig(DEFAULT_CONFIG, parsed), path: file, created: false, warning: '' };
}

export function apiKeyFor(profile, env = process.env) {
  if (!profile) return '';
  const fromEnv = profile.apiKeyEnv ? env[profile.apiKeyEnv] : '';
  return env.ROOK_API_KEY || fromEnv || profile.apiKey || '';
}

export function keySourceFor(profile, env = process.env) {
  if (env.ROOK_API_KEY) return 'ROOK_API_KEY';
  if (profile.apiKeyEnv && env[profile.apiKeyEnv]) return profile.apiKeyEnv;
  if (profile.apiKey) return profile.apiKey === 'ollama' ? 'not needed' : 'config file';
  return '';
}

/**
 * Pick the active profile. "auto" uses online when an online key exists, otherwise offline.
 */
export function resolveProfile({ config, flags = {}, env = process.env } = {}) {
  const onlineProfile = config.profiles.online;
  const onlineKey = apiKeyFor(onlineProfile, env);
  const envMode = (env.ROOK_MODE || '').toLowerCase();
  const flagMode = flags.mode || '';
  const tier = findModelTier(flags.tier || env.ROOK_TIER);
  let chosen = flagMode || envMode || config.mode || 'auto';
  if (chosen === 'local') chosen = 'offline';
  if (!['offline', 'online', 'auto'].includes(chosen)) chosen = 'auto';
  if (tier && chosen === 'auto') chosen = 'offline';

  let profileName;
  let selection;
  if (chosen === 'offline') {
    profileName = 'local';
    selection = flagMode ? 'flag' : envMode ? 'ROOK_MODE' : config.mode === 'offline' ? 'config' : tier ? 'tier' : 'auto';
  } else if (chosen === 'online') {
    profileName = 'online';
    selection = flagMode ? 'flag' : envMode ? 'ROOK_MODE' : config.mode === 'online' ? 'config' : onlineKey ? 'auto (online key found)' : 'auto';
  } else {
    profileName = onlineKey ? 'online' : 'local';
    selection = onlineKey ? 'auto (online key found)' : 'auto (no online key)';
  }

  const profile = config.profiles[profileName];
  const apiKey = apiKeyFor(profile, env);
  const baseUrl = String(flags.baseUrl || env.ROOK_BASE_URL || profile.baseUrl).replace(/\/+$/, '');
  const model = flags.model || env.ROOK_MODEL || (profileName === 'local' && tier ? tier.model : profile.model);
  return {
    mode: profileName === 'online' ? 'online' : 'offline',
    profileName,
    label: profile.label,
    baseUrl,
    model,
    tier: profileName === 'local' && tier ? { ...tier } : null,
    apiKey,
    apiKeyEnv: profile.apiKeyEnv,
    keySource: keySourceFor(profile, env),
    missingKey: profileName === 'online' && !apiKey,
    selection,
  };
}

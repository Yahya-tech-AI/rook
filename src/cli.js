import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Agent } from './agent.js';
import { apiKeyFor, findModelTier, loadConfig, MODEL_TIERS, resolveProfile } from './config.js';
import { chatCompletion, listModels } from './providers.js';
import { createTools } from './tools.js';
import { configDirFor, detectInstall, uninstallUnix } from './uninstall.js';
import { createUi } from './ui.js';

const PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const VERSION = PACKAGE.version;
const TAGLINE = 'Your command line, handled.';
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class UsageError extends Error {}

function parseCliArgs(argv) {
  const flags = {
    mode: null,
    model: null,
    tier: null,
    baseUrl: null,
    maxSteps: undefined,
    yes: false,
    color: undefined,
    spinner: undefined,
    purge: false,
    help: false,
    version: false,
  };
  const positionals = [];
  const valueAfter = (index, name) => {
    if (index + 1 >= argv.length) throw new UsageError(`Option ${name} needs a value.`);
    return argv[index + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') flags.help = true;
    else if (arg === '-v' || arg === '--version') flags.version = true;
    else if (arg === '--offline') flags.mode = 'offline';
    else if (arg === '--online') flags.mode = 'online';
    else if (arg === '-y' || arg === '--yes') flags.yes = true;
    else if (arg === '--purge') flags.purge = true;
    else if (arg === '--no-color') flags.color = false;
    else if (arg === '--no-spinner') flags.spinner = false;
    else if (arg === '--model' || arg === '-m') {
      flags.model = valueAfter(i, arg);
      i += 1;
    } else if (arg.startsWith('--model=')) flags.model = arg.slice('--model='.length);
    else if (arg === '--tier') {
      const tier = findModelTier(valueAfter(i, arg));
      if (!tier) throw new UsageError('--tier must be low, mid, or high.');
      flags.tier = tier.key;
      i += 1;
    } else if (arg.startsWith('--tier=')) {
      const tier = findModelTier(arg.slice('--tier='.length));
      if (!tier) throw new UsageError('--tier must be low, mid, or high.');
      flags.tier = tier.key;
    } else if (arg === '--base-url') {
      flags.baseUrl = valueAfter(i, arg);
      i += 1;
    } else if (arg.startsWith('--base-url=')) flags.baseUrl = arg.slice('--base-url='.length);
    else if (arg === '--max-steps') {
      const raw = valueAfter(i, arg);
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 200) throw new UsageError('--max-steps must be a whole number from 1 to 200.');
      flags.maxSteps = n;
      i += 1;
    } else if (arg.startsWith('--max-steps=')) {
      const n = Number(arg.slice('--max-steps='.length));
      if (!Number.isInteger(n) || n < 1 || n > 200) throw new UsageError('--max-steps must be a whole number from 1 to 200.');
      flags.maxSteps = n;
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new UsageError(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  if (flags.model === '') throw new UsageError('--model needs a non-empty value.');
  if (flags.baseUrl === '') throw new UsageError('--base-url needs a non-empty value.');
  return { flags, positionals };
}

function colorEnabled(flags, env = process.env, stream = process.stdout) {
  if (flags.color === false) return false;
  if (env.NO_COLOR) return false;
  if (env.TERM === 'dumb') return false;
  return Boolean(stream.isTTY);
}

function displayPath(target, env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (home && (target === home || target.startsWith(home + path.sep))) {
    return `~${target.slice(home.length).split(path.sep).join('/')}`;
  }
  return target.split(path.sep).join('/');
}

function printHelp(ui) {
  const h = (text) => ui.line(ui.style('bold', text));
  ui.line('');
  ui.line(`  ${ui.style('coral bold', 'Rook')} ${ui.style('dim', `v${VERSION}`)} — ${TAGLINE}`);
  ui.line('');
  h('USAGE');
  ui.line('  rook                         Start a session in the current folder');
  ui.line('  rook "task"                  Run one task and exit');
  ui.line('  rook doctor                  Check the active endpoint, key, and model');
  ui.line('  rook models                  List the models on the active endpoint');
  ui.line('  rook tiers                   List the three local model tiers');
  ui.line('  rook config                  Show the config file and profiles');
  ui.line('  rook uninstall               Remove an installed copy of Rook');
  ui.line('');
  h('OPTIONS');
  ui.line('  --offline                    Use the local profile (no internet needed)');
  ui.line('  --online                     Use the online profile');
  ui.line('  -m, --model <name>           Use another model for this run');
  ui.line('  --tier <level>               Use a local model tier: low, mid, or high');
  ui.line('  --base-url <url>             Use another OpenAI-compatible API base URL');
  ui.line('  --max-steps <n>              Limit model steps per task (default 16)');
  ui.line('  -y, --yes                    Approve file writes and commands without asking');
  ui.line('  --purge                      With uninstall: remove the config folder too');
  ui.line('  --no-color                   Disable color');
  ui.line('  --no-spinner                 Disable the waiting spinner');
  ui.line('  -h, --help                   Show this help');
  ui.line('  -v, --version                Show the version');
  ui.line('');
  h('HOW IT WORKS');
  ui.line('  Rook reads your request, picks a tool, and shows each step. Rook asks');
  ui.line('  before it writes files or runs shell commands. Use /help in a session.');
  ui.line('');
  h('CONFIG');
  ui.line('  Config file:   ~/.rook/config.json  (ROOK_HOME changes the config folder)');
  ui.line('  Offline:       Ollama at http://127.0.0.1:11434/v1. Tiers: low, mid, high');
  ui.line('  Online:        BytePlus ModelArk, key in ARK_API_KEY');
  ui.line('  Env overrides: ROOK_API_KEY, ROOK_MODEL, ROOK_BASE_URL, ROOK_MODE, ROOK_TIER');
  ui.line('  Run `rook config` to see the current profiles. Run `rook doctor` to test.');
  ui.line('');
  h('EXAMPLES');
  ui.line('  rook "summarize this project and list the main files"');
  ui.line('  rook --offline "add a .gitignore for Node.js"');
  ui.line('  rook --online --model dola-seed-2-1-turbo-260628 "fix the failing test"');
  ui.line('');
  ui.line(ui.style('dim', '  For scripts, add --yes to allow writes and commands without prompts.'));
  ui.line('');
}

async function showConfig({ ui, config, configFile, created, warning, env }) {
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Rook config')}`);
  ui.line(`  File       ${configFile}${created ? ' (created)' : ''}`);
  ui.line(`  Mode       ${config.mode}${config.mode === 'auto' ? ' (online if an online key exists, else offline)' : ''}`);
  ui.line('  Tiers      low, mid, high (run `rook tiers` to compare)');
  ui.line(`  Approvals  ${config.approvals === false ? 'off (writes and commands run without asking)' : 'on (ask before writes and commands)'}`);
  ui.line(`  Max steps  ${config.maxSteps}`);
  ui.line(`  Shell wait ${config.shellTimeoutSeconds}s`);
  ui.line('');
  for (const key of ['local', 'online']) {
    const profile = config.profiles[key];
    const modeName = key === 'local' ? 'offline' : 'online';
    const keyValue = apiKeyFor(profile, env);
    const keyLabel = key === 'local'
      ? 'API key    not needed'
      : `API key    ${keyValue ? `set (${profile.apiKeyEnv && env[profile.apiKeyEnv] ? profile.apiKeyEnv : env.ROOK_API_KEY ? 'ROOK_API_KEY' : 'config'})` : `missing (${profile.apiKeyEnv || 'ROOK_API_KEY'})`}`;
    ui.line(`  ${ui.style('bold', modeName)}  ${ui.style('dim', profile.label || '')}`);
    ui.line(`    Model      ${profile.model}`);
    if (key === 'local') {
      const tier = MODEL_TIERS.find((item) => item.model === profile.model);
      if (tier) ui.line(`    Tier       ${tier.key} (${tier.label}, ${tier.memory})`);
    }
    ui.line(`    Endpoint   ${profile.baseUrl}`);
    ui.line(`    ${keyLabel}`);
    ui.line('');
  }
  ui.line(ui.style('dim', '  Change models or endpoints in the config file.'));
  ui.line(ui.style('dim', '  Env overrides: ROOK_API_KEY, ROOK_MODEL, ROOK_BASE_URL, ROOK_MODE.'));
  if (warning) ui.warn(warning);
  ui.line('');
  return 0;
}

async function runDoctor({ ui, config, configFile, created, warning, env, flags, workspace, profileOverride = null }) {
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Rook doctor')}`);
  ui.line('');
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  ui.field('Node', `${process.version}${nodeMajor >= 20 ? ' (supported)' : ' (needs Node.js 20 or newer)'}`);
  let writable = true;
  try {
    await fs.access(workspace, fs.constants.W_OK);
  } catch {
    writable = false;
  }
  ui.field('Workspace', `${displayPath(workspace, env)}${writable ? ' (writable)' : ' (not writable)'}`);
  ui.field('Config', `${displayPath(configFile, env)}${created ? ' (created)' : ''}`);
  const profile = profileOverride || resolveProfile({ config, flags, env });
  ui.field('Mode', `${profile.mode} (${profile.selection})`);
  ui.field('Profile', profile.label);
  ui.field('Model', profile.model);
  if (profile.mode === 'offline') {
    const tier = profile.tier || MODEL_TIERS.find((item) => item.model === profile.model);
    if (tier) ui.field('Tier', `${tier.key} (${tier.label}, ${tier.memory})`);
  }
  ui.field('Endpoint', profile.baseUrl);
  if (profile.mode === 'online') {
    ui.field('API key', profile.apiKey ? `set (${profile.keySource})` : `missing (${profile.apiKeyEnv || 'ROOK_API_KEY'})`);
  } else {
    ui.field('API key', 'not needed');
  }
  ui.line('');

  let ok = nodeMajor >= 20 && writable;
  if (!writable) {
    ui.fail('The workspace folder is not writable. Check its permissions.');
  }
  if (profile.mode === 'online' && !profile.apiKey) {
    ui.fail('No online API key.');
    ui.tip(`Set ${profile.apiKeyEnv || 'ROOK_API_KEY'} (or ROOK_API_KEY), open a new terminal, then run \`rook doctor\` again.`);
    ui.tip('For the default BytePlus profile, create a ModelArk API key and set ARK_API_KEY.');
    ok = false;
  } else {
    ui.note('Checking the endpoint and model list...');
    try {
      const listed = await listModels(profile, { timeoutMs: 8000 });
      if (!listed.ok) {
        ui.fail(`Endpoint answered HTTP ${listed.status}: ${listed.error}`);
        if (listed.status === 401 || listed.status === 403) {
          ui.tip(`Check the API key (${profile.keySource || 'missing'}).`);
        } else if (listed.status === 404) {
          ui.tip('Check the base URL in your config, or pass --base-url.');
        } else {
          ui.tip('The endpoint is reachable, but it refused the model list request.');
        }
        ok = false;
      } else {
        ui.ok(`Endpoint reachable (${listed.models.length} model${listed.models.length === 1 ? '' : 's'} listed).`);
        const exact = listed.models.includes(profile.model);
        const contains = !exact && listed.models.some((name) => name === `${profile.model}:latest` || name.startsWith(`${profile.model}:`));
        if (exact || contains) {
          ui.ok(`Model "${profile.model}" is available.`);
        } else if (profile.mode === 'offline') {
          ui.fail(`Model "${profile.model}" is not in the local list.`);
          ui.tip(`Run: ollama pull ${profile.model}`);
          if (listed.models.length) ui.tip(`Local models: ${listed.models.join(', ')}`);
          ok = false;
        } else {
          ui.warn(`Model "${profile.model}" is not in the listed models.`);
          ui.tip('If the next request fails, set ROOK_MODEL or edit profiles.online.model. Providers may list different names.');
          if (listed.models.length) ui.tip(`Sample: ${listed.models.slice(0, 8).join(', ')}`);
        }
      }
    } catch (error) {
      ui.fail(error?.message || String(error));
      if (error?.hint) ui.tip(error.hint);
      ok = false;
    }
  }

  ui.line('');
  if (profile.mode === 'offline') {
    if (!ok) {
      ui.tip('No local server yet? Install Ollama, then run: ollama pull qwen3:4b');
      ui.tip('Three local tiers: low qwen3:4b, mid qwen3:8b, high qwen3-coder:30b. Run `rook tiers`.');
      ui.tip('Another local option: point profiles.local.baseUrl at llama.cpp, LM Studio, or vLLM.');
    }
    const onlineKey = apiKeyFor(config.profiles.online, env);
    if (onlineKey) ui.tip('Online mode is ready. Use `rook --online` or `/mode online` in a session.');
    else ui.tip('For online mode, set ARK_API_KEY (BytePlus) or ROOK_API_KEY, then run `rook doctor --online`.');
  } else if (ok) {
    ui.tip('To use offline mode too, run `rook doctor --offline`.');
  }
  if (warning) ui.warn(warning);
  ui.line('');
  if (ok) {
    ui.line(`  ${ui.style('green bold', 'Ready.')} Start with ${ui.style('bold', 'rook "your task"')} or run ${ui.style('bold', 'rook')} for a session.`);
  } else {
    ui.line(`  ${ui.style('yellow bold', 'Not ready yet.')} Fix each item marked ✗, then run \`rook doctor\` again.`);
  }
  ui.line('');
  return ok ? 0 : 1;
}

function createEventRenderer(ui) {
  let spinner = null;
  return (event) => {
    switch (event?.type) {
      case 'thinking_start':
        spinner?.stop();
        spinner = ui.spinner('Thinking');
        break;
      case 'thinking_end':
        spinner?.stop();
        spinner = null;
        break;
      case 'thought':
        if (event.text) ui.thought(event.text);
        break;
      case 'tool_start':
        ui.toolStart(event.tool, event.summary);
        break;
      case 'tool_end':
        ui.toolEnd(event.ok, event.note);
        break;
      case 'tool_denied':
        ui.denied();
        break;
      default:
        break;
    }
  };
}

function createApprover({ ui, rl, autoApprove }) {
  let warnedNoTty = false;
  return async (toolName, args, preview) => {
    if (autoApprove) return true;
    if (!rl) {
      if (!warnedNoTty) {
        ui.warn('Approval needed, but stdin is not a terminal. Use --yes to allow writes and commands.');
        warnedNoTty = true;
      }
      return false;
    }
    ui.approval(toolName, preview);
    const answer = await rl.question(`  ${ui.style('bold', 'Allow?')} ${ui.style('dim', '[y/N]')} `);
    return /^y(es)?$/i.test(answer.trim());
  };
}

function reportError(ui, error) {
  ui.error(error?.message || String(error));
  if (error?.hint) ui.hint(error.hint);
}

function printSessionHelp(ui) {
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Session commands')}`);
  ui.line('  /help                     Show this list');
  ui.line('  /status                   Show mode, model, endpoint, and approvals');
  ui.line('  /model [name]             Show or change the model for this session');
  ui.line('  /tier [low|mid|high]      Show or switch the local model tier');
  ui.line('  /mode offline|online      Switch the model profile');
  ui.line('  /clear                    Clear the conversation');
  ui.line('  /doctor                   Check the active endpoint and model');
  ui.line('  /models                   List the models on the active endpoint');
  ui.line('  /exit                     Leave Rook');
  ui.line('');
  ui.line(`  ${ui.style('dim', 'Any other text is sent to Rook as a task. Use the arrow keys for history.')}`);
  ui.line('');
}

async function startInteractive({
  ui,
  agent,
  initialProfile,
  autoApprove,
  config,
  configFile,
  created,
  warning,
  env,
  flags,
  workspace,
  displayWorkspace,
}) {
  let currentProfile = initialProfile;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, historySize: 200 });
  const approve = createApprover({ ui, rl, autoApprove });
  agent.approve = approve;

  ui.banner({ mode: currentProfile.mode, model: currentProfile.model, workspace: displayWorkspace });
  if (currentProfile.mode === 'offline') {
    ui.note('Offline mode. Rook talks only to your local model endpoint.');
  } else {
    ui.note(`Online mode via ${currentProfile.label}.`);
  }
  ui.line('');

  const handleSlash = async (lineText) => {
    const parts = lineText.trim().split(/\s+/);
    const command = parts[0].toLowerCase();
    const rest = parts.slice(1);
    switch (command) {
      case '/help':
        printSessionHelp(ui);
        break;
      case '/status':
        ui.line('');
        ui.field('Mode', currentProfile.mode);
        ui.field('Profile', currentProfile.label);
        ui.field('Model', currentProfile.model);
        ui.field('Endpoint', currentProfile.baseUrl);
        ui.field('Workspace', displayWorkspace);
        ui.field('Approvals', autoApprove ? 'off (writes and commands run without asking)' : 'on (ask before writes and commands)');
        ui.field('Max steps', String(agent.maxSteps));
        ui.field('History', `${agent.messageCount} message${agent.messageCount === 1 ? '' : 's'}`);
        ui.line('');
        break;
      case '/model': {
        const next = rest.join(' ').trim();
        if (!next) {
          ui.line(`  Model: ${ui.style('bold', currentProfile.model)}`);
        } else {
          currentProfile = { ...currentProfile, model: next };
          agent.setProfile(currentProfile);
          ui.line(`  ${ui.style('green', '✓')} Session model set to ${ui.style('bold', next)}.`);
        }
        break;
      }
      case '/tier': {
        const want = (rest[0] || '').toLowerCase();
        if (!want) {
          ui.line('');
          ui.line(`  ${ui.style('bold', 'Local model tiers')}`);
          printTierList(ui, currentProfile);
          const activeTier = currentProfile.mode === 'offline'
            ? MODEL_TIERS.find((item) => item.model === currentProfile.model)
            : null;
          const currentLabel = activeTier ? activeTier.key : currentProfile.mode === 'offline' ? 'custom model' : 'online mode';
          ui.line(ui.style('dim', `  Current: ${currentLabel}. Use /tier low, /tier mid, or /tier high.`));
          ui.line('');
          break;
        }
        const tier = findModelTier(want);
        if (!tier) {
          ui.warn('Use /tier low, /tier mid, or /tier high.');
          break;
        }
        const nextProfile = resolveProfile({ config, flags: { mode: 'offline', tier: tier.key }, env });
        currentProfile = { ...nextProfile, selection: 'session' };
        agent.setProfile(currentProfile);
        ui.line(`  ${ui.style('green', '✓')} Local tier set to ${ui.style('bold', tier.key)} · ${tier.model} · ${tier.label}.`);
        break;
      }
      case '/mode': {
        const want = (rest[0] || '').toLowerCase();
        if (!want) {
          ui.line(`  Mode: ${ui.style('bold', currentProfile.mode)} (${currentProfile.model})`);
          break;
        }
        if (want !== 'offline' && want !== 'online') {
          ui.warn('Use /mode offline or /mode online.');
          break;
        }
        const nextProfile = resolveProfile({ config, flags: { mode: want }, env });
        if (nextProfile.missingKey) {
          ui.error('No online API key is set. Rook stays in offline mode.');
          ui.hint(`Set ${nextProfile.apiKeyEnv || 'ROOK_API_KEY'} (or ROOK_API_KEY), open a new terminal, and try again.`);
          break;
        }
        currentProfile = { ...nextProfile, selection: 'session' };
        agent.setProfile(currentProfile);
        ui.line(`  ${ui.style('green', '✓')} Switched to ${currentProfile.mode} · ${currentProfile.model} · ${currentProfile.label}`);
        break;
      }
      case '/clear':
        agent.clear();
        ui.line(`  ${ui.style('green', '✓')} Cleared the conversation.`);
        break;
      case '/doctor':
        await runDoctor({
          ui, config, configFile, created, warning, env, flags, workspace,
          profileOverride: currentProfile,
        });
        break;
      case '/models':
        await runModels({ ui, profile: currentProfile });
        break;
      case '/exit':
      case '/quit':
      case '/q':
        return 'exit';
      default:
        ui.warn(`Unknown command ${parts[0]}. Type /help for the list.`);
        break;
    }
    return 'continue';
  };

  try {
    while (true) {
      let input;
      try {
        input = await rl.question(ui.prompt());
      } catch {
        ui.line('');
        break;
      }
      const text = input.trim();
      if (!text) continue;
      if (text.startsWith('/')) {
        const action = await handleSlash(text);
        if (action === 'exit') break;
        continue;
      }
      try {
        const result = await agent.run(text);
        if (result?.answer) ui.answer(result.answer);
      } catch (error) {
        ui.line('');
        reportError(ui, error);
        ui.line('');
      }
    }
  } finally {
    rl.close();
  }
  ui.line(ui.style('dim', 'Session closed.'));
  return 0;
}

function printTierList(ui, currentProfile = null) {
  for (const tier of MODEL_TIERS) {
    const active = currentProfile && currentProfile.mode === 'offline' && currentProfile.model === tier.model;
    ui.line(`  ${active ? ui.style('mint', '*') : ' '} ${ui.style('bold', tier.key.padEnd(5))} ${tier.model.padEnd(18)} ${tier.size.padEnd(7)} ${tier.label}`);
    ui.line(`      ${tier.note} Needs ${tier.memory}.`);
  }
}

function runTiers({ ui }) {
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Rook model tiers')}`);
  ui.line('');
  printTierList(ui);
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Use a tier')}   rook --tier low|mid|high`);
  ui.line(`  ${ui.style('bold', 'Pull a tier')}  ollama pull <model>`);
  ui.line(`  ${ui.style('bold', 'Session')}      /tier low|mid|high`);
  ui.line(ui.style('dim', '  A tier sets the local offline model. --model still wins for one run.'));
  ui.line('');
  return 0;
}

async function runModels({ ui, profile }) {
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Rook models')}`);
  ui.field('Mode', profile.mode);
  ui.field('Endpoint', profile.baseUrl);
  if (profile.missingKey) {
    ui.fail(`No API key for the online profile (${profile.label}).`);
    ui.tip(`Set ${profile.apiKeyEnv || 'ROOK_API_KEY'} (or ROOK_API_KEY), then try again.`);
    ui.line('');
    return 1;
  }
  ui.note('Reading the model list...');
  try {
    const listed = await listModels(profile, { timeoutMs: 8000 });
    if (!listed.ok) {
      ui.fail(`Endpoint answered HTTP ${listed.status}: ${listed.error}`);
      ui.line('');
      return 1;
    }
    ui.line('');
    if (listed.models.length === 0) {
      ui.warn('The endpoint returned no models.');
      if (profile.mode === 'offline') ui.tip(`Pull one with: ollama pull ${profile.model}`);
    } else {
      for (const name of listed.models) {
        const current = name === profile.model || name === `${profile.model}:latest`;
        ui.line(`  ${current ? ui.style('mint', '*') : ' '} ${current ? ui.style('bold', name) : name}`);
      }
      ui.line('');
      ui.note(`${listed.models.length} model${listed.models.length === 1 ? '' : 's'}. * is the current model (${profile.model}).`);
    }
  } catch (error) {
    ui.fail(error?.message || String(error));
    if (error?.hint) ui.tip(error.hint);
    ui.line('');
    return 1;
  }
  ui.line('');
  return 0;
}

async function confirmYes({ ui, question, yes, stdin = process.stdin }) {
  if (yes) return 'yes';
  if (!stdin.isTTY) {
    ui.error('Approval needed, but stdin is not a terminal. Run: rook uninstall --yes');
    return 'no-tty';
  }
  const rl = readline.createInterface({ input: stdin, output: process.stdout });
  let answer = '';
  try {
    answer = await rl.question(`  ${ui.style('bold', question)} ${ui.style('dim', '[y/N]')} `);
  } catch {
    answer = '';
  } finally {
    rl.close();
  }
  return /^y(es)?$/i.test(answer.trim()) ? 'yes' : 'no';
}

async function runUninstall({ ui, env, flags, appRoot, home = os.homedir(), platform = process.platform }) {
  const layout = detectInstall({ appRoot, platform, env, home });
  if (!layout) {
    ui.error('Rook is not installed in an install folder.');
    ui.hint('Run `rook uninstall` from the installed rook command. A repo or an unpacked bundle is not changed.');
    return 1;
  }
  ui.line('');
  ui.line(`  ${ui.style('bold', 'Uninstall Rook')}`);
  ui.field('Folder', displayPath(layout.installDir, env));
  if (layout.kind === 'unix') ui.field('Command', displayPath(layout.launcher, env));
  else ui.field('Remover', displayPath(layout.uninstaller, env));
  if (flags.purge) ui.field('Config', 'remove too');
  ui.line('');

  const answer = await confirmYes({ ui, question: 'Remove Rook?', yes: flags.yes, stdin: process.stdin });
  if (answer === 'no-tty') return 1;
  if (answer === 'no') {
    ui.line('  Nothing was removed.');
    ui.line('');
    return 0;
  }

  if (layout.kind === 'windows') {
    if (flags.purge) {
      const configDir = configDirFor({ env, home });
      await fs.rm(configDir, { recursive: true, force: true });
      ui.ok(`Removed config in ${displayPath(configDir, env)}`);
    }
    const ext = path.extname(layout.uninstaller).toLowerCase();
    if (ext === '.exe') {
      // NSIS: silent uninstall. The uninstaller copies itself to TEMP and finishes there.
      const result = spawnSync(layout.uninstaller, ['/S'], { stdio: 'ignore', env });
      if (result.error) {
        ui.error(`Could not start ${layout.uninstaller}: ${result.error.message}`);
        return 1;
      }
    } else if (ext === '.ps1') {
      // Run the uninstaller now. It removes app files, the launcher, shortcuts, and PATH.
      const shell = env.ROOK_POWERSHELL || 'powershell';
      const result = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', layout.uninstaller], { stdio: 'ignore', env });
      if (result.error) {
        ui.error(`Could not run ${layout.uninstaller}: ${result.error.message}`);
        return 1;
      }
      if (result.status !== 0) {
        ui.error(`The uninstaller exited with code ${result.status}.`);
        return 1;
      }
    } else {
      const comspec = env.ComSpec || 'cmd.exe';
      spawnSync(comspec, ['/c', layout.uninstaller], { stdio: 'ignore', env });
    }
    ui.ok('Rook is being removed. Ollama and local models are not changed.');
    ui.line('');
    return 0;
  }

  const result = await uninstallUnix({ appRoot, env, home, purge: flags.purge });
  for (const action of result.actions) ui.ok(action);
  if (result.keptConfig) {
    ui.note(`Kept your config in ${displayPath(result.keptConfig, env)}. Add --purge to remove it too.`);
  }
  ui.line('');
  ui.line(`  ${ui.style('green bold', 'Rook was removed.')} Ollama and local models are not changed.`);
  ui.line('');
  return 0;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`Rook: ${error.message}\nRun \`rook --help\` for usage.\n`);
      return 2;
    }
    throw error;
  }
  const { flags, positionals } = parsed;
  const ui = createUi({
    stream: process.stdout,
    errStream: process.stderr,
    color: colorEnabled(flags, env),
    spinner: flags.spinner !== false && Boolean(process.stdout.isTTY) && env.TERM !== 'dumb',
  });

  if (flags.help) {
    printHelp(ui);
    return 0;
  }
  if (flags.version) {
    ui.line(`Rook ${VERSION} — ${TAGLINE}`);
    return 0;
  }

  let config;
  let configFile;
  let created = false;
  let warning = '';
  try {
    ({ config, path: configFile, created, warning } = await loadConfig(env));
  } catch (error) {
    ui.error(error.message);
    return 1;
  }

  let workspace;
  try {
    workspace = await fs.realpath(process.cwd());
  } catch {
    workspace = path.resolve(process.cwd());
  }
  const displayWorkspace = displayPath(workspace, env);
  const profile = resolveProfile({ config, flags, env });

  // Top-level helper commands.
  const first = positionals[0];
  if (first === 'doctor' && positionals.length === 1) {
    return runDoctor({ ui, config, configFile, created, warning, env, flags, workspace });
  }
  if (first === 'config' && positionals.length === 1) {
    return showConfig({ ui, config, configFile, created, warning, env });
  }
  if (first === 'models' && positionals.length === 1) {
    return runModels({ ui, profile });
  }
  if (first === 'tiers' && positionals.length === 1) {
    return runTiers({ ui });
  }
  if (first === 'uninstall' && positionals.length === 1) {
    return runUninstall({ ui, env, flags, appRoot: APP_ROOT });
  }
  if ((first === 'help' || first === '--help') && positionals.length === 1) {
    printHelp(ui);
    return 0;
  }

  if (profile.missingKey) {
    ui.error(`No API key for the online profile (${profile.label}).`);
    ui.hint(`Set ${profile.apiKeyEnv || 'ROOK_API_KEY'} (or ROOK_API_KEY), open a new terminal, then try again.`);
    ui.hint('For BytePlus, create a ModelArk API key first. Run `rook doctor --online` to test it.');
    ui.hint('To work offline instead, run: rook --offline');
    return 1;
  }
  if (warning) ui.warn(warning);

  const tools = createTools({ workspace, config });
  const autoApprove = flags.yes === true || config.approvals === false;
  const maxSteps = flags.maxSteps ?? config.maxSteps;
  const emit = createEventRenderer(ui);
  const chat = (messages, activeProfile) => chatCompletion(activeProfile, messages);
  const agent = new Agent({
    profile,
    config,
    workspace,
    tools,
    chat,
    approve: async () => false,
    autoApprove,
    emit,
    maxSteps,
  });

  const isInteractive = positionals.length === 0;
  if (isInteractive) {
    return startInteractive({
      ui, agent, initialProfile: profile, autoApprove, config, configFile, created, warning, env, flags, workspace, displayWorkspace,
    });
  }

  // One-shot task.
  const promptText = positionals.join(' ').trim();
  let rl = null;
  if (!autoApprove && process.stdin.isTTY) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  }
  agent.approve = createApprover({ ui, rl, autoApprove });
  try {
    const result = await agent.run(promptText);
    if (result?.answer) ui.answer(result.answer);
    return 0;
  } catch (error) {
    reportError(ui, error);
    return 1;
  } finally {
    if (rl) rl.close();
  }
}

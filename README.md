![Rook — Your command line, handled.](brand/banner.svg)

# Rook

**Your command line, handled.**

Rook is an agentic terminal assistant for PCs and laptops. Give it a task in plain language. It inspects your project, edits files, runs checks, and shows each step. It asks before it writes files or runs shell commands.

- **Offline:** use a local model through Ollama, llama.cpp, LM Studio, or any OpenAI-compatible local server. No cloud key is needed.
- **Online:** use BytePlus ModelArk or any OpenAI-compatible cloud API. Rook picks online mode when an online key is set.
- **Zero runtime dependencies:** only Node.js 20 or newer. No packages to install for offline use.
- **Small, visible tool set:** list files, read, write, replace, search, and run a command.
- **Easy setup:** a Windows setup `.exe` (pick the folder, install Ollama, pick models) and a macOS/Linux archive.

Start on the [download page](https://rook-site-six.vercel.app/download.html) for the 3, 2, 1 steps and the model checker.

## Quick start: 3, 2, 1

1. **Install Node.js 20 or newer.** Check with `node --version`. Get the LTS version from [nodejs.org](https://nodejs.org/).
2. **Run the installer.**
   - **Windows:** run `site/downloads/rook-0.1.0-windows-setup.exe` and approve the admin prompt. Pick the folder (default `C:\Program Files\Rook`). Keep **Ollama** ticked, tick the models you want, then finish.
   - **macOS / Linux:** unpack `site/downloads/rook-0.1.0-macos-linux.tar.gz` and run `sh install.sh`. Type model numbers at the prompt, or `5` for none.
   - **Node.js only:** from this folder run `npm install -g .`, then `rook --version`.
3. **Open a new terminal and start Rook.**

   ```bash
   rook --offline     # local model through Ollama
   rook --online      # cloud model (needs ARK_API_KEY)
   ```

## How to use Rook: step by step

1. **Install Node.js 20 or newer.** Check with `node --version`. Download the LTS version from [nodejs.org](https://nodejs.org/).
2. **Install Rook.** Pick one way:
   - **Windows setup .exe:** run `site/downloads/rook-0.1.0-windows-setup.exe` and approve the admin prompt. Pick the install folder (default `C:\Program Files\Rook`). On the components page, keep Ollama ticked to install Ollama, and tick the local models you want, or tick none. The setup adds the `rook` command to your system PATH and pulls the ticked models with Ollama.
   - **macOS / Linux archive:** unpack `site/downloads/rook-0.1.0-macos-linux.tar.gz` and run `sh install.sh`. Type model numbers at the prompt, or `5` for none.
   - **Node.js way:** from this folder run `npm install -g .`, then check it with `rook --version`. Or run it without installing: `node bin/rook.js --version`.
3. **Choose models (optional).** Models are not inside the installer. See [model choices](#model-choices). The Windows setup installs Ollama for you and pulls the models you tick. With no models, use online mode or pull one later: `ollama pull qwen3:4b`. See [the model checker](site/download.html#models).
   - **Offline:** Install [Ollama](https://ollama.com/download), then run `ollama pull qwen3:4b` (or pick a model in the installer).
   - **Online:** Get a BytePlus ModelArk key and set `ARK_API_KEY` in your environment. See [Online setup](#online-setup-byteplus-modelark).
4. **Open your project folder.** Rook works only inside the folder where you start it.

   ```bash
   cd ~/projects/my-app
   ```

5. **Check the setup.**

   ```bash
   rook doctor --offline    # local model
   rook doctor --online     # cloud model
   ```

   Fix each item marked ✗ before you continue.
6. **Start Rook.**

   ```bash
   rook --offline                    # session with the local model
   rook --online                     # session with the cloud model
   rook --offline "your task here"   # one task, then exit
   ```

   If you leave out `--offline` and `--online`, Rook uses online when an online key is set. Without a key, it uses offline mode.
7. **Describe the task in plain words.** For example: `find the failing test and fix it`. Rook shows a short plan and each tool call.
8. **Review each change.** Rook asks before it writes a file or runs a command. Type `y` to allow the action. Any other answer denies it.
9. **Manage the session.** Type `/help` for commands, `/status` to see the active model, `/mode online` or `/mode offline` to switch, `/model <name>` to change the model, `/clear` to start a new task, and `/exit` to leave.

## Installers

| File | Platform | What it does |
| --- | --- | --- |
| `site/downloads/rook-0.1.0-windows-setup.exe` | Windows 10/11 | Setup `.exe`. Asks for the install folder (default `C:\Program Files\Rook`), copies Rook there, adds a `rook.cmd` launcher to the system PATH, checks the install, can download and install Ollama from ollama.com, and pulls the models you tick (optional). Adds an uninstaller. Needs admin rights. |
| `site/downloads/rook-0.1.0-macos-linux.tar.gz` | macOS / Linux | Contains `install.sh`. Copies Rook to `~/.local/share/rook`, creates `~/.local/bin/rook`, adds `~/.local/bin` to your shell profile if needed, asks which models to pull (optional), and checks the install. No admin rights needed. |

Both installers need Node.js 20 or newer already installed. They do not download Node.js or npm packages. The Windows setup and the PowerShell fallback need admin rights for `C:\Program Files\Rook` and the system PATH; the macOS/Linux installer needs no admin rights. Models are optional; the Windows installers can install Ollama and pull them, or you can use online mode.

### Windows setup .exe

1. **Welcome page.** Continue to the folder page.
2. **Install folder page.** The default is `C:\Program Files\Rook`. Type another folder if you want one, for example `D:\Apps\Rook`.
3. **Components page.**
   - **Rook agent (required):** the app files and the `rook` command.
   - **Ollama (recommended for local models):** the setup downloads `OllamaSetup.exe` from ollama.com, installs it without a window, and starts it. If Ollama is already installed, the setup skips this step.
   - **Models:** tick one or more, or tick none. Each model downloads with Ollama during setup.
4. **Install page.** The setup copies the files, adds `<install folder>\bin` to the system PATH, checks `rook --version`, installs Ollama, and pulls the ticked models.
5. **Finish.** Open a new terminal to load the new PATH.

What the setup writes:

- App files: `<install folder>\app`
- Command: `<install folder>\bin\rook.cmd`
- Uninstaller: `<install folder>\uninstall.exe`
- Registry: `HKLM\Software\Rook` and an entry in Apps & features
- If a model download fails or Ollama is missing: `<install folder>\pull-models.cmd`. Install Ollama, then run that file to pull the models.
- If no config exists yet: `%USERPROFILE%\.rook\config.json`, with the first ticked model as the offline default (only when it is not `qwen3:4b`).

To remove Rook, open Apps & features and uninstall **Rook**, or run `uninstall.exe` in the install folder. Uninstall puts the system PATH back as it was. Ollama stays installed; remove it from Apps & features if you do not want it.

### Windows PowerShell fallback

Use this when you cannot run the setup `.exe`. It does the same install from this repository folder.

```powershell
# In PowerShell as Administrator:
powershell -NoProfile -ExecutionPolicy Bypass -File .\site\installer\windows\install.ps1
```

- Needs admin rights. It writes to `C:\Program Files\Rook` and to the system PATH.
- Asks for the install folder. The default is `C:\Program Files\Rook`.
- Installs Ollama from ollama.com when Ollama is missing, and starts it. If Ollama is already installed, it skips this step.
- Adds `<install folder>\bin` to the system PATH, writes `HKLM\Software\Rook`, and adds a Rook entry in Apps & features.
- Writes `<install folder>\uninstall.ps1` and `uninstall.cmd`. Run `uninstall.cmd` as Administrator to remove Rook. It puts the system PATH back as it was.
- Asks which models to pull. If Ollama is missing or a download fails, it writes `<install folder>\pull-models.cmd`.

Set variables to skip a prompt:

```powershell
$env:ROOK_INSTALL_DIR = "D:\Apps\Rook"   # skip the folder prompt
$env:ROOK_MODELS = "qwen3:4b,qwen3:8b"   # skip the model prompt (use "none" for no models)
$env:ROOK_SKIP_OLLAMA = "1"              # skip the Ollama install
```

### macOS / Linux archive

```bash
tar -xzf ~/Downloads/rook-0.1.0-macos-linux.tar.gz
cd rook-0.1.0
sh install.sh
```

You can skip the model prompt with an environment variable:

```bash
ROOK_MODELS="qwen3:4b,qwen3:8b" sh install.sh
ROOK_MODELS=none sh install.sh
```

Uninstall: delete `~/.local/share/rook`, `~/.local/bin/rook`, and the Rook block in your shell profile.

### Model choices

| Model | Size | Good for |
| --- | --- | --- |
| `qwen3:4b` | 2.6 GB | Default. Good all-round local model. |
| `llama3.2:3b` | 2.0 GB | Small and fast. Low-memory laptops. |
| `qwen2.5-coder:7b` | 4.7 GB | Code reading and edits. |
| `qwen3:8b` | 5.2 GB | Harder tasks. Needs more RAM. |

The first model you pick becomes the default offline model when no config exists yet. If Ollama is missing, the installer writes `pull-models.cmd` (Windows) or `pull-models.sh` (macOS/Linux).

### Node.js way

From this folder:

```bash
npm install -g .
rook --version
```

You can also run it without installing:

```bash
node bin/rook.js --version
```

`npm install -g .` installs the `rook` command from the local folder. Rook does not download any runtime packages.

### Preview and rebuild the installer website

```bash
# Preview the site locally, then open http://localhost:8000/download.html
python3 -m http.server 8000 --directory site

# Rebuild the download bundles after a change to the CLI, brand files, or installer scripts
npm run build:installers
```

The Windows `.exe` is built with NSIS 3 (`makensis`). Install NSIS or set `MAKENSIS=/path/to/makensis` (and `NSISDIR` if needed). The Unix archive is built by `scripts/build-installers.mjs` with no third-party packages. The Unix installer is tested with a clean install. The Windows `.exe` build is checked by NSIS, but the `.exe` needs a Windows machine to run.

## Brand kit

Rook has a complete identity in [`brand/`](brand/).

| File | What it is |
| --- | --- |
| [`brand/brand-board.html`](brand/brand-board.html) | Visual brand board. Open it in any browser. |
| [`brand/BRAND.md`](brand/BRAND.md) | Brand guide: story, logo rules, palette, contrast checks, type, messaging. |
| [`brand/TONE-OF-VOICE.md`](brand/TONE-OF-VOICE.md) | Tone of voice, journey examples, say/don't table, and copy bank. |
| [`brand/logo-mark.svg`](brand/logo-mark.svg) | Rook mark and app icon. |
| [`brand/logo-lockup-on-dark.svg`](brand/logo-lockup-on-dark.svg) | Primary logo with tagline for dark backgrounds. |
| [`brand/logo-lockup-on-light.svg`](brand/logo-lockup-on-light.svg) | Primary logo with tagline for light backgrounds. |
| [`brand/banner.svg`](brand/banner.svg) | 1200 × 630 hero image for README and social preview. |

**Essence:** Quietly capable.  
**Tagline:** Your command line, handled.  
**Descriptor:** An agent in your terminal. Offline or online.

## Requirements

- Node.js 20 or newer (`node --version`).
- For offline mode: [Ollama](https://ollama.com/download) or another local OpenAI-compatible server.
- For online mode: an API key for the default BytePlus ModelArk profile, or another OpenAI-compatible provider.

Rook has no runtime npm dependencies. If you have the folder, you can run it offline.

## Offline setup

1. Install Ollama from <https://ollama.com/download>. The Windows setup can do this for you.
2. Pull a local model:

   ```bash
   ollama pull qwen3:4b
   ```

3. Start Rook in offline mode from the folder you want it to work in:

   ```bash
   rook --offline
   ```

   Or run one task and exit:

   ```bash
   rook --offline "summarize this project"
   ```

4. Check the connection and model at any time:

   ```bash
   rook doctor --offline
   ```

Rook uses `http://127.0.0.1:11434/v1` with model `qwen3:4b` by default. After the model is downloaded, inference needs no internet.

**Use another local server.** Edit `~/.rook/config.json` and set `profiles.local.baseUrl` and `profiles.local.model`. Any server with an OpenAI-compatible `/chat/completions` and `/models` route works. For example, llama.cpp server, LM Studio, or vLLM. `rook doctor` reports if `/models` is missing, but chat can still work if the server supports `/chat/completions`.

**Smaller or larger local models.** Choose a model that fits your RAM and follows JSON instructions. For a low-memory laptop, try a smaller Qwen or Llama instruct model. For harder tasks, use a larger model.

```bash
rook --offline --model qwen3:8b "refactor the logging helper"
```

## Online setup (BytePlus ModelArk)

Rook's default online profile uses BytePlus ModelArk, an OpenAI-compatible API.

| Setting | Value |
| --- | --- |
| Base URL | `https://ark.ap-southeast.bytepluses.com/api/v3` |
| Default model | `dola-seed-2-1-turbo-260628` |
| Key variable | `ARK_API_KEY` |

1. Create a BytePlus account and a ModelArk API key: <https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey>. Enable the model you want in ModelArk and check the current model ID in the model catalog. If your account uses another model ID, set it in the config or with `--model`.
2. Make the key available as `ARK_API_KEY`. Do not paste keys into files that you commit.

   **macOS or Linux (bash/zsh):** add this line to `~/.zshrc` or `~/.bashrc`, then open a new terminal:

   ```bash
   export ARK_API_KEY="your-key-here"
   ```

   **Windows PowerShell (persistent for your user):**

   ```powershell
   [Environment]::SetEnvironmentVariable("ARK_API_KEY", "your-key-here", "User")
   ```

   **Windows Command Prompt (persistent for your user):**

   ```bat
   setx ARK_API_KEY "your-key-here"
   ```

   Open a new terminal after `setx` or `SetEnvironmentVariable`.

3. Test the online profile:

   ```bash
   rook doctor --online
   ```

4. Start Rook. If `ARK_API_KEY` is set, `auto` mode picks online. You can also force it:

   ```bash
   rook --online
   rook --online "add a health check route"
   ```

**Use another online provider.** Edit `profiles.online` in `~/.rook/config.json`:

```json
{
  "profiles": {
    "online": {
      "label": "Online · My provider",
      "baseUrl": "https://api.example.com/v1",
      "model": "my-model",
      "apiKeyEnv": "MY_PROVIDER_API_KEY",
      "apiKey": ""
    }
  }
}
```

Or override it for one run with environment variables:

| Variable | Effect |
| --- | --- |
| `ROOK_API_KEY` | API key for the active profile (works for any provider) |
| `ROOK_MODEL` | Model name |
| `ROOK_BASE_URL` | OpenAI-compatible base URL |
| `ROOK_MODE` | `offline`, `online`, or `auto` |
| `ROOK_HOME` | Config folder (default: `~/.rook`) |

`rook config` never prints key values. It only says whether a key is set.

## Use

```bash
# Start an interactive session in the current folder
rook

# Run one task and exit
rook "find the failing test and fix it"

# Force a mode or model
rook --offline "explain this codebase"
rook --online "write tests for src/api.js"
rook --offline --model qwen3:8b "review README.md"

# Approve writes and commands automatically (for scripts and sandboxes)
rook --offline --yes "add a .gitignore for Node.js"
```

One-shot tasks still ask for approval when stdin is a terminal. If stdin is not a terminal and you did not pass `--yes`, writes and commands are denied. That is deliberate.

### Interactive session

When you start `rook` with no task, it opens a session in the current folder.

| Command | Action |
| --- | --- |
| `/help` | Show session commands |
| `/status` | Show mode, profile, model, endpoint, workspace, and approvals |
| `/model [name]` | Show or change the model for this session |
| `/mode offline\|online` | Switch the model profile |
| `/clear` | Clear the conversation |
| `/doctor` | Check the active endpoint and model |
| `/exit` or `/quit` | Leave Rook |

Any other text is sent to Rook as a task. Use the up and down arrow keys for input history.

### CLI options

| Option | Effect |
| --- | --- |
| `--offline` | Use the local profile |
| `--online` | Use the online profile |
| `-m`, `--model <name>` | Use another model for this run |
| `--base-url <url>` | Use another OpenAI-compatible base URL |
| `--max-steps <n>` | Limit model steps per task (1–200, default 16) |
| `-y`, `--yes` | Approve file writes and commands without asking |
| `--no-color` | Disable color |
| `--no-spinner` | Disable the waiting spinner |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show the version |

### Commands

| Command | What it does |
| --- | --- |
| `rook` | Interactive session in the current folder |
| `rook "task"` | One task, then exit |
| `rook doctor` | Check Node.js, workspace access, config, key, endpoint, and model |
| `rook config` | Show the config file and both profiles |
| `rook help` | Show CLI help |

## Tools

Rook shows one short plan line, then each tool call and a short result.

| Tool | Changes state? | What it does |
| --- | --- | --- |
| `list_files` | No | Lists files and folders. Skips `.git`, `node_modules`, and build output. Depth 1–5. |
| `read_file` | No | Reads a UTF-8 file. Default 200 lines, maximum 400 lines per call. |
| `search_files` | No | Searches text files with a JavaScript regular expression. Skips ignored folders and files over 512 KB. |
| `write_file` | **Yes — asks first** | Creates a file or replaces its full content. Creates parent folders. |
| `replace_in_file` | **Yes — asks first** | Replaces one exact, unique text block. Keeps CRLF line endings. |
| `run_command` | **Yes — asks first** | Runs one non-interactive shell command in the workspace root. Timeout 1–120 seconds. |

You can approve with `y`. Any other answer denies the action. If you deny an action, Rook is told not to retry it and to ask how to continue instead.

### How the agent works

- Rook asks the model for one JSON action per step: a tool call or a final answer.
- This works with almost every chat model, including local models that do not support native tool calling.
- Malformed JSON gets up to two format retries. A plain prose reply is shown as the final answer.
- The loop stops at `--max-steps` and asks the model for a final summary.
- If the model request fails, the failed turn is removed from history so you can retry cleanly.
- Conversation history stays in memory for the session. Nothing is written to a chat log.

## Configuration

The first run creates `~/.rook/config.json` (or `ROOK_HOME/config.json` if `ROOK_HOME` is set). Built-in defaults:

```json
{
  "mode": "auto",
  "maxSteps": 16,
  "approvals": true,
  "shellTimeoutSeconds": 30,
  "profiles": {
    "local": {
      "label": "Offline model",
      "baseUrl": "http://127.0.0.1:11434/v1",
      "model": "qwen3:4b",
      "apiKeyEnv": "",
      "apiKey": "ollama"
    },
    "online": {
      "label": "Online · BytePlus ModelArk",
      "baseUrl": "https://ark.ap-southeast.bytepluses.com/api/v3",
      "model": "dola-seed-2-1-turbo-260628",
      "apiKeyEnv": "ARK_API_KEY",
      "apiKey": ""
    }
  }
}
```

- `mode`: `auto` uses online when an online key exists; otherwise offline. You can also set `offline` or `online`.
- `approvals`: set `false` to run writes and commands without asking. The `--yes` flag does the same for one run.
- `apiKey` in a profile is optional and only for local single-user machines. Prefer `apiKeyEnv`.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `rook` is not recognized after setup | Open a new terminal. The setup adds the `bin` folder to PATH, and new terminals load it. |
| `Rook needs Node.js 20 or newer` | Install the LTS version from [nodejs.org](https://nodejs.org/), open a new terminal, then run the installer again. |
| `rook doctor --offline` cannot reach the model | Check that Ollama is running (`ollama list`), and that the model is pulled (`ollama pull qwen3:4b`). |
| Model download failed during setup | Install Ollama from [ollama.com/download](https://ollama.com/download), open a new terminal, then run `pull-models.cmd` in the install folder (Windows) or `pull-models.sh` on macOS/Linux. |
| Ollama install failed during Windows setup | Check your internet connection. Run the setup again, or install Ollama by hand from [ollama.com/download](https://ollama.com/download). |
| `rook doctor --online` says the key is missing | Set `ARK_API_KEY` as shown in [Online setup](#online-setup-byteplus-modelark), then open a new terminal. |
| The model returns bad JSON | Small local models can struggle. Try again, switch to a larger model with `/model`, or use online mode. |
| A write or command was denied | Rook asks before each change. Run the task again and answer `y`, or use `--yes` on purpose. |
| Windows setup asks for admin | That is expected: the default folder `C:\Program Files\Rook` and the system PATH need it. |
| Want to change the model Rook uses | Use `/model <name>` in a session, `--model <name>` for one run, or edit `~/.rook/config.json`. |

## Security and privacy

- **Workspace boundary:** file tools resolve paths inside the workspace and reject escapes, including symlinks that point outside.
- **Approval first:** writes and shell commands need your approval unless you pass `--yes` or set `"approvals": false` in the config.
- **Not a sandbox:** an approved command runs with your user account. Read the command before you approve it.
- **Output limits:** tool output is clipped before it goes back to the model. Shell commands have a timeout and a 1 MB output buffer.
- **Offline mode:** prompts and file contents go only to the local endpoint you configure.
- **Online mode:** prompts and any file contents the model reads are sent to the online provider. Check that provider's data policy before you use it on private code.
- **Keys:** keep keys in environment variables. `rook config` and `rook doctor` never print key values.

## Current limits

- One agent loop with six tools. No plugins, MCP, subagents, image input, or streaming output.
- The model must return valid JSON actions. Small local models can struggle; Rook retries twice, then stops with a clear message.
- Long sessions are not summarized. Use `/clear` if a local model runs out of context.
- Terminal color is truecolor for brand accents. Main output stays in your terminal's default text color. Set `NO_COLOR=1` or pass `--no-color` to turn color off.
- A local model must be installed and pulled separately. The setup installers can install Ollama and pull optional models, but `rook` itself does not download models.
- Online usage may cost money under your provider's terms. The default BytePlus model ID can change; verify it in the ModelArk catalog.

## Development

```bash
npm run check            # syntax check all source files
npm test                 # 32 tests: protocol, tools, agent loop, CLI
npm run build:installers # rebuild the website downloads (Windows .exe needs NSIS / makensis)
```

The tests use a local mock OpenAI-compatible server. They do not call a live Ollama or BytePlus endpoint. To check a live endpoint, run `rook doctor --offline` or `rook doctor --online`.

### Project layout

```text
bin/rook.js                           CLI entry point
src/cli.js                            Argument parsing, one-shot mode, interactive session, doctor, config
src/agent.js                          Agent loop, approvals, events, step limit
src/protocol.js                       JSON action parser and light repair
src/prompt.js                         System prompt built from tool specs, plus voice rules
src/providers.js                      OpenAI-compatible chat and model-list client
src/tools.js                          Workspace tools and path safety
src/config.js                         Config load, merge, and profile selection
src/ui.js                             Terminal brand, colors, spinner, events
test/                                 Protocol, tool, agent, and CLI tests
brand/                                Logos, banner, brand guide, tone of voice, brand board
site/                                 Installer website: download page, styles, assets, installer sources, downloads
site/installer/windows/rook-setup.nsi NSIS 3 script for the Windows setup .exe
site/installer/windows/install.ps1    PowerShell fallback installer (admin, folder prompt, Ollama)
site/installer/unix/install.sh        macOS / Linux installer
scripts/build-installers.mjs          Build script for the installer archives
```

## Brand in one line

Calm, direct, quietly capable. Say what changed, how it was checked, and what is not verified. Full guidance: [`brand/TONE-OF-VOICE.md`](brand/TONE-OF-VOICE.md).

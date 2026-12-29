import { exec } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export const IGNORED_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.cache',
  'coverage', '__pycache__', '.venv', 'venv', '.idea', '.vscode',
]);

export const TOOL_SPECS = [
  {
    name: 'list_files',
    mutating: false,
    usage: '{"path":".","depth":2}',
    description: 'List files and folders in the workspace. Depth 1–5. Skips .git, node_modules, and build output.',
  },
  {
    name: 'read_file',
    mutating: false,
    usage: '{"path":"src/cli.js","start_line":1,"end_line":200}',
    description: 'Read a UTF-8 text file. Default: first 200 lines. Maximum: 400 lines per call.',
  },
  {
    name: 'write_file',
    mutating: true,
    usage: '{"path":"notes/plan.md","content":"full file text"}',
    description: 'Create a file or replace its whole content. Parent folders are created. Needs user approval.',
  },
  {
    name: 'replace_in_file',
    mutating: true,
    usage: '{"path":"src/app.js","old_text":"exact text","new_text":"new text"}',
    description: 'Replace one exact, unique text block in a file. Read the file first. Needs user approval.',
  },
  {
    name: 'search_files',
    mutating: false,
    usage: '{"pattern":"function main","path":".","max_results":40}',
    description: 'Search text files with a JavaScript regular expression. Case-insensitive unless "case_sensitive":true.',
  },
  {
    name: 'run_command',
    mutating: true,
    usage: '{"command":"npm test","timeout_seconds":30}',
    description: 'Run one non-interactive shell command in the workspace root. Needs user approval. Timeout: 1–120 seconds.',
  },
];

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function countLines(text) {
  if (text === '') return 0;
  return text.split('\n').length;
}

function clip(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n… truncated (${value.length - max} more characters)`;
}

function singleLine(text, max = 80) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function shellForPlatform() {
  return process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh';
}

export function describeShell() {
  return process.platform === 'win32' ? 'cmd.exe (Windows Command Prompt)' : '/bin/sh (POSIX shell)';
}

export function resolveTimeoutSeconds(args, config) {
  return clampInt(args?.timeout_seconds, 1, 120, clampInt(config?.shellTimeoutSeconds, 1, 120, 30));
}

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function insideRoot(rel) {
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolve a model-supplied path inside the workspace, including through symlinks.
 */
export async function resolveWorkspacePath(rootReal, input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('The "path" argument is required.');
  if (input.includes('\0')) throw new Error('The path contains a null byte.');
  const candidate = path.resolve(rootReal, input);
  if (!insideRoot(path.relative(rootReal, candidate))) {
    throw new Error(`Path is outside the workspace: ${input}`);
  }
  let existing = candidate;
  const tail = [];
  while (!(await pathExists(existing))) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    tail.unshift(path.basename(existing));
    existing = parent;
  }
  let realExisting;
  try {
    realExisting = await fs.realpath(existing);
  } catch {
    realExisting = existing;
  }
  const finalPath = path.resolve(realExisting, ...tail);
  const rel = path.relative(rootReal, finalPath);
  if (!insideRoot(rel)) throw new Error(`Path is outside the workspace: ${input}`);
  return { abs: finalPath, rel: rel === '' ? '.' : rel.split(path.sep).join('/') };
}

function summarizeArgs(toolName, args = {}) {
  switch (toolName) {
    case 'list_files':
      return `${args.path || '.'}${args.depth !== undefined ? ` (depth ${args.depth})` : ''}`;
    case 'read_file':
      return `${args.path || '(missing path)'}${args.start_line ? ` (from line ${args.start_line})` : ''}`;
    case 'write_file':
      return `${args.path || '(missing path)'}`;
    case 'replace_in_file':
      return `${args.path || '(missing path)'}`;
    case 'search_files':
      return `/${singleLine(args.pattern, 50)}/${args.path ? ` in ${args.path}` : ''}`;
    case 'run_command':
      return singleLine(args.command, 90) || '(missing command)';
    default:
      return Object.keys(args || {}).length ? JSON.stringify(args).slice(0, 80) : '';
  }
}

export function summarizeToolCall(toolName, args = {}) {
  return summarizeArgs(toolName, args && typeof args === 'object' ? args : {});
}

function describePreview(toolName, args = {}, config = {}) {
  switch (toolName) {
    case 'write_file': {
      const content = typeof args.content === 'string' ? args.content : '';
      const bytes = Buffer.byteLength(content, 'utf8');
      return `Write ${args.path || '(missing path)'} (${countLines(content)} lines, ${bytes} bytes)`;
    }
    case 'replace_in_file':
      return [
        `Edit ${args.path || '(missing path)'}`,
        `  - ${singleLine(args.old_text, 100)}`,
        `  + ${singleLine(args.new_text, 100)}`,
      ].join('\n');
    case 'run_command':
      return `Run command with ${describeShell()} (timeout ${resolveTimeoutSeconds(args, config)}s):\n  ${args.command || '(missing command)'}`;
    default:
      return summarizeArgs(toolName, args);
  }
}

export function createTools({ workspace, config = {} }) {
  const rootReal = workspace;

  async function listFiles(args = {}) {
    const start = await resolveWorkspacePath(rootReal, typeof args.path === 'string' ? args.path : '.');
    const depth = clampInt(args.depth, 1, 5, 2);
    const maxEntries = 250;
    const stat = await fs.stat(start.abs);
    if (!stat.isDirectory()) throw new Error(`Not a directory: ${start.rel}`);
    const entries = [];
    let truncated = false;

    async function walk(dir, relBase, level) {
      let items;
      try {
        items = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      items.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const item of items) {
        if (entries.length >= maxEntries) {
          truncated = true;
          return;
        }
        const rel = relBase === '.' ? item.name : `${relBase}/${item.name}`;
        if (item.isDirectory()) {
          if (IGNORED_DIRS.has(item.name)) continue;
          entries.push(`${rel}/`);
          if (level < depth) await walk(path.join(dir, item.name), rel, level + 1);
        } else if (item.isFile()) {
          entries.push(rel);
        }
        if (truncated) return;
      }
    }

    await walk(start.abs, start.rel, 1);
    const body = entries.length ? entries.join('\n') : '(empty folder)';
    const output = `# ${start.rel} (depth ${depth})\n${body}${truncated ? `\n… truncated at ${maxEntries} entries` : ''}`;
    return { output, note: `${entries.length}${truncated ? '+' : ''} entries in ${start.rel}`, ok: true, display: summarizeArgs('list_files', { path: start.rel === '.' ? '.' : start.rel, depth }) };
  }

  async function readFile(args = {}) {
    const target = await resolveWorkspacePath(rootReal, args.path);
    const stat = await fs.stat(target.abs);
    if (stat.isDirectory()) throw new Error(`Cannot read a directory: ${target.rel}. Use list_files.`);
    const raw = await fs.readFile(target.abs, 'utf8');
    if (raw.includes('\0')) throw new Error(`Refusing to read binary file: ${target.rel}`);
    const text = raw.replace(/\r\n/g, '\n');
    const lines = text.split('\n');
    const total = text.endsWith('\n') ? lines.length - 1 : lines.length;
    const startLine = clampInt(args.start_line, 1, Number.MAX_SAFE_INTEGER, 1);
    let endLine = clampInt(args.end_line, startLine, Number.MAX_SAFE_INTEGER, Math.min(total, startLine + 199));
    if (total === 0) {
      return { output: `# ${target.rel} (empty file)`, note: `Read ${target.rel} (empty)`, ok: true, display: summarizeArgs('read_file', args) };
    }
    if (startLine > total) throw new Error(`start_line ${startLine} is past the end of the file (${total} lines).`);
    endLine = Math.min(endLine, total, startLine + 399);
    let slice = lines.slice(startLine - 1, endLine).join('\n');
    let clipped = false;
    if (slice.length > 30000) {
      slice = slice.slice(0, 30000);
      clipped = true;
    }
    const footer = [];
    if (endLine < total) footer.push(`… ${total - endLine} more lines. Read again with start_line=${endLine + 1}.`);
    if (clipped) footer.push('… output truncated at 30000 characters. Read a shorter range.');
    const output = `# ${target.rel} (lines ${startLine}–${endLine} of ${total})\n${slice}${footer.length ? `\n\n${footer.join('\n')}` : ''}`;
    return {
      output,
      note: `Read ${target.rel} (lines ${startLine}–${endLine} of ${total})`,
      ok: true,
      display: summarizeArgs('read_file', { path: target.rel, start_line: startLine, end_line: endLine }),
    };
  }

  async function writeFile(args = {}) {
    const target = await resolveWorkspacePath(rootReal, args.path);
    if (typeof args.content !== 'string') throw new Error('The "content" argument is required and must be a string.');
    if (target.rel === '.') throw new Error('Cannot write to the workspace folder itself.');
    let existed = false;
    try {
      const stat = await fs.stat(target.abs);
      if (stat.isDirectory()) throw new Error(`Cannot write to a directory: ${target.rel}`);
      existed = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await fs.mkdir(path.dirname(target.abs), { recursive: true });
    await fs.writeFile(target.abs, args.content, 'utf8');
    const bytes = Buffer.byteLength(args.content, 'utf8');
    const lines = countLines(args.content);
    return {
      output: `${existed ? 'Overwrote' : 'Created'} ${target.rel} (${bytes} bytes, ${lines} lines).`,
      note: `${existed ? 'Wrote' : 'Created'} ${target.rel} (${lines} lines)`,
      ok: true,
      display: summarizeArgs('write_file', { path: target.rel }),
    };
  }

  async function replaceInFile(args = {}) {
    const target = await resolveWorkspacePath(rootReal, args.path);
    if (typeof args.old_text !== 'string' || args.old_text === '') throw new Error('The "old_text" argument is required.');
    if (typeof args.new_text !== 'string') throw new Error('The "new_text" argument is required and must be a string (use "" to delete).');
    if (args.old_text === args.new_text) throw new Error('old_text and new_text are the same. Nothing to change.');
    const stat = await fs.stat(target.abs);
    if (stat.isDirectory()) throw new Error(`Cannot edit a directory: ${target.rel}`);
    const original = await fs.readFile(target.abs, 'utf8');
    if (original.includes('\0')) throw new Error(`Refusing to edit binary file: ${target.rel}`);
    const usesCrlf = original.includes('\r\n');
    const normalized = original.replace(/\r\n/g, '\n');
    const oldText = args.old_text.replace(/\r\n/g, '\n');
    const newText = args.new_text.replace(/\r\n/g, '\n');
    const occurrences = normalized.split(oldText).length - 1;
    if (occurrences === 0) {
      throw new Error(`old_text was not found in ${target.rel}. Read the file again and copy the exact text.`);
    }
    if (occurrences > 1) {
      throw new Error(`old_text appears ${occurrences} times in ${target.rel}. Include more surrounding text so it is unique.`);
    }
    const updated = normalized.replace(oldText, () => newText);
    await fs.writeFile(target.abs, usesCrlf ? updated.replace(/\n/g, '\r\n') : updated, 'utf8');
    return {
      output: `Replaced 1 occurrence in ${target.rel} (${countLines(updated)} lines now).`,
      note: `Edited ${target.rel}`,
      ok: true,
      display: summarizeArgs('replace_in_file', { path: target.rel }),
    };
  }

  async function searchFiles(args = {}) {
    const pattern = typeof args.pattern === 'string' ? args.pattern : '';
    if (!pattern) throw new Error('The "pattern" argument is required.');
    let regex;
    try {
      regex = new RegExp(pattern, args.case_sensitive === true ? '' : 'i');
    } catch (error) {
      throw new Error(`Invalid regular expression: ${error.message}`);
    }
    const start = await resolveWorkspacePath(rootReal, typeof args.path === 'string' ? args.path : '.');
    const stat = await fs.stat(start.abs);
    const max = clampInt(args.max_results, 1, 200, 40);
    const matches = [];
    let limitReached = false;
    let fileCapReached = false;
    let filesScanned = 0;

    async function scanFile(abs, rel) {
      if (filesScanned >= 4000) {
        fileCapReached = true;
        return;
      }
      if (limitReached || fileCapReached) return;
      let info;
      try {
        info = await fs.stat(abs);
      } catch {
        return;
      }
      if (!info.isFile() || info.size > 512 * 1024) return;
      let text;
      try {
        text = await fs.readFile(abs, 'utf8');
      } catch {
        return;
      }
      if (text.includes('\0')) return;
      filesScanned += 1;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (regex.test(lines[i])) {
          matches.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
          if (matches.length >= max) {
            limitReached = true;
            return;
          }
        }
      }
    }

    async function walk(dir, relBase) {
      if (limitReached || fileCapReached) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (limitReached || fileCapReached) return;
        const rel = relBase === '.' ? entry.name : `${relBase}/${entry.name}`;
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          await walk(path.join(dir, entry.name), rel);
        } else if (entry.isFile()) {
          await scanFile(path.join(dir, entry.name), rel);
        }
      }
    }

    if (stat.isDirectory()) await walk(start.abs, start.rel);
    else if (stat.isFile()) await scanFile(start.abs, start.rel);
    else throw new Error(`Unsupported path type: ${start.rel}`);

    let output;
    if (matches.length === 0) {
      output = `No matches for /${pattern}/ in ${start.rel}.`;
    } else {
      output = `# /${pattern}/ in ${start.rel}\n${matches.join('\n')}`;
      if (limitReached) output += `\n… truncated at ${max} matches`;
      else if (fileCapReached) output += '\n… stopped after 4000 files';
    }
    return {
      output,
      note: `${matches.length}${limitReached ? '+' : ''} match${matches.length === 1 && !limitReached ? '' : 'es'} in ${start.rel}`,
      ok: true,
      display: summarizeArgs('search_files', { pattern, path: start.rel }),
    };
  }

  async function runCommand(args = {}) {
    const command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!command) throw new Error('The "command" argument is required.');
    if (command.includes('\0')) throw new Error('The command contains a null byte.');
    const timeoutSeconds = resolveTimeoutSeconds(args, config);
    const options = {
      cwd: rootReal,
      timeout: timeoutSeconds * 1000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      shell: shellForPlatform(),
      env: process.env,
    };
    const format = ({ stdout, stderr, exitCode, note, ok }) => {
      const parts = [];
      if (stdout && stdout.trim()) parts.push(`STDOUT:\n${clip(stdout.trimEnd(), 12000)}`);
      if (stderr && stderr.trim()) parts.push(`STDERR:\n${clip(stderr.trimEnd(), 12000)}`);
      if (!parts.length) parts.push('(no output)');
      if (exitCode !== null && exitCode !== undefined) parts.push(`Exit code: ${exitCode}`);
      if (note) parts.push(note);
      return { output: parts.join('\n'), note: note ? `${exitCode !== null && exitCode !== undefined ? `exit ${exitCode} · ` : ''}${note}` : `exit ${exitCode ?? 0}`, ok, display: summarizeArgs('run_command', { command }) };
    };
    try {
      const { stdout, stderr } = await execAsync(command, options);
      return format({ stdout, stderr, exitCode: 0, note: '', ok: true });
    } catch (error) {
      const stdout = error?.stdout ? String(error.stdout) : '';
      const stderr = error?.stderr ? String(error.stderr) : '';
      const exitCode = typeof error?.code === 'number' ? error.code : null;
      if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return format({ stdout, stderr, exitCode, note: 'Output exceeded 1 MB. Narrow the command output.', ok: false });
      }
      if (error?.killed || error?.signal === 'SIGTERM') {
        return format({ stdout, stderr, exitCode, note: `Stopped after the ${timeoutSeconds}s timeout.`, ok: false });
      }
      if (exitCode !== null) {
        return format({ stdout, stderr, exitCode, note: '', ok: false });
      }
      return {
        output: `Error: ${error?.message || String(error)}${stdout || stderr ? `\n${clip(`${stdout}\n${stderr}`.trim(), 12000)}` : ''}`,
        note: 'Command failed to start',
        ok: false,
        display: summarizeArgs('run_command', { command }),
      };
    }
  }

  return {
    list_files: { ...TOOL_SPECS[0], run: listFiles, preview: (args) => describePreview('list_files', args, config) },
    read_file: { ...TOOL_SPECS[1], run: readFile, preview: (args) => describePreview('read_file', args, config) },
    write_file: { ...TOOL_SPECS[2], run: writeFile, preview: (args) => describePreview('write_file', args, config) },
    replace_in_file: { ...TOOL_SPECS[3], run: replaceInFile, preview: (args) => describePreview('replace_in_file', args, config) },
    search_files: { ...TOOL_SPECS[4], run: searchFiles, preview: (args) => describePreview('search_files', args, config) },
    run_command: { ...TOOL_SPECS[5], run: runCommand, preview: (args) => describePreview('run_command', args, config) },
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Agent } from '../src/agent.js';
import { createTools } from '../src/tools.js';

const PROFILE = { mode: 'offline', profileName: 'local', label: 'Test', baseUrl: 'http://127.0.0.1:1/v1', model: 'mock', apiKey: 'ollama' };

async function setup(t, { replies = [], approve = async () => true, autoApprove = false, maxSteps = 8 } = {}) {
  const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rook-agent-')));
  const tools = createTools({ workspace, config: { shellTimeoutSeconds: 10 } });
  const calls = [];
  const events = [];
  const approvals = [];
  const chat = async (messages, profile) => {
    calls.push({ messages: structuredClone(messages), profile });
    const next = replies.shift();
    if (!next) throw new Error('Mock chat ran out of replies.');
    if (typeof next === 'function') return next(messages);
    if (next instanceof Error) throw next;
    return { content: typeof next === 'string' ? next : JSON.stringify(next) };
  };
  const agent = new Agent({
    profile: PROFILE,
    config: { shellTimeoutSeconds: 10 },
    workspace,
    tools,
    chat,
    approve: async (tool, args, preview) => {
      approvals.push({ tool, args, preview });
      return approve(tool, args, preview);
    },
    autoApprove,
    emit: (event) => events.push(event),
    maxSteps,
  });
  t.after(async () => fs.rm(workspace, { recursive: true, force: true }));
  return { workspace, tools, agent, calls, events, approvals };
}

test('agent runs a tool loop, asks for approval, and returns the final answer', async (t) => {
  const replies = [
    { thinking: 'Look at the workspace.', tool: 'list_files', args: { path: '.' } },
    { thinking: 'Write the file.', tool: 'write_file', args: { path: 'notes.txt', content: 'hello rook\n' } },
    { thinking: 'Check the shell.', tool: 'run_command', args: { command: 'node -e "console.log(21 + 21)"' } },
    { thinking: 'Done.', answer: 'Created notes.txt and ran a check.' },
  ];
  const { workspace, agent, calls, events, approvals } = await setup(t, { replies });

  const result = await agent.run('Make notes.txt');

  assert.equal(result.answer, 'Created notes.txt and ran a check.');
  assert.equal(result.stopped, false);
  assert.equal(await fs.readFile(path.join(workspace, 'notes.txt'), 'utf8'), 'hello rook\n');
  assert.equal(calls.length, 4);
  assert.equal(approvals.length, 2);
  assert.equal(approvals[0].tool, 'write_file');
  assert.match(approvals[0].preview, /Write notes\.txt/);
  assert.equal(approvals[1].tool, 'run_command');
  assert.match(approvals[1].preview, /Run command/);
  assert.equal(agent.messageCount, 8);

  const secondCall = calls[1].messages;
  assert.match(secondCall[0].content, /You are Rook/);
  assert.ok(secondCall.some((m) => m.role === 'user' && m.content.startsWith('TOOL RESULT [list_files]')));
  const types = events.map((event) => event.type);
  assert.ok(types.includes('thinking_start'));
  assert.ok(types.includes('thinking_end'));
  assert.ok(types.includes('tool_start'));
  assert.ok(types.includes('tool_end'));
  assert.equal(events.find((event) => event.type === 'tool_start' && event.tool === 'write_file').summary, 'notes.txt');
});

test('a denied action is not run, and the model is told not to retry it', async (t) => {
  const replies = [
    { thinking: 'Write it.', tool: 'write_file', args: { path: 'blocked.txt', content: 'no' } },
    { thinking: 'Ask the user.', answer: 'I did not write blocked.txt because you denied it.' },
  ];
  const { workspace, agent, calls, events } = await setup(t, { replies, approve: async () => false });

  const result = await agent.run('Write blocked.txt');
  assert.match(result.answer, /denied/);
  await assert.rejects(() => fs.stat(path.join(workspace, 'blocked.txt')), /ENOENT/);
  const secondCall = calls[1].messages;
  assert.ok(secondCall.some((m) => m.role === 'user' && m.content.includes('The user denied this action')));
  assert.ok(events.some((event) => event.type === 'tool_denied'));
});

test('--yes style auto approval skips the approval callback', async (t) => {
  const replies = [
    { tool: 'write_file', args: { path: 'auto.txt', content: 'ok' } },
    { answer: 'Wrote auto.txt.' },
  ];
  const { workspace, agent, approvals } = await setup(t, { replies, autoApprove: true });
  const result = await agent.run('Write auto.txt');
  assert.equal(result.answer, 'Wrote auto.txt.');
  assert.equal(approvals.length, 0);
  assert.equal(await fs.readFile(path.join(workspace, 'auto.txt'), 'utf8'), 'ok');
});

test('tool errors and blocked paths go back to the model as tool results', async (t) => {
  const replies = [
    { tool: 'read_file', args: { path: '../outside.txt' } },
    { tool: 'no_such_tool', args: {} },
    { answer: 'I could not read outside the workspace.' },
  ];
  const { agent, calls, events } = await setup(t, { replies });
  const result = await agent.run('Read outside.txt');
  assert.match(result.answer, /could not read/);
  const secondCall = calls[1].messages;
  assert.ok(secondCall.some((m) => m.role === 'user' && m.content.includes('outside the workspace')));
  const thirdCall = calls[2].messages;
  assert.ok(thirdCall.some((m) => m.role === 'user' && m.content.includes('Unknown tool')));
  assert.ok(events.some((event) => event.type === 'tool_end' && event.ok === false));
});

test('malformed model output gets a format retry, then succeeds', async (t) => {
  const replies = [
    '{"tool":"list_files","args":',
    { answer: 'Recovered after the format nudge.' },
  ];
  const { agent, calls } = await setup(t, { replies });
  const result = await agent.run('List files');
  assert.equal(result.answer, 'Recovered after the format nudge.');
  assert.equal(calls.length, 2);
  assert.ok(calls[1].messages.some((m) => m.role === 'user' && m.content.startsWith('FORMAT ERROR:')));
});

test('repeated malformed output stops with a clear answer', async (t) => {
  const { agent, calls } = await setup(t, { replies: ['{bad', '{bad again', '{still bad', { answer: 'should not be reached' }] });
  const result = await agent.run('Do the thing');
  assert.equal(result.stopped, true);
  assert.match(result.answer, /could not get a valid JSON action/);
  assert.equal(calls.length, 3);
});

test('provider failures roll back the failed user turn', async (t) => {
  const { agent } = await setup(t, { replies: [new Error('server down')] });
  await assert.rejects(() => agent.run('Will fail'), /server down/);
  assert.equal(agent.messageCount, 0);
});

test('the step limit still produces a final answer from the model', async (t) => {
  const replies = [
    { tool: 'list_files', args: { path: '.' } },
    { tool: 'list_files', args: { path: '.' } },
    { answer: 'Stopped at the limit and summarized.' },
  ];
  const { agent, calls } = await setup(t, { replies, maxSteps: 2 });
  const result = await agent.run('Keep looking forever');
  assert.equal(result.stopped, true);
  assert.equal(result.answer, 'Stopped at the limit and summarized.');
  assert.equal(calls.length, 3);
  assert.match(calls[2].messages.at(-1).content, /step limit/);
});

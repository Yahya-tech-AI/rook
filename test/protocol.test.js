import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelReply } from '../src/protocol.js';

test('parses a plain tool action object', () => {
  const parsed = parseModelReply('{"thinking":"List the project.","tool":"list_files","args":{"path":".","depth":2}}');
  assert.deepEqual(parsed, {
    type: 'tool',
    tool: 'list_files',
    args: { path: '.', depth: 2 },
    thinking: 'List the project.',
  });
});

test('parses a tool action inside prose and markdown fences', () => {
  const reply = 'I will check the file first.\n```json\n{"tool":"read_file","args":{"path":"src/app.js"}}\n```';
  const parsed = parseModelReply(reply);
  assert.equal(parsed.type, 'tool');
  assert.equal(parsed.tool, 'read_file');
  assert.deepEqual(parsed.args, { path: 'src/app.js' });
});

test('parses a final answer and accepts "thought" as an alias', () => {
  const parsed = parseModelReply('{"thought":"Done.","answer":"Updated two files.","extra":"ignored"}');
  assert.deepEqual(parsed, { type: 'final', answer: 'Updated two files.', thinking: 'Done.' });
});

test('repairs raw newlines in strings and trailing commas', () => {
  const reply = '{"thinking":"Write it.","tool":"write_file","args":{"path":"a.txt","content":"line one\nline two",}}';
  const parsed = parseModelReply(reply);
  assert.equal(parsed.type, 'tool');
  assert.equal(parsed.args.content, 'line one\nline two');
});

test('parses args given as a JSON string', () => {
  const parsed = parseModelReply('{"tool":"read_file","args":"{\\"path\\":\\"README.md\\"}"}');
  assert.equal(parsed.type, 'tool');
  assert.deepEqual(parsed.args, { path: 'README.md' });
});

test('treats plain prose as a final answer', () => {
  const parsed = parseModelReply('Here is a simple answer without any JSON.');
  assert.equal(parsed.type, 'final');
  assert.equal(parsed.answer, 'Here is a simple answer without any JSON.');
});

test('rejects a malformed action object instead of guessing', () => {
  const parsed = parseModelReply('{"tool":"read_file","args":');
  assert.equal(parsed.type, 'invalid');
  assert.match(parsed.error, /valid JSON object/);
});

test('rejects an empty answer field', () => {
  const parsed = parseModelReply('{"thinking":"Done.","answer":"   "}');
  assert.equal(parsed.type, 'invalid');
});

test('rejects non-object args', () => {
  const parsed = parseModelReply('{"tool":"read_file","args":["README.md"]}');
  assert.equal(parsed.type, 'invalid');
  assert.match(parsed.error, /args/);
});

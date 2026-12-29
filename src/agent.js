import { parseModelReply } from './protocol.js';
import { buildSystemPrompt } from './prompt.js';
import { summarizeToolCall } from './tools.js';

const MAX_FORMAT_RETRIES = 2;

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * One agent session. History is kept between run() calls.
 * Events are sent to onEvent for terminal rendering:
 *   thinking_start, thinking_end, thought, tool_start, tool_end, tool_denied
 */
export class Agent {
  constructor({
    profile,
    config,
    workspace,
    tools,
    chat,
    approve = async () => false,
    autoApprove = false,
    emit = () => {},
    maxSteps = 16,
  }) {
    this.profile = profile;
    this.config = config;
    this.workspace = workspace;
    this.tools = tools;
    this.chat = chat;
    this.approve = approve;
    this.autoApprove = autoApprove;
    this.emit = emit;
    this.maxSteps = Number.isInteger(maxSteps) && maxSteps > 0 ? maxSteps : 16;
    this.history = [];
    this.systemPrompt = buildSystemPrompt({ workspace, maxSteps: this.maxSteps });
  }

  setProfile(profile) {
    this.profile = profile;
  }

  clear() {
    this.history = [];
  }

  get messageCount() {
    return this.history.length;
  }

  messages(extra = []) {
    return [{ role: 'system', content: this.systemPrompt }, ...this.history, ...extra];
  }

  async run(userText) {
    const startLength = this.history.length;
    this.history.push({ role: 'user', content: userText });
    try {
      return await this.#runLoop();
    } catch (error) {
      // Provider failure: roll back this turn so the user can retry cleanly.
      this.history.length = startLength;
      throw error;
    }
  }

  async #runLoop() {
    let steps = 0;
    let formatRetries = 0;

    while (steps < this.maxSteps) {
      steps += 1;
      let reply;
      this.emit({ type: 'thinking_start', step: steps });
      try {
        reply = await this.chat(this.messages(), this.profile);
      } catch (error) {
        this.emit({ type: 'thinking_end' });
        throw error;
      }
      this.emit({ type: 'thinking_end' });

      const parsed = parseModelReply(reply?.content);

      if (parsed.type === 'invalid') {
        formatRetries += 1;
        this.history.push({ role: 'assistant', content: String(reply?.content ?? '') });
        if (formatRetries > MAX_FORMAT_RETRIES) {
          const answer = 'I could not get a valid JSON action from the model. Try again, or switch to a model that follows JSON instructions.';
          this.history.push({ role: 'assistant', content: answer });
          return { answer, steps, stopped: true };
        }
        this.history.push({
          role: 'user',
          content: `FORMAT ERROR: ${parsed.error} Reply with one JSON object only. No markdown fences.`,
        });
        continue;
      }
      formatRetries = 0;

      if (parsed.thinking) this.emit({ type: 'thought', text: oneLine(parsed.thinking).slice(0, 240) });

      if (parsed.type === 'final') {
        const answer = parsed.answer.trim();
        this.history.push({ role: 'assistant', content: answer });
        return { answer, steps, stopped: false };
      }

      // Tool call.
      const toolName = parsed.tool;
      const args = parsed.args || {};
      const summary = summarizeToolCall(toolName, args);
      this.emit({ type: 'tool_start', tool: toolName, summary });

      const tool = this.tools[toolName];
      if (!tool) {
        const available = Object.keys(this.tools).join(', ');
        this.#pushToolResult(reply.content, toolName, `Error: Unknown tool "${toolName}". Available tools: ${available}.`);
        this.emit({ type: 'tool_end', tool: toolName, ok: false, note: `Unknown tool "${toolName}"` });
        continue;
      }

      if (tool.mutating && !this.autoApprove) {
        let preview = summary;
        try {
          preview = tool.preview ? tool.preview(args, this.config) : summary;
        } catch {
          preview = summary;
        }
        let approved = false;
        try {
          approved = Boolean(await this.approve(toolName, args, preview));
        } catch {
          approved = false;
        }
        if (!approved) {
          this.emit({ type: 'tool_denied', tool: toolName, summary });
          this.#pushToolResult(
            reply.content,
            toolName,
            'The user denied this action. Do not retry it. Ask the user how to continue or choose another approach.',
          );
          continue;
        }
      }

      let result;
      try {
        const raw = await tool.run(args, { config: this.config });
        result = typeof raw === 'string' ? { output: raw, note: 'Done', ok: true } : raw;
      } catch (error) {
        result = { output: `Error: ${error?.message || String(error)}`, note: error?.message || 'Tool failed', ok: false };
      }

      const ok = result.ok !== false;
      const note = oneLine(result.note || (ok ? 'Done' : 'Failed')).slice(0, 200);
      this.emit({ type: 'tool_end', tool: toolName, ok, note });
      const output = String(result.output ?? result.note ?? '');
      this.#pushToolResult(reply.content, toolName, output);
    }

    // Step limit reached: one last call without tools, asking for a plain answer.
    const nudge = 'You have reached the step limit. Reply now with one JSON object: {"answer":"..."} and no tool call.';
    this.emit({ type: 'thinking_start', step: steps });
    try {
      const reply = await this.chat(this.messages([{ role: 'user', content: nudge }]), this.profile);
      this.emit({ type: 'thinking_end' });
      const parsed = parseModelReply(reply?.content);
      if (parsed.type === 'final' && parsed.answer.trim()) {
        this.history.push({ role: 'assistant', content: parsed.answer.trim() });
        return { answer: parsed.answer.trim(), steps, stopped: true };
      }
    } catch {
      this.emit({ type: 'thinking_end' });
    }
    const answer = `I stopped after ${this.maxSteps} steps before I finished. Tell me how to continue, or raise --max-steps.`;
    this.history.push({ role: 'assistant', content: answer });
    return { answer, steps, stopped: true };
  }

  #pushToolResult(rawAssistantContent, toolName, output) {
    this.history.push({ role: 'assistant', content: String(rawAssistantContent ?? '') });
    this.history.push({ role: 'user', content: `TOOL RESULT [${toolName}]\n${output}` });
  }
}

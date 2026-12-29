/**
 * Rook uses a small JSON protocol so it works with almost every local or online
 * chat model, even models that do not support native tool calling.
 */

function escapeControlCharsInStrings(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else {
      out += ch;
    }
  }
  return out;
}

function stripTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function repairJson(text) {
  return stripTrailingCommas(escapeControlCharsInStrings(text));
}

/** Find candidate top-level JSON objects in free-form model output. */
function findJsonObjects(raw) {
  const objects = [];
  for (let start = 0; start < raw.length; start += 1) {
    if (raw[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < raw.length; i += 1) {
      const ch = raw[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          objects.push(raw.slice(start, i + 1));
          break;
        }
      }
    }
  }
  return objects;
}

function normalizeParsed(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const thinking = typeof value.thinking === 'string'
    ? value.thinking
    : typeof value.thought === 'string'
      ? value.thought
      : '';
  const tool = typeof value.tool === 'string' ? value.tool.trim() : '';
  const finalAliases = ['final', 'answer', 'none', 'done'];
  if ((!tool || finalAliases.includes(tool.toLowerCase())) && typeof value.answer === 'string') {
    const answer = value.answer.trim();
    if (!answer) return { type: 'invalid', error: 'The "answer" field was empty.' };
    return { type: 'final', answer, thinking };
  }
  if (tool) {
    let args = value.args ?? value.arguments ?? value.parameters ?? {};
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        return { type: 'invalid', error: 'The "args" field is a string but not valid JSON.' };
      }
    }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      return { type: 'invalid', error: 'The "args" field must be a JSON object.' };
    }
    return { type: 'tool', tool, args, thinking };
  }
  return null;
}

/**
 * Parse one model reply.
 * Returns { type: 'tool', tool, args, thinking } | { type: 'final', answer, thinking } | { type: 'invalid', error }.
 */
export function parseModelReply(content) {
  const raw = String(content ?? '').trim();
  if (!raw) return { type: 'invalid', error: 'The reply was empty.' };

  const candidates = findJsonObjects(raw);
  let sawActionShape = false;
  for (const candidate of candidates) {
    for (const text of [candidate, repairJson(candidate)]) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue;
      }
      const normalized = normalizeParsed(parsed);
      if (normalized) return normalized;
      if (parsed && typeof parsed === 'object' && ('tool' in parsed || 'answer' in parsed)) {
        sawActionShape = true;
      }
    }
  }

  if (sawActionShape || raw.startsWith('{') || /^```(?:json)?\s*\{\s*"/i.test(raw)) {
    return {
      type: 'invalid',
      error: 'Expected one valid JSON object: {"thinking":"...","tool":"...","args":{...}} or {"thinking":"...","answer":"..."}.',
    };
  }

  // A plain prose reply is still useful to the user. Treat it as the final answer.
  return { type: 'final', answer: raw, thinking: '' };
}

export class ProviderError extends Error {
  constructor(message, { hint = '', status = null, cause = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ProviderError';
    this.hint = hint;
    this.status = status;
  }
}

function authHeaders(profile) {
  const headers = { 'content-type': 'application/json' };
  if (profile.apiKey) headers.authorization = `Bearer ${profile.apiKey}`;
  return headers;
}

function endpointUrl(profile) {
  return `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

function extractContent(data) {
  const choice = data?.choices?.[0];
  let content = choice?.message?.content ?? choice?.text ?? '';
  if (Array.isArray(content)) {
    content = content
      .map((part) => (typeof part === 'string' ? part : part?.text || part?.content || ''))
      .join('');
  }
  return typeof content === 'string' ? content : String(content ?? '');
}

function apiErrorMessage(data, fallbackText, status) {
  const fromBody = data?.error?.message || data?.message || data?.error?.code;
  const text = String(fromBody || fallbackText || '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 500) : `HTTP ${status}`;
}

function connectionError(profile, url, error, timeoutMs) {
  const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
  if (isTimeout) {
    return new ProviderError(`The model did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, {
      hint: 'Try a smaller task, a smaller model, or check that the local server is responsive.',
    });
  }
  const reason = error?.cause?.code || error?.code || error?.message || 'connection failed';
  if (profile.mode === 'offline') {
    return new ProviderError(`Cannot reach the local model at ${url}.`, {
      hint: `Start Ollama, then pull the model: \`ollama pull ${profile.model}\`. Or set another local base URL in ~/.rook/config.json. (${reason})`,
    });
  }
  return new ProviderError(`Cannot reach the online model at ${url}.`, {
    hint: `Check your internet connection and the base URL. (${reason})`,
  });
}

function httpError(profile, status, message) {
  let hint = '';
  if (status === 401 || status === 403) {
    hint = profile.apiKeyEnv
      ? `Check the API key in ${profile.apiKeyEnv} (or ROOK_API_KEY). Run \`rook doctor\` to test it.`
      : 'Check the API key for this profile (ROOK_API_KEY). Run `rook doctor` to test it.';
  } else if (status === 404) {
    hint = profile.mode === 'offline'
      ? `The local server answered, but not this route. Check baseUrl and confirm the model is pulled: \`ollama pull ${profile.model}\`.`
      : 'Check the model ID and base URL. For BytePlus, confirm the model is enabled in ModelArk.';
  } else if (status === 429) {
    hint = 'The provider is rate-limiting or out of quota. Wait a moment, or switch models with --model.';
  } else if (status >= 500) {
    hint = 'The provider had a server error. Try again in a moment.';
  }
  return new ProviderError(`Model request failed (HTTP ${status}): ${message}`, { status, hint });
}

/** Call an OpenAI-compatible /chat/completions endpoint. */
export async function chatCompletion(profile, messages, { fetchImpl = globalThis.fetch, timeoutMs = 180000 } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new ProviderError('This Node.js version has no fetch. Use Node.js 20 or newer.');
  }
  const url = endpointUrl(profile);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: authHeaders(profile),
      body: JSON.stringify({
        model: profile.model,
        messages,
        temperature: 0.2,
        stream: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw connectionError(profile, url, error, timeoutMs);
  }

  let text = '';
  try {
    text = await response.text();
  } catch (error) {
    throw new ProviderError(`Could not read the model response: ${error.message}`);
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw httpError(profile, response.status, apiErrorMessage(data, text, response.status));
  }
  if (!data) {
    throw new ProviderError('The model endpoint returned a response that was not JSON.', { status: response.status });
  }
  const content = extractContent(data);
  if (!content.trim()) {
    const finish = data?.choices?.[0]?.finish_reason;
    const detail = finish ? ` (finish reason: ${finish})` : '';
    throw new ProviderError(`The model returned an empty reply${detail}.`, {
      hint: 'Try again. If this keeps happening, use a model that supports chat completions and JSON replies.',
    });
  }
  return { content, usage: data.usage || null, model: data.model || profile.model };
}

/** List models from an OpenAI-compatible /models endpoint. */
export async function listModels(profile, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const url = `${profile.baseUrl.replace(/\/+$/, '')}/models`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: authHeaders(profile),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw connectionError(profile, url, error, timeoutMs);
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    return { ok: false, status: response.status, error: apiErrorMessage(data, text, response.status), models: [] };
  }
  const items = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  const models = items
    .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || item?.model))
    .filter((item) => typeof item === 'string' && item);
  return { ok: true, status: response.status, models, error: '' };
}

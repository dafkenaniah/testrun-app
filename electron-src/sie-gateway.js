'use strict';

const crypto = require('node:crypto');

const GATEWAY_ROOT = 'https://ai-gateway.dspprod.bis.sie.sony.com';
const DEFAULT_MODEL = 'claude-sonnet-5';
const SERVICE_KEY_ENDPOINT = 'https://gateway.ai.studios.playstation.com/anthropic/v1/messages';
const DESKTOP_RELAY_ORIGIN = 'https://d2g6ecyqtt65xu.cloudfront.net';
const DESKTOP_RELAY_APP_IDS = new Set(['testrun-app', 'report-app']);
const DESKTOP_RELAY_MAX_BYTES = 8 * 1024 * 1024;
const GATEWAY_HOSTS = new Set(['gateway.ai.studios.playstation.com', 'ai-gateway.dspprod.bis.sie.sony.com']);

function resolveGatewayModel(value) {
  const model = String(value || '').trim();
  return !model || ['claude-sonnet-4-5-20250929', 'claude-sonnet-4-5'].includes(model) ? DEFAULT_MODEL : model;
}

function modelProtocol(model) {
  if (/gemini/i.test(model)) return 'gemini';
  if (/^(?:gpt-|chatgpt-|o\d(?:-|$))/i.test(model)) return 'responses';
  return 'anthropic';
}

function gatewayTarget(endpoint, model) {
  const url = new URL(String(endpoint || GATEWAY_ROOT).trim());
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('The AI endpoint must use HTTP or HTTPS.');
  let protocol = modelProtocol(model);
  if (GATEWAY_HOSTS.has(url.hostname)) {
    if (protocol === 'responses') return { endpoint: `${GATEWAY_ROOT}/sbg/openai/v1/responses`, protocol };
    if (protocol === 'gemini') {
      const project = url.pathname.match(/\/projects\/([^/]+)\//)?.[1] || 'sie-gcp-pss-ai-prod';
      return { endpoint: `${GATEWAY_ROOT}/sbg/gemini/v1/projects/${project}/locations/global/publishers/google/models/${encodeURIComponent(model)}:generateContent`, protocol };
    }
    return { endpoint: `${GATEWAY_ROOT}/sbg/anthropic/v1/messages`, protocol };
  }
  if (/\/chat\/completions\/?$/i.test(url.pathname)) protocol = 'chat';
  else if (/\/responses\/?$/i.test(url.pathname)) protocol = 'responses';
  else if (/:generateContent$/i.test(url.pathname)) protocol = 'gemini';
  else if (/\/messages\/?$/i.test(url.pathname)) protocol = 'anthropic';
  return { endpoint: url.toString(), protocol };
}

function normalizeGatewayUrl(endpoint, model) {
  return gatewayTarget(endpoint, resolveGatewayModel(model)).endpoint;
}

function buildGatewayRequest({ endpoint, model, token, prompt, instructions = '', maxOutputTokens = 700, temperature = 0.2 }) {
  model = resolveGatewayModel(model);
  const target = gatewayTarget(endpoint, model);
  token = String(token || '').trim().replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('Sign in to PlayStation AI with Okta before using AI.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  let body;
  if (target.protocol === 'responses') {
    body = { model, input: prompt, max_output_tokens: maxOutputTokens, ...(instructions ? { instructions } : {}) };
  } else if (target.protocol === 'gemini') {
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens, temperature }, ...(instructions ? { systemInstruction: { parts: [{ text: instructions }] } } : {}) };
  } else if (target.protocol === 'chat') {
    body = { model, messages: [...(instructions ? [{ role: 'system', content: instructions }] : []), { role: 'user', content: prompt }], max_tokens: maxOutputTokens, temperature };
  } else {
    headers['anthropic-version'] = '2023-06-01';
    body = { model, messages: [{ role: 'user', content: prompt }], max_tokens: maxOutputTokens, ...(!/^claude-sonnet-5(?:-|$)/i.test(model) ? { temperature } : {}), ...(instructions ? { system: instructions } : {}) };
  }
  return { ...target, model, headers, body };
}

function extractGatewayText(data) {
  if (data.error || ['failed', 'cancelled'].includes(data.status)) throw new Error('The AI gateway returned an unsuccessful response.');
  const text = [];
  for (const row of data.output || []) {
    if (row?.type !== 'message') continue;
    for (const part of row.content || []) if (['output_text', 'text'].includes(part?.type) && typeof part.text === 'string') text.push(part.text);
  }
  for (const part of Array.isArray(data.content) ? data.content : []) if ((!part.type || part.type === 'text') && typeof part.text === 'string') text.push(part.text);
  for (const candidate of data.candidates || []) for (const part of candidate.content?.parts || []) if (!part.thought && typeof part.text === 'string') text.push(part.text);
  if (!text.length && typeof data.output_text === 'string') text.push(data.output_text);
  if (!text.length && typeof data.choices?.[0]?.message?.content === 'string') text.push(data.choices[0].message.content);
  if (!text.length && typeof data.choices?.[0]?.text === 'string') text.push(data.choices[0].text);
  const answer = text.map(part => part.trim()).filter(Boolean).join('\n').trim();
  if (!answer) throw new Error('The AI gateway returned no text.');
  return answer;
}

function gatewayUsage(data) {
  return data.usage || data.usageMetadata || {};
}

function gatewayError(data, status) {
  if ([401, 403].includes(status)) return `PlayStation AI sign-in was rejected (HTTP ${status}). Sign in again with Okta.`;
  if (status === 404) return 'The AI model or endpoint was not found. Check the SIE model catalog.';
  if (status === 429) return 'The AI gateway rate limit was reached. Try again shortly.';
  return `The AI gateway request failed (HTTP ${status}).`;
}

function resolveGatewayServiceKey(env = process.env) {
  const preferred = String(env.AI_API_KEY_ENV_VAR || '').trim();
  const tokenOnly = new Set(['SBG_TOKEN', 'SIE_GATEWAY_TOKEN']);
  const userTokens = new Set([env.SBG_TOKEN, env.SIE_GATEWAY_TOKEN].map(value => String(value || '').trim()).filter(Boolean));
  for (const name of ['SIE_GATEWAY_SERVICE_KEY', preferred, 'AI_GATEWAY_API_KEY', 'PSSAI_API_KEY', 'AI_API_KEY']) {
    if (tokenOnly.has(name.toUpperCase())) continue;
    const key = String((name && env[name]) || '').trim();
    if (key && !userTokens.has(key)) return key;
  }
  return '';
}

function serviceKeyBody({ prompt, instructions = '', maxOutputTokens = 700 }) {
  return {
    model: DEFAULT_MODEL, messages: [{ role: 'user', content: prompt }], max_tokens: maxOutputTokens,
    ...(instructions ? { system: instructions } : {})
  };
}

function buildServiceKeyRequest({ apiKey, serviceKey, ...options }) {
  const key = String(apiKey || serviceKey || '').trim();
  if (!key) throw new Error('The PlayStation AI application key is not configured.');
  return {
    endpoint: SERVICE_KEY_ENDPOINT,
    protocol: 'anthropic',
    model: DEFAULT_MODEL,
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: serviceKeyBody(options)
  };
}

function gatewayResult(data, model) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The AI gateway returned an invalid response.');
  return { text: extractGatewayText(data), usage: gatewayUsage(data), model, data };
}

function createDesktopRelayAdapter({ apiKey, appId, fetchImpl = globalThis.fetch, timeoutMs = 240000,
  pollIntervalMs = 1500, maxPolls = 160, now = Date.now,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)) }) {
  const key = String(apiKey || '').trim();
  if (!key || !DESKTOP_RELAY_APP_IDS.has(appId)) throw new Error('The PlayStation AI fallback connection is not configured.');
  // Bind the derived credential to the one approved broker and app identity.
  // The raw application key is used only locally and is never sent to the broker.
  const bearer = crypto.createHmac('sha256', key)
    .update(`sie-desktop-ai-relay:v1\n${DESKTOP_RELAY_ORIGIN}\n${appId}`).digest('hex');
  const headers = { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' };
  return async ({ body }) => {
    const deadline = now() + Math.min(Math.max(Number(timeoutMs) || 240000, 1000), 300000);
    async function call(route, method, payload) {
      const remaining = deadline - now();
      if (remaining <= 0) throw new Error('The PlayStation AI fallback request timed out.');
      const serialized = payload ? JSON.stringify(payload) : null;
      if (serialized && Buffer.byteLength(serialized, 'utf8') > DESKTOP_RELAY_MAX_BYTES) throw new Error('The PlayStation AI fallback request is too large.');
      const response = await fetchImpl(`${DESKTOP_RELAY_ORIGIN}${route}`, {
        method, headers, ...(serialized ? { body: serialized } : {}),
        signal: AbortSignal.timeout(Math.max(1, Math.floor(Math.min(15000, remaining)))), redirect: 'error'
      });
      if (!response.ok || Number(response.headers?.get('content-length')) > DESKTOP_RELAY_MAX_BYTES) {
        if (response.body) await response.body.cancel().catch(() => {});
        throw new Error(response.ok ? 'The PlayStation AI fallback response is too large.' : 'The PlayStation AI fallback connection rejected the request.');
      }
      if (!response.body?.getReader) throw new Error('The PlayStation AI fallback returned an invalid response.');
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > DESKTOP_RELAY_MAX_BYTES || now() > deadline) {
            await reader.cancel().catch(() => {});
            throw new Error('The PlayStation AI fallback response exceeded its limit.');
          }
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
      return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
    }
    const submitted = await call('/api/desktop-ai/submit', 'POST', { requestId: crypto.randomUUID(), body });
    if (submitted?.status === 'completed' && submitted.response && typeof submitted.response === 'object' && !Array.isArray(submitted.response)) return submitted.response;
    if (!['queued', 'running'].includes(submitted?.status)) throw new Error('The PlayStation AI fallback could not accept the request.');
    const jobId = submitted?.jobId;
    if (typeof jobId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) throw new Error('The PlayStation AI fallback returned an invalid job.');
    for (let poll = 0; poll < Math.min(Math.max(Number(maxPolls) || 160, 1), 200); poll += 1) {
      const status = await call(`/api/desktop-ai/status?jobId=${encodeURIComponent(jobId)}`, 'GET');
      if (status?.status === 'completed') {
        if (!status.response || typeof status.response !== 'object' || Array.isArray(status.response)) throw new Error('The PlayStation AI fallback returned an invalid response.');
        return status.response;
      }
      if (!['queued', 'running', 'processing'].includes(status?.status)) throw new Error('The PlayStation AI fallback could not complete the request.');
      const remaining = deadline - now();
      if (remaining <= 0) break;
      await sleep(Math.min(Math.max(Number(pollIntervalMs) || 0, 0), 5000, remaining));
    }
    throw new Error('The PlayStation AI fallback request timed out.');
  };
}

async function requestRelay(relayAdapter, options) {
  // The broker owns its authentication. Never pass an upstream key, SSO token,
  // arbitrary endpoint, or provider authorization headers to the adapter.
  let data;
  try {
    data = await relayAdapter({ body: serviceKeyBody(options), model: DEFAULT_MODEL, protocol: 'anthropic' });
  } catch {
    throw new Error('The PlayStation AI fallback connection failed. Check that the connector is available.');
  }
  return gatewayResult(data, DEFAULT_MODEL);
}

async function requestGateway({ auth, apiKey = '', serviceKey = '', appId, relayAdapter, fetchImpl = globalThis.fetch, ...options }) {
  const key = String(apiKey || serviceKey || '').trim();
  if (!relayAdapter && key && appId) relayAdapter = createDesktopRelayAdapter({ apiKey: key, appId, fetchImpl });
  if (key) {
    const request = buildServiceKeyRequest({ ...options, apiKey: key });
    let response;
    try {
      response = await fetchImpl(request.endpoint, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal: AbortSignal.timeout(65000), redirect: 'error' });
    } catch {
      if (typeof relayAdapter === 'function') return requestRelay(relayAdapter, options);
      throw new Error('The PlayStation AI gateway could not be reached. Check your network connection and try again.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if ([401, 403, 404, 408, 410, 429].includes(response.status) || response.status >= 500) {
        if (typeof relayAdapter === 'function') return requestRelay(relayAdapter, options);
      }
      if ([401, 403].includes(response.status)) throw new Error('The PlayStation AI application key was rejected and no fallback connector is configured.');
      throw new Error(gatewayError(data, response.status));
    }
    return gatewayResult(data, request.model);
  }
  if (typeof relayAdapter === 'function') return requestRelay(relayAdapter, options);
  if (!auth || typeof auth.getToken !== 'function') throw new Error('The configured AI application key is missing and the shared connector connection is unavailable. Check the team AI settings and retry.');
  const target = new URL(gatewayTarget(options.endpoint, resolveGatewayModel(options.model)).endpoint);
  if (target.protocol !== 'https:' || target.hostname !== 'ai-gateway.dspprod.bis.sie.sony.com' || target.port) throw new Error('PlayStation AI Okta sign-in can only be used with the approved SIE gateway endpoint.');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await auth.getToken({ interactive: true, forceRefresh: attempt > 0 });
    const request = buildGatewayRequest({ ...options, token });
    const response = await fetchImpl(request.endpoint, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal: AbortSignal.timeout(65000), redirect: 'error' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && attempt === 0) { auth.invalidate(); continue; }
    if (!response.ok) throw new Error(gatewayError(data, response.status));
    return gatewayResult(data, request.model);
  }
  throw new Error('Sign in to PlayStation AI again with Okta.');
}

module.exports = { GATEWAY_ROOT, DEFAULT_MODEL, SERVICE_KEY_ENDPOINT, DESKTOP_RELAY_ORIGIN, DESKTOP_RELAY_MAX_BYTES, resolveGatewayModel, normalizeGatewayUrl, buildGatewayRequest, buildServiceKeyRequest, createDesktopRelayAdapter, resolveGatewayServiceKey, extractGatewayText, gatewayUsage, gatewayError, requestGateway };

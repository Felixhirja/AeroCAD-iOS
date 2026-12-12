import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { normalizeEditPlan, validateEditRequest } from './validation.mjs';

const MAX_BODY_BYTES = 10_000_000;
const REQUEST_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 10;

const editPlanSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['transform', 'material'] },
          target: { type: 'string' },
          changes: {
            type: 'object',
            properties: {
              position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
              rotationDegrees: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
              scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
              color: { type: 'string' },
              roughness: { type: 'number' },
              metalness: { type: 'number' },
            },
            additionalProperties: false,
          },
        },
        required: ['type', 'target', 'changes'],
        additionalProperties: false,
      },
    },
  },
  required: ['summary', 'operations'],
  additionalProperties: false,
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function equalSecret(actual, expected) {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length &&
    timingSafeEqual(actualBytes, expectedBytes);
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request exceeds the 10 MB limit.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

function createRateLimiter() {
  const windows = new Map();
  return (key) => {
    const now = Date.now();
    const current = windows.get(key);
    if (!current || now - current.startedAt >= REQUEST_WINDOW_MS) {
      windows.set(key, { startedAt: now, count: 1 });
      return true;
    }
    current.count++;
    return current.count <= MAX_REQUESTS_PER_WINDOW;
  };
}

async function requestGeminiEditPlan({ request, apiKey, model, fetchImpl }) {
  const sceneContext = JSON.stringify({
    modelSummary: request.modelSummary,
    nodes: request.nodes,
    materials: request.materials,
  });
  const instructions = [
    'You are an assistant that proposes safe edits to a loaded Three.js/glTF scene.',
    'Return only changes to existing named scene nodes or listed materials. Never return code.',
    'Use exact node paths and material IDs from the supplied context.',
    'Do not transform nodes marked animationProtected; they are animated or rig anchors.',
    'Transform values are absolute local position, Euler rotation in degrees, and scale.',
    'Only include transform fields that need to change; preserve all unspecified fields.',
    'For materials, only change color (#RRGGBB), roughness, or metalness.',
    'Do not claim to reshape mesh topology; this editor cannot change vertex geometry.',
    'Limit the plan to 15 operations. If the requested edit cannot be represented safely, return an empty operations array and explain why in the summary.',
    `View order and camera directions (Three.js axes, +Y up): ${JSON.stringify(request.views.map(({ name, cameraDirection }) => ({ name, cameraDirection })))}`,
    `User request:\n${request.prompt}`,
    `Model context JSON:\n${sceneContext}`,
  ].join('\n\n');
  const input = [
    { type: 'text', text: instructions },
    ...request.views.map((view) => ({
      type: 'image',
      data: view.data,
      mime_type: view.mimeType,
    })),
  ];

  const response = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'Api-Revision': '2026-05-20',
    },
    body: JSON.stringify({
      model,
      input,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: editPlanSchema,
      },
    }),
    signal: AbortSignal.timeout(90_000),
  });

  if (!response.ok) {
    throw new HttpError(502, `Gemini request failed with status ${response.status}.`);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new HttpError(502, 'Gemini returned an invalid response.');
  }
  if (typeof result.output_text !== 'string') {
    throw new HttpError(502, 'Gemini did not return a structured edit plan.');
  }
  try {
    return JSON.parse(result.output_text);
  } catch {
    throw new HttpError(502, 'Gemini returned an invalid edit plan.');
  }
}

export function createGeminiEditServer({
  env = process.env,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  const apiKey = env.GEMINI_API_KEY;
  const accessToken = env.AERO_CAD_ACCESS_TOKEN;
  const model = env.GEMINI_MODEL || 'gemini-3.8-flash';
  const allowedOrigins = new Set((env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean));
  if (!apiKey) throw new Error('GEMINI_API_KEY is required.');
  if (!accessToken || accessToken.length < 32) {
    throw new Error('AERO_CAD_ACCESS_TOKEN must be configured with at least 32 characters.');
  }
  if (allowedOrigins.size === 0) throw new Error('ALLOWED_ORIGINS must contain at least one origin.');
  for (const origin of allowedOrigins) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error('ALLOWED_ORIGINS must contain valid exact origins.');
    }
    if (parsedOrigin.origin !== origin ||
        (parsedOrigin.protocol !== 'https:' && parsedOrigin.hostname !== 'localhost')) {
      throw new Error('ALLOWED_ORIGINS must contain exact HTTPS origins (localhost is allowed for development).');
    }
  }

  const allowRequest = createRateLimiter();
  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.has(origin)) {
      sendJson(response, 403, { error: 'Origin is not allowed.' });
      return;
    }
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method === 'GET' && request.url === '/health') {
      sendJson(response, 200, { ok: true });
      return;
    }
    if (request.method !== 'POST' || request.url !== '/api/edit') {
      sendJson(response, 404, { error: 'Not found.' });
      return;
    }

    const authorization = request.headers.authorization || '';
    const suppliedToken = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    if (!equalSecret(suppliedToken, accessToken)) {
      sendJson(response, 401, { error: 'A valid access token is required.' });
      return;
    }
    const clientIp = (request.headers['x-forwarded-for'] || request.socket.remoteAddress || 'unknown')
      .toString().split(',')[0].trim();
    if (!allowRequest(clientIp)) {
      sendJson(response, 429, { error: 'Too many edit requests. Try again in a minute.' });
      return;
    }

    try {
      let editRequest;
      try {
        editRequest = validateEditRequest(await readJson(request));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, error.message);
      }
      const untrustedContext = {
        nodes: editRequest.nodes,
        materials: editRequest.materials,
      };
      let proposedPlan;
      try {
        proposedPlan = await requestGeminiEditPlan({
          request: editRequest,
          apiKey,
          model,
          fetchImpl,
        });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(502, 'Gemini service is unavailable.');
      }
      let plan;
      try {
        plan = normalizeEditPlan(proposedPlan, untrustedContext);
      } catch {
        throw new HttpError(502, 'Gemini returned an unsafe or invalid edit plan.');
      }
      sendJson(response, 200, { plan });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status >= 500) logger.error('[AERO-CAD Gemini] Edit request failed:', error.message);
      sendJson(response, status, {
        error: error instanceof HttpError ? error.message : 'Gemini edit request failed.',
      });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createGeminiEditServer();
  const port = Number(process.env.PORT || 8080);
  server.listen(port, '0.0.0.0', () => {
    console.log(`[AERO-CAD Gemini] Edit service listening on port ${port}.`);
  });
}

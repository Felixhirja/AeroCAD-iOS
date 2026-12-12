import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiEditServer } from './server.mjs';

const accessToken = 'a'.repeat(48);
const origin = 'https://aerocad.example';
const perspectiveLength = Math.hypot(1, 0.65, 1);
const context = {
  modelSummary: { meshCount: 1 },
  nodes: [{ path: '/root[0]/wing[0]' }],
  materials: [{ id: 'material-0' }],
};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
const viewDirections = {
  perspective: [1 / perspectiveLength, 0.65 / perspectiveLength, 1 / perspectiveLength],
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
};
const body = {
  prompt: 'Scale the wing out slightly.',
  ...context,
  views: ['perspective', 'front', 'back', 'left', 'right', 'top'].map((name) => ({
    name,
    mimeType: 'image/jpeg',
    data: jpeg,
    cameraDirection: viewDirections[name],
  })),
};

async function startTestServer(t, fetchImpl) {
  const server = createGeminiEditServer({
    env: {
      GEMINI_API_KEY: 'test-key',
      AERO_CAD_ACCESS_TOKEN: accessToken,
      ALLOWED_ORIGINS: origin,
    },
    fetchImpl,
    logger: { error() {} },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

test('requires the configured access token before calling Gemini', async (t) => {
  let upstreamCalls = 0;
  const baseUrl = await startTestServer(t, async () => {
    upstreamCalls++;
    throw new Error('Gemini must not be called for unauthorized requests.');
  });
  const response = await fetch(`${baseUrl}/api/edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 401);
  assert.equal(upstreamCalls, 0);
});

test('returns only validated Gemini operations for allowed callers', async (t) => {
  let upstreamPayload;
  const baseUrl = await startTestServer(t, async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(options.headers['x-goog-api-key'], 'test-key');
    upstreamPayload = JSON.parse(options.body);
    return new Response(JSON.stringify({
      output_text: JSON.stringify({
        summary: 'Widen the wing.',
        operations: [{
          type: 'transform',
          target: '/root[0]/wing[0]',
          changes: { scale: [1.15, 1, 1] },
        }],
      }),
    }), { status: 200 });
  });
  const response = await fetch(`${baseUrl}/api/edit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      Origin: origin,
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal(result.plan.operations[0].changes.scale[0], 1.15);
  assert.equal(upstreamPayload.model, 'gemini-3.8-flash');
  assert.equal(upstreamPayload.input.filter((item) => item.type === 'image').length, 6);
});

test('rejects origins not explicitly allowlisted', async (t) => {
  const baseUrl = await startTestServer(t, async () => {
    throw new Error('Gemini must not be called for blocked origins.');
  });
  const response = await fetch(`${baseUrl}/api/edit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      Origin: 'https://attacker.example',
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 403);
});

test('rejects Gemini plans that target objects outside the supplied model', async (t) => {
  const baseUrl = await startTestServer(t, async () => new Response(JSON.stringify({
    output_text: JSON.stringify({
      summary: 'Apply an unsafe change.',
      operations: [{
        type: 'transform',
        target: '/unlisted-node',
        changes: { scale: [1, 1, 1] },
      }],
    }),
  }), { status: 200 }));
  const response = await fetch(`${baseUrl}/api/edit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      Origin: origin,
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'Gemini returned an unsafe or invalid edit plan.' });
});

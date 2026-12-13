import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import { createApp } from './server.js';

const directionLength = Math.hypot(1, 0.65, 1);
const directions = {
  perspective: [1 / directionLength, 0.65 / directionLength, 1 / directionLength],
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
const validPlan = {
  summary: 'Widen the wing and change its finish.',
  operations: [
    { type: 'transform', target: '/Root[0]/Wing[0]', changes: { scale: [1.2, 1, 1] } },
    { type: 'material', target: 'material-0', changes: { color: '#123abc', roughness: 0.5 } },
  ],
};

function requestBody() {
  return {
    prompt: 'Widen the wing.',
    modelSummary: { schemaVersion: 1, model: { meshCount: 1 } },
    nodes: [
      { path: '/Root[0]/Wing[0]', name: 'Wing', animationProtected: false, materials: ['material-0'] },
      { path: '/Root[0]/PilotEyeAnchor[1]', name: 'PilotEyeAnchor', animationProtected: true, materials: ['material-1'] },
    ],
    materials: [
      { id: 'material-0', color: '#ffffff', roughness: 1, metalness: 0 },
      { id: 'material-1', color: '#ffffff', roughness: 1, metalness: 0 },
    ],
    views: Object.entries(directions).map(([name, cameraDirection]) => ({
      name, cameraDirection, mimeType: 'image/jpeg', data: jpeg,
    })),
  };
}

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

async function startApp(t, ai) {
  return listen(t, createApp({ ai, logger: { error() {} } }));
}

function post(base, body, headers = {}) {
  return fetch(`${base}/api/edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://felixhirja.github.io', ...headers },
    body: JSON.stringify(body),
  });
}

test('passes frontend payload as multimodal input and returns the frontend plan shape', async (t) => {
  let input;
  const base = await startApp(t, { models: { generateContent: async (params) => {
    input = params;
    return { text: JSON.stringify(validPlan) };
  } } });
  const body = requestBody();
  const response = await post(base, body);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await response.json(), { plan: validPlan });
  assert.equal(input.model, 'gemini-2.5-flash');
  assert.equal(input.config.responseMimeType, 'application/json');
  assert.match(input.config.systemInstruction, /PilotEyeAnchor/);
  assert.deepEqual(input.config.responseSchema.required, ['summary', 'operations']);
  const parts = input.contents[0].parts;
  assert.deepEqual(parts.filter((part) => part.inlineData).map((part) => part.inlineData), body.views.map((view) => ({
    mimeType: view.mimeType, data: view.data,
  })));
  assert.match(parts[0].text, /"prompt":"Widen the wing\."/);
  for (const view of body.views) assert.ok(parts.some((part) => part.text?.includes(`View: ${view.name};`)));
});

test('official SDK serializes the schema and images for generateContent', async (t) => {
  let payload;
  let path;
  const upstream = createServer(async (req, res) => {
    path = req.url;
    let data = '';
    for await (const chunk of req) data += chunk;
    payload = JSON.parse(data);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(validPlan) }] }, finishReason: 'STOP' }] }));
  });
  const upstreamUrl = await listen(t, upstream);
  const ai = new GoogleGenAI({ apiKey: 'test-key', httpOptions: { baseUrl: upstreamUrl } });
  const base = await startApp(t, ai);
  const response = await post(base, requestBody());
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.deepEqual(await response.json(), { plan: validPlan });
  assert.match(path, /models\/gemini-2\.5-flash:generateContent/);
  assert.equal(payload.generationConfig.responseMimeType, 'application/json');
  assert.ok(payload.generationConfig.responseSchema.properties.operations.items.anyOf);
  assert.equal(payload.contents[0].parts.filter((part) => part.inlineData).length, 6);
});

test('handles preflight and rejects invalid requests without calling Gemini', async (t) => {
  let calls = 0;
  const base = await startApp(t, { models: { generateContent: async () => { calls++; } } });
  const preflight = await fetch(`${base}/api/edit`, { method: 'OPTIONS', headers: { Origin: 'https://felixhirja.github.io', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-headers'), /Content-Type/i);
  assert.match(preflight.headers.get('access-control-allow-headers'), /X-Gemini-Api-Key/i);
  const body = requestBody();
  body.views.pop();
  assert.equal((await post(base, body)).status, 400);
  assert.equal((await fetch(`${base}/api/edit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await fetch(`${base}/api/edit`, { method: 'POST', body: 'hello' })).status, 415);
  assert.equal(calls, 0);
});

test('uses the request key only for its own request and otherwise uses the backend key', async (t) => {
  const keys = [];
  let defaultCalls = 0;
  const defaultClient = { models: { generateContent: async () => {
    defaultCalls++;
    return { text: JSON.stringify(validPlan) };
  } } };
  const server = createApp({
    ai: defaultClient,
    createClient: (key) => {
      keys.push(key);
      return { models: { generateContent: async () => ({ text: JSON.stringify(validPlan) }) } };
    },
    logger: { error() {} },
  });
  const base = await listen(t, server);
  const results = await Promise.all([
    post(base, requestBody(), { 'X-Gemini-Api-Key': 'first-test-key' }),
    post(base, requestBody(), { 'X-Gemini-Api-Key': 'second-test-key' }),
    post(base, requestBody()),
  ]);
  assert.deepEqual(results.map((response) => response.status), [200, 200, 200]);
  assert.deepEqual(keys.sort(), ['first-test-key', 'second-test-key']);
  assert.equal(defaultCalls, 1);
  assert.equal((await post(base, requestBody(), { 'X-Gemini-Api-Key': 'bad key' })).status, 400);
});

test('requires a request key when no backend key is configured', async (t) => {
  const keys = [];
  const base = await listen(t, createApp({
    createClient: (key) => {
      keys.push(key);
      return { models: { generateContent: async () => ({ text: JSON.stringify(validPlan) }) } };
    },
    logger: { error() {} },
  }));
  const missing = await post(base, requestBody());
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /API key/);
  const provided = await post(base, requestBody(), { 'X-Gemini-Api-Key': 'session-test-key' });
  assert.equal(provided.status, 200);
  assert.deepEqual(keys, ['session-test-key']);
});

test('rejects invalid and protected model outputs but permits a no-op', async (t) => {
  let plan;
  const base = await startApp(t, { models: { generateContent: async () => ({ text: JSON.stringify(plan) }) } });
  for (const operation of [
    { type: 'transform', target: '/unknown', changes: { position: [1, 2, 3] } },
    { type: 'transform', target: '/Root[0]/PilotEyeAnchor[1]', changes: { scale: [1, 1, 1] } },
    { type: 'transform', target: '/Root[0]', changes: { position: [1, 2, 3] } },
    { type: 'material', target: 'material-1', changes: { color: '#000000' } },
    { type: 'material', target: 'material-0', changes: { roughness: 5 } },
  ]) {
    plan = { summary: 'Proposed edit', operations: [operation] };
    const response = await post(base, requestBody());
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'Gemini could not provide a valid, safe edit plan.' });
  }
  plan = { summary: 'Cannot perform that edit.', operations: [] };
  assert.deepEqual(await (await post(base, requestBody())).json(), { plan });
});

test('protects named anchors even if the request omits the protection flag', async (t) => {
  const plan = {
    summary: 'Move the anchor.',
    operations: [{ type: 'transform', target: '/Root[0]/MFD_Slot_L[2]', changes: { position: [0, 0, 1] } }],
  };
  const base = await startApp(t, { models: { generateContent: async () => ({ text: JSON.stringify(plan) }) } });
  const body = requestBody();
  body.nodes.push({ path: '/Root[0]', name: 'Root', animationProtected: false });
  body.nodes.push({ path: '/Root[0]/MFD_Slot_L[2]', name: 'MFD_Slot_L', animationProtected: false });
  assert.equal((await post(base, body)).status, 502);
  plan.operations[0].target = '/Root[0]';
  assert.equal((await post(base, body)).status, 502);
});

test('accepts exactly 25 MiB, uploads large views and cleans up, and rejects larger bodies', async (t) => {
  const deleted = [];
  let generated;
  let uploads = 0;
  const ai = {
    models: { generateContent: async (input) => { generated = input; return { text: JSON.stringify(validPlan) }; } },
    files: {
      upload: async ({ file }) => {
        assert.equal(file.type, 'image/jpeg');
        uploads++;
        return { name: `files/${uploads}`, uri: `https://example.test/files/${uploads}` };
      },
      delete: async ({ name }) => { deleted.push(name); },
    },
  };
  const base = await startApp(t, ai);
  const body = requestBody();
  const image = Buffer.alloc(18 * 1024 * 1024);
  image.set([0xff, 0xd8, 0xff], 0);
  image.set([0xff, 0xd9], image.length - 2);
  body.views[0].data = image.toString('base64');
  body.padding = '';
  body.padding = 'x'.repeat(25 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(body)));
  assert.equal(Buffer.byteLength(JSON.stringify(body)), 25 * 1024 * 1024);
  const response = await post(base, body);
  assert.equal(response.status, 200);
  assert.equal(uploads, 6);
  assert.equal(deleted.length, 6);
  assert.equal(generated.contents[0].parts.filter((part) => part.fileData).length, 6);

  const oversized = requestBody();
  oversized.modelSummary.padding = 'x'.repeat(25 * 1024 * 1024);
  const tooLarge = await post(base, oversized);
  assert.equal(tooLarge.status, 413);
  assert.equal(uploads, 6);
});

test('cleans up uploaded views if an upload fails', async (t) => {
  let uploads = 0;
  const deleted = [];
  const base = await startApp(t, {
    models: { generateContent: async () => { throw new Error('must not generate'); } },
    files: {
      upload: async () => {
        if (++uploads === 2) throw new Error('upload failed');
        return { name: 'files/1', uri: 'https://example.test/files/1' };
      },
      delete: async ({ name }) => { deleted.push(name); },
    },
  });
  const body = requestBody();
  const image = Buffer.alloc(14 * 1024 * 1024);
  image.set([0xff, 0xd8, 0xff], 0);
  image.set([0xff, 0xd9], image.length - 2);
  body.views[0].data = image.toString('base64');
  assert.equal((await post(base, body)).status, 502);
  assert.deepEqual(deleted, ['files/1']);
});

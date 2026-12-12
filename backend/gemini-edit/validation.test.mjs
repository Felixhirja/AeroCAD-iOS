import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEditPlan, validateEditRequest } from './validation.mjs';

const context = {
  nodes: [{ path: '/root[0]/wing[0]', animationProtected: false }],
  materials: [{ id: 'material-0', color: '#ffffff', roughness: 0.5, metalness: 0 }],
};
const minimalJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
const perspectiveLength = Math.hypot(1, 0.65, 1);
const viewDirections = {
  perspective: [1 / perspectiveLength, 0.65 / perspectiveLength, 1 / perspectiveLength],
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
};

function validRequest() {
  return {
    prompt: 'Scale the wing out slightly',
    modelSummary: { meshCount: 1 },
    nodes: context.nodes,
    materials: context.materials,
    views: ['perspective', 'front', 'back', 'left', 'right', 'top'].map((name) => ({
      name,
      mimeType: 'image/jpeg',
      data: minimalJpeg,
      cameraDirection: viewDirections[name],
    })),
  };
}

test('accepts a bounded edit request with six JPEG views', () => {
  assert.equal(validateEditRequest(validRequest()).views.length, 6);
});

test('rejects duplicate or unsupported view formats', () => {
  const request = validRequest();
  request.views[1].name = 'perspective';
  assert.throws(() => validateEditRequest(request), /unique, valid JPEG/);
});

test('rejects ambiguous duplicate scene paths', () => {
  const request = validRequest();
  request.nodes.push({ path: '/root[0]/wing[0]' });
  assert.throws(() => validateEditRequest(request), /scene nodes with paths/);
});

test('normalizes valid transform and material operations', () => {
  const plan = normalizeEditPlan({
    summary: 'Widen the wing and change its finish.',
    operations: [
      { type: 'transform', target: '/root[0]/wing[0]', changes: { scale: [1.2, 1, 1] } },
      { type: 'material', target: 'material-0', changes: { color: '#AABBCC', roughness: 0.4 } },
    ],
  }, context);
  assert.equal(plan.operations.length, 2);
  assert.equal(plan.operations[0].changes.scale[0], 1.2);
  assert.equal(plan.operations[1].changes.color, '#AABBCC');
});

test('allows an explicit no-op plan for unsupported requests', () => {
  const plan = normalizeEditPlan({
    summary: 'This request requires changing mesh topology, which is not supported.',
    operations: [],
  }, context);
  assert.equal(plan.operations.length, 0);
});

test('rejects unknown targets, unsafe values, and unsupported operations', () => {
  const invalidPlans = [
    { summary: 'x', operations: [{ type: 'transform', target: '/missing', changes: { scale: [1, 1, 1] } }] },
    { summary: 'x', operations: [{ type: 'transform', target: '/root[0]/wing[0]', changes: { scale: [1000, 1, 1] } }] },
    { summary: 'x', operations: [{ type: 'code', target: '/root[0]/wing[0]', changes: {} }] },
  ];
  for (const plan of invalidPlans) {
    assert.throws(() => normalizeEditPlan(plan, context));
  }
});

test('rejects transforms of animation-protected nodes', () => {
  const protectedContext = {
    ...context,
    nodes: [{ path: '/root[0]/wing[0]', animationProtected: true }],
  };
  assert.throws(() => normalizeEditPlan({
    summary: 'Move the animated wing.',
    operations: [{
      type: 'transform',
      target: '/root[0]/wing[0]',
      changes: { position: [1, 0, 0] },
    }],
  }, protectedContext), /animation-protected/);
});

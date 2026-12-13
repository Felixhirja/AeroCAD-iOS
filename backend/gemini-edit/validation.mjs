const MAX_PROMPT_LENGTH = 1000;
const MAX_CONTEXT_LENGTH = 200_000;
const MAX_IMAGE_BYTES = 2_000_000;
const MAX_TOTAL_IMAGE_BYTES = 6_000_000;
const MAX_OPERATIONS = 15;
const VIEW_NAMES = new Set(['perspective', 'front', 'back', 'left', 'right', 'top']);
const perspectiveLength = Math.hypot(1, 0.65, 1);
const VIEW_DIRECTIONS = {
  perspective: [1 / perspectiveLength, 0.65 / perspectiveLength, 1 / perspectiveLength],
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
};
const TRANSFORM_KEYS = new Set(['position', 'rotationDegrees', 'scale']);
const MATERIAL_KEYS = new Set(['color', 'roughness', 'metalness']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateVector(value, label, min, max) {
  if (!Array.isArray(value) || value.length !== 3 ||
      value.some((component) => typeof component !== 'number' ||
        !Number.isFinite(component) || component < min || component > max)) {
    throw new Error(`${label} must contain three numbers between ${min} and ${max}.`);
  }
  return value;
}

export function validateEditRequest(body, {
  maxImageBytes = MAX_IMAGE_BYTES,
  maxTotalImageBytes = MAX_TOTAL_IMAGE_BYTES,
  maxContextLength = MAX_CONTEXT_LENGTH,
} = {}) {
  if (!isRecord(body)) throw new Error('Request body must be an object.');
  if (typeof body.prompt !== 'string' || !body.prompt.trim() ||
      body.prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`prompt must contain between 1 and ${MAX_PROMPT_LENGTH} characters.`);
  }
  if (!isRecord(body.modelSummary) ||
      JSON.stringify(body.modelSummary).length > maxContextLength) {
    throw new Error(`modelSummary must be an object smaller than ${maxContextLength} characters.`);
  }
  if (!Array.isArray(body.nodes) || body.nodes.length === 0 || body.nodes.length > 500 ||
      body.nodes.some((node) => !isRecord(node) ||
        typeof node.path !== 'string' || node.path.length === 0 || node.path.length > 1000) ||
      new Set(body.nodes.map((node) => node.path)).size !== body.nodes.length) {
    throw new Error('nodes must contain between 1 and 500 scene nodes with paths.');
  }
  if (!Array.isArray(body.materials) || body.materials.length > 200 ||
      body.materials.some((material) => !isRecord(material) ||
        typeof material.id !== 'string' || material.id.length > 80) ||
      new Set(body.materials.map((material) => material.id)).size !== body.materials.length) {
    throw new Error('materials must be an array of at most 200 named materials.');
  }
  if (!Array.isArray(body.views) || body.views.length !== VIEW_NAMES.size) {
    throw new Error('Exactly six model views are required.');
  }

  const seenViews = new Set();
  let totalImageBytes = 0;
  for (const view of body.views) {
    if (!isRecord(view) || !VIEW_NAMES.has(view.name) || seenViews.has(view.name) ||
        view.mimeType !== 'image/jpeg' || typeof view.data !== 'string' ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(view.data) ||
        !Array.isArray(view.cameraDirection) || view.cameraDirection.length !== 3 ||
        view.cameraDirection.some((value, index) =>
          typeof value !== 'number' || Math.abs(value - VIEW_DIRECTIONS[view.name][index]) > 1e-6)) {
      throw new Error('Each view must be a unique, valid JPEG image.');
    }
    seenViews.add(view.name);
    const imageBytes = Buffer.from(view.data, 'base64');
    if (imageBytes.length < 4 || imageBytes[0] !== 0xff || imageBytes[1] !== 0xd8 ||
        imageBytes[2] !== 0xff || imageBytes.at(-2) !== 0xff || imageBytes.at(-1) !== 0xd9) {
      throw new Error('Each view must contain valid JPEG data.');
    }
    if (imageBytes.length > maxImageBytes) {
      throw new Error(`Each view must be no larger than ${maxImageBytes} bytes.`);
    }
    totalImageBytes += imageBytes.length;
  }
  if (totalImageBytes > maxTotalImageBytes) {
    throw new Error(`Combined model views must be no larger than ${maxTotalImageBytes} bytes.`);
  }

  return {
    prompt: body.prompt.trim(),
    modelSummary: body.modelSummary,
    nodes: body.nodes,
    materials: body.materials,
    views: body.views,
  };
}

export function normalizeEditPlan(plan, context) {
  if (!isRecord(plan) || typeof plan.summary !== 'string' ||
      !plan.summary.trim() || plan.summary.length > 1200 ||
      !Array.isArray(plan.operations) || plan.operations.length > MAX_OPERATIONS) {
    throw new Error('Gemini returned an invalid edit plan.');
  }

  const nodesByPath = new Map(context.nodes.map((node) => [node.path, node]));
  const materialsById = new Map(context.materials.map((material) => [material.id, material]));
  const operations = plan.operations.map((operation) => {
    if (!isRecord(operation) || !isRecord(operation.changes)) {
      throw new Error('An edit operation is malformed.');
    }

    const { type, target, changes } = operation;
    if (type === 'transform') {
      const targetNode = nodesByPath.get(target);
      if (typeof target !== 'string' || !targetNode) {
        throw new Error('Gemini targeted a node that is not in the current model.');
      }
      if (targetNode.animationProtected || targetNode.name === 'PilotEyeAnchor' ||
          (typeof targetNode.name === 'string' && targetNode.name.startsWith('MFD_Slot_'))) {
        throw new Error('Gemini cannot transform animation-protected nodes or rig anchors.');
      }
      const keys = Object.keys(changes);
      if (keys.length === 0 || keys.some((key) => !TRANSFORM_KEYS.has(key))) {
        throw new Error('Transform edits may only change position, rotation, or scale.');
      }
      const normalized = {};
      if ('position' in changes) {
        normalized.position = validateVector(changes.position, 'position', -10000, 10000);
      }
      if ('rotationDegrees' in changes) {
        normalized.rotationDegrees = validateVector(changes.rotationDegrees, 'rotationDegrees', -3600, 3600);
      }
      if ('scale' in changes) {
        normalized.scale = validateVector(changes.scale, 'scale', 0.01, 100);
      }
      return { type, target, changes: normalized };
    }

    if (type === 'material') {
      const targetMaterial = materialsById.get(target);
      if (typeof target !== 'string' || !targetMaterial) {
        throw new Error('Gemini targeted a material that is not in the current model.');
      }
      const keys = Object.keys(changes);
      if (keys.length === 0 || keys.some((key) => !MATERIAL_KEYS.has(key))) {
        throw new Error('Material edits may only change color, roughness, or metalness.');
      }
      const normalized = {};
      if ('color' in changes) {
        if (typeof targetMaterial.color !== 'string' || typeof changes.color !== 'string' ||
            !/^#[0-9a-f]{6}$/i.test(changes.color)) {
          throw new Error('Material colors must use the #RRGGBB format.');
        }
        normalized.color = changes.color;
      }
      for (const key of ['roughness', 'metalness']) {
        if (key in changes) {
          if (typeof targetMaterial[key] !== 'number' || typeof changes[key] !== 'number' ||
              !Number.isFinite(changes[key]) ||
              changes[key] < 0 || changes[key] > 1) {
            throw new Error(`${key} must be between 0 and 1.`);
          }
          normalized[key] = changes[key];
        }
      }
      return { type, target, changes: normalized };
    }

    throw new Error('Gemini returned an unsupported edit operation.');
  });

  return { summary: plan.summary.trim(), operations };
}

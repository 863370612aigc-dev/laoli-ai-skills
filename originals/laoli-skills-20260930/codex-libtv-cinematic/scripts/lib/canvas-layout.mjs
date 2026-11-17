const POSITIONS = Object.freeze({
  brief: Object.freeze({ x: 20, y: 20, coordinateSpace: "group" }),
  assets: Object.freeze({ x: 620, y: 20, coordinateSpace: "group" }),
  scenes: Object.freeze({ x: 20, y: 520, coordinateSpace: "group" }),
  storyboard: Object.freeze({ x: 1240, y: 0, coordinateSpace: "project" }),
  qa: Object.freeze({ x: 620, y: 520, coordinateSpace: "group" }),
});

const DOCUMENT_RULES = Object.freeze({
  brief: Object.freeze({ type: "text", scope: "group" }),
  assets: Object.freeze({ type: "text", scope: "group" }),
  scenes: Object.freeze({ type: "text", scope: "group" }),
  storyboard: Object.freeze({ type: "script", scope: "project" }),
  qa: Object.freeze({ type: "text", scope: "group" }),
});

function fail(code) {
  throw new Error(code);
}

function requiredText(value, code) {
  if (typeof value !== "string" || !value.trim() || value.startsWith("-")) fail(code);
  return value;
}

function serializeValue(value) {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) fail("CANVAS_LAYOUT_VALUE_INVALID");
    return serialized;
  } catch (error) {
    if (error?.message === "CANVAS_LAYOUT_VALUE_INVALID") throw error;
    fail("CANVAS_LAYOUT_VALUE_INVALID");
  }
}

export function getNodeCreatePosition(document) {
  const key = requiredText(document?.key, "CANVAS_LAYOUT_DOCUMENT_INVALID");
  const position = POSITIONS[key];
  const rule = DOCUMENT_RULES[key];
  if (!position || !rule) fail("CANVAS_LAYOUT_DOCUMENT_INVALID");
  if (document?.scope !== rule.scope) fail("CANVAS_LAYOUT_SCOPE_INVALID");
  if (document?.type !== rule.type) fail("CANVAS_LAYOUT_TYPE_INVALID");
  return { ...position };
}

export function buildNodeCreateArgs({ document, projectUuid, groupNodeKey } = {}) {
  if (!document || typeof document !== "object" || Array.isArray(document)) fail("CANVAS_LAYOUT_DOCUMENT_INVALID");
  const key = requiredText(document.key, "CANVAS_LAYOUT_DOCUMENT_INVALID");
  if (!DOCUMENT_RULES[key]) fail("CANVAS_LAYOUT_DOCUMENT_INVALID");
  const position = getNodeCreatePosition(document);
  const name = requiredText(document.name, "CANVAS_LAYOUT_NAME_INVALID");
  const field = requiredText(document.field, "CANVAS_LAYOUT_FIELD_INVALID");
  if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(field)) fail("CANVAS_LAYOUT_FIELD_INVALID");
  const project = requiredText(projectUuid, "CANVAS_LAYOUT_PROJECT_REQUIRED");
  const args = [
    "node", "--x", String(position.x), "--y", String(position.y), "create", name,
    "-t", document.type, "-p", project,
  ];
  if (position.coordinateSpace === "group") args.push("-g", requiredText(groupNodeKey, "CANVAS_LAYOUT_GROUP_REQUIRED"));
  args.push("-u", `${field}=${serializeValue(document.value)}`);
  return args;
}

const CONTRACTS = new Map([
  ["lib-image-2.5-s", {
    modality: "image", modes: ["image2image"],
    settings: ["quality", "resolution", "background", "ratio"], advancedSettings: [],
    fields: {
      quality: { output: "quality", kind: "enum" }, resolution: { output: "resolution", kind: "enum" },
      background: { output: "background", kind: "enum" }, ratio: { output: "ratio", kind: "enum" }
    }, required: ["count", "ratio", "resolution", "quality", "background"]
  }],
  ["star-video2", {
    modality: "video", modes: ["singleImage2video", "image2video", "mixed2video"],
    settings: ["ratio", "resolution", "duration", "enableSound"], advancedSettings: ["searchEnabled", "autoCompliance"],
    fields: {
      ratio: { output: "ratio", kind: "enum" }, resolution: { output: "resolution", kind: "enum" },
      duration: { output: "duration", kind: "slider" }, enableSound: { output: "enableSound", kind: "enum" },
      searchEnabled: { output: "search_enabled", kind: "fixed", value: 0 },
      autoCompliance: { output: "autoCompliance", kind: "fixed", value: 1 }
    }, required: ["count", "ratio", "resolution", "duration", "enableSound", "searchEnabled", "autoCompliance"]
  }]
]);

const ALLOWED_MODES = new Set(["image2image", "singleImage2video", "image2video", "mixed2video"]);
const MEDIA_TYPES = new Set(["image", "video", "audio"]);

export class SubmissionContractError extends Error {
  constructor(code, path, message) {
    super(message); this.name = "SubmissionContractError"; this.code = code;
    this.issues = [{ level: "error", code, path, message }];
  }
}

function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function fail(code, path, message) { throw new SubmissionContractError(code, path, message); }
function exactList(actual, expected) { return Array.isArray(actual) && actual.length === expected.length && actual.every((value, index) => value === expected[index]); }
function enumValue(value) {
  if (typeof value === "string") return value;
  if (isRecord(value) && typeof value.value === "string" && Object.keys(value).every((key) => key === "value")) return value.value;
  return undefined;
}
function enumContains(property, value) {
  return isRecord(property) && Array.isArray(property.enum) && property.enum.some((entry) => entry === value || (isRecord(entry) && entry.value === value));
}
function assertModeRange(range, path) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every((value) => Number.isInteger(value) && value >= 0) || range[0] > range[1]) {
    fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", path, "modeType range must contain two non-negative integers");
  }
}

function assertRulesShape(rules) {
  if (!Array.isArray(rules)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.rules", "schema rules must be an array");
  const allowedKeys = new Set(["require", "mode", "forModeTypes"]);
  const allowedRequirements = new Set(["prompt", "media"]);
  for (const [index, rule] of rules.entries()) {
    const path = `modelSchema.schema.rules[${index}]`;
    if (!isRecord(rule)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", path, "schema rule must be an object");
    for (const key of Object.keys(rule)) if (!allowedKeys.has(key)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `${path}.${key}`, "unknown schema rule field");
    if (!Array.isArray(rule.require) || rule.require.length === 0) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `${path}.require`, "schema rule require must be a non-empty array");
    for (const [requirementIndex, requirement] of rule.require.entries()) {
      if (!allowedRequirements.has(requirement)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `${path}.require[${requirementIndex}]`, "unknown schema rule requirement");
    }
    if (rule.mode !== undefined && rule.mode !== "any" && rule.mode !== "all") fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `${path}.mode`, "schema rule mode must be any or all");
    if (rule.forModeTypes !== undefined && (!Array.isArray(rule.forModeTypes) || rule.forModeTypes.some((mode) => typeof mode !== "string" || mode.trim().length === 0))) {
      fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `${path}.forModeTypes`, "schema rule forModeTypes must be an array of mode names");
    }
  }
  return rules;
}

function assertSchemaContract(modelSchema, modelKey, contract) {
  if (!isRecord(modelSchema)) fail("SUBMISSION_SCHEMA_MISSING", "modelSchema", "model schema is required");
  if (modelSchema.modelKey !== modelKey) fail("SUBMISSION_MODEL_IDENTITY_MISMATCH", "modelSchema.modelKey", "outer modelKey does not match requested model");
  if (modelSchema.modality !== contract.modality) fail("SUBMISSION_MODEL_IDENTITY_MISMATCH", "modelSchema.modality", "model modality does not match supported model");
  if (!isRecord(modelSchema.schema)) fail("SUBMISSION_SCHEMA_MISSING", "modelSchema.schema", "inner model schema is required");
  if (modelSchema.schema.modelKey !== modelKey) fail("SUBMISSION_MODEL_IDENTITY_MISMATCH", "modelSchema.schema.modelKey", "inner modelKey does not match requested model");
  const schema = modelSchema.schema; const properties = schema.properties; const config = schema.config;
  if (!isRecord(properties) || !isRecord(config)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema", "schema properties and config are required");
  if (!Array.isArray(properties.count) || properties.count.length === 0 || properties.count.some((value) => !Number.isInteger(value) || value < 1 || properties.count.indexOf(value) !== properties.count.lastIndexOf(value))) {
    fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.properties.count", "count declaration must be a unique positive integer array");
  }
  if (!isRecord(properties.prompt)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.properties.prompt", "prompt declaration is required");
  if (!exactList(config.settings, contract.settings)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.config.settings", "schema settings bucket drifted from supported contract");
  if (contract.advancedSettings.length === 0) {
    if (config.advancedSettings !== undefined) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.config.advancedSettings", "image contract does not declare advanced settings");
  } else if (!exactList(config.advancedSettings, contract.advancedSettings)) {
    fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.config.advancedSettings", "schema advanced settings bucket drifted from supported contract");
  }
  for (const [field, definition] of Object.entries(contract.fields)) {
    const property = properties[field];
    if (!isRecord(property)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.${field}`, "supported property is missing");
    const originalField = property.originalField ?? field;
    if (originalField !== definition.output) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.${field}.originalField`, "property originalField does not match supported output");
    if (definition.kind === "slider") {
      if (!Number.isFinite(property.min)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.${field}.min`, "slider min must be finite");
      if (!Number.isFinite(property.max)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.${field}.max`, "slider max must be finite");
      if (!Number.isFinite(property.step) || property.step <= 0) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.${field}.step`, "slider step must be finite and positive");
      if (property.min > property.max) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.${field}`, "slider min must not exceed max");
    }
  }
  const modeProperty = properties.modeType;
  if (!isRecord(modeProperty) || !isRecord(modeProperty.items)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.properties.modeType", "modeType declaration is required");
  const observedUnsupportedModes = contract.modality === "video" ? ["frames2video", "audio2video"] : [];
  const expectedModeKeys = new Set([...contract.modes, ...observedUnsupportedModes]);
  for (const mode of Object.keys(modeProperty.items)) if (!expectedModeKeys.has(mode)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", `modelSchema.schema.properties.modeType.items.${mode}`, "schema declares an unsupported mode");
  for (const mode of contract.modes) assertModeRange(modeProperty.items[mode], `modelSchema.schema.properties.modeType.items.${mode}`);
  for (const mode of observedUnsupportedModes) assertModeRange(modeProperty.items[mode], `modelSchema.schema.properties.modeType.items.${mode}`);
  if (contract.modality === "video") {
    const mixedConfig = modeProperty.mixed2videoConfig;
    if (!isRecord(mixedConfig) || !Number.isInteger(mixedConfig.videoMax) || mixedConfig.videoMax < 0 || !Number.isInteger(mixedConfig.imageMax) || mixedConfig.imageMax < 0 || !Number.isInteger(mixedConfig.audioMax) || mixedConfig.audioMax < 0) {
      fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.properties.modeType.mixed2videoConfig", "mixed mode limits are required");
    }
  }
  const rules = assertRulesShape(schema.rules);
  return { schema, properties, modeProperty, rules };
}

function assertPrompt(prompt, schema) {
  if (typeof prompt !== "string" || prompt.trim().length === 0) fail("SUBMISSION_PROMPT_INVALID", "prompt", "prompt must be a non-empty string");
  const maxLength = schema.properties?.prompt?.maxLength;
  if (maxLength !== undefined && (!Number.isInteger(maxLength) || maxLength < 0)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.properties.prompt.maxLength", "prompt maxLength must be a non-negative integer");
  if (maxLength > 0 && prompt.length > maxLength) fail("SUBMISSION_PROMPT_INVALID", "prompt", "prompt exceeds schema maxLength");
}

function assertAttachments(attachments, modeType, contract, modeProperty) {
  if (!Array.isArray(attachments) || attachments.some((attachment) => !isRecord(attachment))) fail("SUBMISSION_ATTACHMENTS_INVALID", "attachments", "attachments must be an array of records");
  for (let index = 0; index < attachments.length; index += 1) if (!MEDIA_TYPES.has(attachments[index].mediaType)) fail("SUBMISSION_ATTACHMENTS_INVALID", `attachments[${index}].mediaType`, "mediaType must be image, video, or audio");
  const counts = Object.fromEntries([...MEDIA_TYPES].map((type) => [type, 0]));
  for (const attachment of attachments) counts[attachment.mediaType] += 1;
  if (contract.modality === "image") {
    const index = attachments.findIndex((attachment) => attachment.mediaType !== "image");
    if (index >= 0) fail("SUBMISSION_ATTACHMENTS_INVALID", `attachments[${index}].mediaType`, "image submission accepts image attachments only");
  } else if (modeType !== "mixed2video" && (counts.video > 0 || counts.audio > 0)) {
    const index = attachments.findIndex((attachment) => attachment.mediaType !== "image");
    fail("SUBMISSION_ATTACHMENTS_INVALID", `attachments[${index}].mediaType`, "selected video mode accepts image attachments only");
  }
  const range = modeProperty.items[modeType];
  if (attachments.length < range[0] || attachments.length > range[1]) fail("SUBMISSION_ATTACHMENTS_INVALID", "attachments", "attachment count is outside the declared mode range");
  if (modeType === "mixed2video") {
    const limits = modeProperty.mixed2videoConfig;
    if (counts.video > limits.videoMax || counts.image > limits.imageMax || counts.audio > limits.audioMax) fail("SUBMISSION_ATTACHMENTS_INVALID", "attachments", "mixed mode attachment type count exceeds schema limit");
  }
}

function assertParameters(parameters, contract, properties) {
  if (!isRecord(parameters)) fail("SUBMISSION_PARAMETER_INVALID", "parameters", "parameters must be a record");
  const allowed = new Set(contract.required);
  for (const key of Object.keys(parameters)) if (!allowed.has(key)) fail("SUBMISSION_PARAMETER_INVALID", `parameters.${key}`, "unknown parameter key");
  for (const key of contract.required) if (!Object.prototype.hasOwnProperty.call(parameters, key)) fail("SUBMISSION_PARAMETER_INVALID", `parameters.${key}`, "required parameter is missing");
  if (!Array.isArray(properties.count) || !properties.count.includes(parameters.count)) fail("SUBMISSION_SCHEMA_CONTRACT_INVALID", "modelSchema.schema.properties.count", "count declaration is missing or invalid");
  for (const field of contract.settings) {
    const definition = contract.fields[field]; const value = parameters[field];
    if (definition.kind === "enum") {
      const normalized = enumValue(value);
      if (normalized === undefined || !enumContains(properties[field], normalized)) fail("SUBMISSION_PARAMETER_INVALID", `parameters.${field}`, "value is outside the declared enum");
    } else if (definition.kind === "slider") {
      const property = properties[field];
      if (typeof value !== "number" || !Number.isFinite(value) || typeof property.min !== "number" || typeof property.max !== "number" || typeof property.step !== "number" || property.step <= 0 || value < property.min || value > property.max || Math.abs((value - property.min) / property.step - Math.round((value - property.min) / property.step)) > 1e-9) fail("SUBMISSION_PARAMETER_INVALID", `parameters.${field}`, "value is outside the declared slider");
    }
  }
  for (const field of contract.advancedSettings) if (parameters[field] !== contract.fields[field].value) fail("SUBMISSION_PARAMETER_INVALID", `parameters.${field}`, "safety parameter must use the fixed value");
}

function assertRules(rules, modeType, prompt, attachments) {
  for (const [index, rule] of rules.entries()) {
    if (rule.forModeTypes && !rule.forModeTypes.includes(modeType)) continue;
    const satisfied = rule.require.map((requirement) => requirement === "prompt"
      ? prompt.trim().length > 0
      : attachments.length > 0);
    const passes = (rule.mode ?? "all") === "any" ? satisfied.some(Boolean) : satisfied.every(Boolean);
    if (!passes) fail("SUBMISSION_RULE_VIOLATION", `schema.rules[${index}]`, "selected mode does not satisfy the schema rule");
  }
}

export function buildModelParameters({ modelSchema, modelKey, modeType, parameters, attachments, prompt } = {}) {
  const contract = CONTRACTS.get(modelKey);
  if (!contract) fail("SUBMISSION_MODEL_UNSUPPORTED", "modelKey", "model is not supported by this adapter");
  const { schema, properties, modeProperty, rules } = assertSchemaContract(modelSchema, modelKey, contract);
  if (!contract.modes.includes(modeType)) fail("SUBMISSION_MODE_UNSUPPORTED", "modeType", "mode is not supported by this adapter");
  assertPrompt(prompt, schema); assertParameters(parameters, contract, properties); assertAttachments(attachments, modeType, contract, modeProperty); assertRules(rules, modeType, prompt, attachments);
  const result = { modelKey, prompt, count: parameters.count, settings: {} };
  for (const field of contract.settings) result.settings[contract.fields[field].output] = contract.fields[field].kind === "enum" ? enumValue(parameters[field]) : parameters[field];
  if (contract.advancedSettings.length > 0) {
    result.advancedSettings = {};
    for (const field of contract.advancedSettings) result.advancedSettings[contract.fields[field].output] = parameters[field];
    result.modeType = modeType;
  }
  return result;
}

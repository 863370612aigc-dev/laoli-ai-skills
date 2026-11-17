import { hashJson } from "./io.mjs";

const REQUEST_KEYS = [
  "schemaVersion", "kind", "productionSlug", "assetId", "prompt", "modelKey", "modelName",
  "mode", "ratio", "resolution", "quality", "count", "initialAttempts", "maxPaidRetries",
  "inputAssetIds", "target", "quote", "budgetCap"
];
const TARGET_KEYS = ["projectUuid", "groupNodeKey"];
const QUOTE_KEYS = ["amount", "unit", "source", "observedAt", "expiresAt"];
const PLAN_KEYS = ["schemaVersion", "kind", "request", "modelContractHash", "createdAt", "planHash", "planId"];
const APPROVAL_KEYS = ["type", "planId", "planHash", "phrase", "approvedAt"];
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_PROMPT_LENGTH = 12_000;
const SUPPORTED_MODELS = new Map([
  ["lib-image-2", "Lib Image"],
  ["lib-image-2.5-s", "Lib Image 2.5 Pro"]
]);

function fail(code) {
  throw new Error(code);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value, keys) {
  return isRecord(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function validDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function assertNow(now) {
  if (!validDate(now)) fail("ASSET_IMAGE_NOW_INVALID");
  return now;
}

function assertTimestamp(value, code = "ASSET_IMAGE_TIMESTAMP_INVALID") {
  if (typeof value !== "string" || !ISO_TIMESTAMP.test(value)) fail(code);
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== value) fail(code);
  return date;
}

function assertUuid(value) {
  if (typeof value !== "string" || !UUID.test(value)) fail("ASSET_IMAGE_TARGET_INVALID");
}

function assertRequestShape(request, now) {
  if (!hasExactKeys(request, REQUEST_KEYS)) fail("ASSET_IMAGE_REQUEST_INVALID");
  if (request.schemaVersion !== 1 || request.kind !== "original-character-image") {
    fail("ASSET_IMAGE_REQUEST_INVALID");
  }
  if (typeof request.productionSlug !== "string" || !SLUG.test(request.productionSlug)) {
    fail("ASSET_IMAGE_REQUEST_SCOPE_INVALID");
  }
  if (typeof request.assetId !== "string" || !SLUG.test(request.assetId)) {
    fail("ASSET_IMAGE_REQUEST_SCOPE_INVALID");
  }
  if (typeof request.prompt !== "string"
    || request.prompt.trim().length === 0
    || request.prompt.length > MAX_PROMPT_LENGTH
    || /\{\{\s*Node\b[^}]*\}\}/i.test(request.prompt)) {
    fail("ASSET_IMAGE_PROMPT_INVALID");
  }
  if (typeof request.modelKey !== "string" || typeof request.modelName !== "string"
    || SUPPORTED_MODELS.get(request.modelKey) !== request.modelName) {
    fail("ASSET_IMAGE_MODEL_UNSUPPORTED");
  }
  if (request.mode !== "image2image") fail("ASSET_IMAGE_MODE_UNSUPPORTED");
  if (request.ratio !== "3:4") fail("ASSET_IMAGE_RATIO_UNSUPPORTED");
  if (request.resolution !== "2K") fail("ASSET_IMAGE_RESOLUTION_UNSUPPORTED");
  if (request.quality !== "high") fail("ASSET_IMAGE_QUALITY_UNSUPPORTED");
  if (request.count !== 1) fail("ASSET_IMAGE_COUNT_INVALID");
  if (request.initialAttempts !== 1) fail("ASSET_IMAGE_ATTEMPTS_INVALID");
  if (request.maxPaidRetries !== 0) fail("ASSET_IMAGE_RETRIES_INVALID");
  if (!Array.isArray(request.inputAssetIds) || request.inputAssetIds.length !== 0) {
    fail("ASSET_IMAGE_INPUT_ASSETS_INVALID");
  }
  if (!hasExactKeys(request.target, TARGET_KEYS)) fail("ASSET_IMAGE_TARGET_INVALID");
  assertUuid(request.target.projectUuid);
  assertUuid(request.target.groupNodeKey);
  if (!hasExactKeys(request.quote, QUOTE_KEYS)) fail("ASSET_IMAGE_QUOTE_REQUIRED");
  if (request.quote.amount === null || request.quote.amount === undefined) {
    fail("ASSET_IMAGE_QUOTE_REQUIRED");
  }
  if (typeof request.quote.amount !== "number" || !Number.isFinite(request.quote.amount)
    || request.quote.amount < 0) fail("ASSET_IMAGE_QUOTE_INVALID");
  if (request.quote.unit !== "credits" && request.quote.unit !== "CNY") {
    fail("ASSET_IMAGE_QUOTE_INVALID");
  }
  if (typeof request.quote.source !== "string" || request.quote.source.trim().length === 0) {
    fail("ASSET_IMAGE_QUOTE_INVALID");
  }
  const observedAt = assertTimestamp(request.quote.observedAt, "ASSET_IMAGE_QUOTE_INVALID");
  const expiresAt = assertTimestamp(request.quote.expiresAt, "ASSET_IMAGE_QUOTE_INVALID");
  if (observedAt.getTime() > now.getTime()) fail("ASSET_IMAGE_QUOTE_FUTURE");
  if (expiresAt.getTime() <= now.getTime()) fail("ASSET_IMAGE_QUOTE_EXPIRED");
  if (expiresAt.getTime() <= observedAt.getTime()) fail("ASSET_IMAGE_QUOTE_INVALID");
  if (typeof request.budgetCap !== "number" || !Number.isFinite(request.budgetCap)
    || request.budgetCap < 0) fail("ASSET_IMAGE_BUDGET_INVALID");
  if (request.quote.amount > request.budgetCap) fail("ASSET_IMAGE_BUDGET_EXCEEDED");
}

function supportedEnum(property, value) {
  return isRecord(property)
    && Array.isArray(property.enum)
    && property.enum.some((entry) => entry === value || (isRecord(entry) && entry.value === value));
}

function supportedCount(property, value) {
  return Array.isArray(property) && property.includes(value);
}

export function assertAssetImageModel(modelSchema, request) {
  const expectedName = SUPPORTED_MODELS.get(request?.modelKey);
  if (!isRecord(modelSchema) || !isRecord(request)
    || !expectedName
    || request.modelName !== expectedName
    || modelSchema.modelKey !== request.modelKey
    || modelSchema.modality !== "image"
    || !isRecord(modelSchema.schema)
    || modelSchema.schema.modelKey !== request.modelKey
    || request.modelKey !== modelSchema.modelKey
    || (modelSchema.schema.modelName !== undefined && modelSchema.schema.modelName !== request.modelName)
    || (modelSchema.nameOrId !== undefined && modelSchema.nameOrId !== request.modelName)
    || (modelSchema.schema.modelName === undefined && modelSchema.nameOrId !== request.modelName)
    || request.mode !== "image2image"
    || request.ratio !== "3:4"
    || request.resolution !== "2K"
    || request.quality !== "high"
    || request.count !== 1
    || request.inputAssetIds?.length !== 0) {
    fail("ASSET_IMAGE_MODEL_UNSUPPORTED");
  }
  const properties = modelSchema.schema.properties;
  if (!isRecord(properties)
    || !supportedCount(properties.count, 1)
    || !supportedEnum(properties.quality, "high")
    || !supportedEnum(properties.resolution, "2K")
    || !supportedEnum(properties.ratio, "3:4")) {
    fail("ASSET_IMAGE_MODEL_UNSUPPORTED");
  }
  const modeRange = properties.modeType?.items?.image2image;
  if (!Array.isArray(modeRange)
    || modeRange.length !== 2
    || !modeRange.every((value) => typeof value === "number" && Number.isFinite(value))
    || modeRange[0] > 0 || modeRange[1] < 0) {
    fail("ASSET_IMAGE_MODEL_UNSUPPORTED");
  }
  return true;
}

function planPayload(plan) {
  return {
    schemaVersion: plan.schemaVersion,
    kind: plan.kind,
    request: plan.request,
    modelContractHash: plan.modelContractHash,
    createdAt: plan.createdAt
  };
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function assertPlanStructure(plan, now) {
  if (!hasExactKeys(plan, PLAN_KEYS)
    || plan.schemaVersion !== 1
    || plan.kind !== "asset-image-plan"
    || typeof plan.modelContractHash !== "string"
    || !/^[a-f0-9]{64}$/.test(plan.modelContractHash)) {
    fail("ASSET_IMAGE_PLAN_INVALID");
  }
  const createdAt = assertTimestamp(plan.createdAt, "ASSET_IMAGE_PLAN_TIMESTAMP_INVALID");
  if (createdAt.getTime() > now.getTime()) fail("ASSET_IMAGE_PLAN_TIMESTAMP_INVALID");
  if (typeof plan.planHash !== "string" || !/^[a-f0-9]{64}$/.test(plan.planHash)
    || typeof plan.planId !== "string") fail("ASSET_IMAGE_PLAN_INVALID");
  assertRequestShape(plan.request, now);
  if (hashJson(planPayload(plan)) !== plan.planHash) fail("ASSET_IMAGE_PLAN_INVALID");
  const date = plan.createdAt.slice(0, 10).replaceAll("-", "");
  if (plan.planId !== `ASSET-${date}-${plan.planHash.slice(0, 12).toUpperCase()}`) {
    fail("ASSET_IMAGE_PLAN_INVALID");
  }
  return plan;
}

export function createAssetImagePlan(request, { now = new Date(), modelSchema } = {}) {
  const current = assertNow(now);
  let clonedRequest;
  try {
    clonedRequest = structuredClone(request);
  } catch {
    fail("ASSET_IMAGE_REQUEST_INVALID");
  }
  assertAssetImageRequest(clonedRequest, { now: current });
  assertAssetImageModel(modelSchema, clonedRequest);
  const createdAt = current.toISOString();
  const payload = {
    schemaVersion: 1,
    kind: "asset-image-plan",
    request: clonedRequest,
    modelContractHash: hashJson(modelSchema),
    createdAt
  };
  const planHash = hashJson(payload);
  const date = createdAt.slice(0, 10).replaceAll("-", "");
  return deepFreeze({
    ...payload,
    planHash,
    planId: `ASSET-${date}-${planHash.slice(0, 12).toUpperCase()}`
  });
}

export function assertAssetImageRequest(request, { now = new Date() } = {}) {
  const current = assertNow(now);
  assertRequestShape(request, current);
  return true;
}

export function assertAssetImagePlan(plan, { request, now = new Date() } = {}) {
  const current = assertNow(now);
  if (request !== undefined) {
    let suppliedHash;
    let plannedHash;
    try {
      suppliedHash = hashJson(request);
      plannedHash = hashJson(plan?.request);
    } catch {
      fail("ASSET_IMAGE_PLAN_STALE");
    }
    if (suppliedHash !== plannedHash) fail("ASSET_IMAGE_PLAN_STALE");
  }
  return assertPlanStructure(plan, current);
}

export function expectedAssetImageApprovalPhrase(plan) {
  return `批准人物图 ${plan.planId}`;
}

export function recordAssetImageApproval(plan, phrase, { now = new Date() } = {}) {
  const current = assertNow(now);
  assertAssetImagePlan(plan, { now: current });
  if (phrase !== expectedAssetImageApprovalPhrase(plan)) {
    fail("ASSET_IMAGE_APPROVAL_PHRASE_MISMATCH");
  }
  const approvedAt = current.toISOString();
  if (new Date(plan.createdAt).getTime() > current.getTime()) {
    fail("ASSET_IMAGE_APPROVAL_TIMESTAMP_INVALID");
  }
  return Object.freeze({
    type: "asset-image-approval",
    planId: plan.planId,
    planHash: plan.planHash,
    phrase,
    approvedAt
  });
}

export function assertAssetImageApproval(plan, approval) {
  try {
    assertAssetImagePlan(plan);
  } catch {
    fail("ASSET_IMAGE_APPROVAL_INVALID");
  }
  if (!hasExactKeys(approval, APPROVAL_KEYS)
    || approval.type !== "asset-image-approval"
    || approval.planId !== plan.planId
    || approval.planHash !== plan.planHash
    || approval.phrase !== expectedAssetImageApprovalPhrase(plan)) {
    fail("ASSET_IMAGE_APPROVAL_INVALID");
  }
  const approvedAt = (() => {
    try { return assertTimestamp(approval.approvedAt); } catch { return null; }
  })();
  if (!approvedAt
    || approvedAt.getTime() < new Date(plan.createdAt).getTime()
    || approvedAt.getTime() > Date.now()) {
    fail("ASSET_IMAGE_APPROVAL_INVALID");
  }
  return true;
}

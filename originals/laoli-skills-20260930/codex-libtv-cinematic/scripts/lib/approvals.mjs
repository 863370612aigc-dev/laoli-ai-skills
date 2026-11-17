import { hashJson } from "./io.mjs";
import { resolveShotReferences } from "./reference-media.mjs";

const PLAN_FIELDS = [
  "provider",
  "model",
  "mode",
  "shotIds",
  "inputAssetIds",
  "ratio",
  "resolution",
  "duration",
  "count",
  "initialAttempts",
  "maxPaidRetries",
  "promptHash",
  "knownPriceOrCredits",
  "createdAt"
];

function canonicalPayload(plan) {
  return Object.fromEntries(PLAN_FIELDS.map((field) => [field, plan[field]]));
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function isValidAttemptLimit(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function hasValidAttemptLimits(plan) {
  return isValidAttemptLimit(plan.initialAttempts)
    && isValidAttemptLimit(plan.maxPaidRetries)
    && Number.isSafeInteger(plan.initialAttempts + plan.maxPaidRetries);
}

function isCanonicalIsoTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

function expectedPlanId(plan) {
  if (!isCanonicalIsoTimestamp(plan.createdAt)
    || typeof plan.planHash !== "string"
    || !/^[0-9a-f]{64}$/.test(plan.planHash)) return null;
  const date = plan.createdAt.slice(0, 10).replaceAll("-", "");
  return `GEN-${date}-${plan.planHash.slice(0, 8).toUpperCase()}`;
}

export function computeGenerationScope(bundle, shotIds) {
  const byId = new Map(bundle.shots.map((shot) => [shot.shotId, shot]));
  const shots = shotIds.map((shotId) => {
    const shot = byId.get(shotId);
    if (!shot) throw new Error("PLANNED_SHOT_NOT_FOUND");
    return shot;
  });
  return {
    shotIds: [...shotIds],
    inputAssetIds: [...new Set(shots.flatMap((shot) => shot.assetRefs))].sort(),
    promptHash: hashJson(shots.map((shot) => ({
      shotId: shot.shotId,
      imageGenerationPrompt: shot.imageGenerationPrompt,
      videoMotionPrompt: shot.videoMotionPrompt,
      referenceFrameImage: shot.referenceFrameImage,
      assetRefs: shot.assetRefs,
      ...(shot.referenceBindings !== undefined ? { referenceBindings: shot.referenceBindings,
        localReferences: resolveShotReferences({shot, assets: bundle.assets}) } : {}),
      ...((shot.dialogue || []).some(line => bundle.assets.find(asset => asset.assetId === line.speakerAssetId)?.voiceProfileId)
        ? { voiceProfiles: [...new Set((shot.dialogue || []).map(line => line.speakerAssetId))].map(speakerAssetId => {
          const voiceId = bundle.assets.find(asset => asset.assetId === speakerAssetId)?.voiceProfileId ?? null;
          return {speakerAssetId, voiceId, profile: bundle.project.voiceProfiles?.find(profile => profile.voiceId === voiceId) ?? null};
        }) } : {})
    })))
  };
}

export function createGenerationPlan(input) {
  const clonedInput = structuredClone(input);
  const createdAt = (clonedInput.now || new Date()).toISOString();
  const payload = canonicalPayload({ ...clonedInput, createdAt });
  if (!hasValidAttemptLimits(payload)) throw new Error("GENERATION_ATTEMPT_LIMIT_INVALID");
  const planHash = hashJson(payload);
  const date = createdAt.slice(0, 10).replaceAll("-", "");
  return deepFreeze({
    ...payload,
    planId: `GEN-${date}-${planHash.slice(0, 8).toUpperCase()}`,
    planHash
  });
}

export function expectedApprovalPhrase(plan) {
  return `批准生成 ${plan.planId}`;
}

export function recordApproval(plan, phrase, approvedAt = new Date()) {
  if (phrase !== expectedApprovalPhrase(plan)) throw new Error("APPROVAL_PHRASE_MISMATCH");
  return Object.freeze({
    type: "generation-approval",
    planId: plan.planId,
    planHash: plan.planHash,
    phrase,
    approvedAt: approvedAt.toISOString()
  });
}

export function isApprovalValid(plan, approval) {
  if (!plan || !approval || !hasValidAttemptLimits(plan)) return false;
  const expectedId = expectedPlanId(plan);
  if (typeof expectedId !== "string"
    || expectedId !== plan.planId
    || !isCanonicalIsoTimestamp(approval.approvedAt)) return false;
  let recomputed;
  try {
    recomputed = hashJson(canonicalPayload(plan));
  } catch {
    return false;
  }
  return recomputed === plan.planHash
    && approval.planId === plan.planId
    && approval.planHash === plan.planHash
    && approval.type === "generation-approval"
    && approval.phrase === expectedApprovalPhrase(plan);
}

export function isPlanCurrent(plan, bundle) {
  let current;
  try {
    current = computeGenerationScope(bundle, plan.shotIds);
  } catch (error) {
    if (error?.message === "PLANNED_SHOT_NOT_FOUND") return false;
    throw error;
  }
  return hashJson(current.shotIds) === hashJson(plan.shotIds)
    && hashJson(current.inputAssetIds) === hashJson(plan.inputAssetIds)
    && current.promptHash === plan.promptHash;
}

export function assertPaidAttemptWithinApproval({ plan, approval, bundle, paidAttemptsUsed }) {
  if (!Number.isSafeInteger(paidAttemptsUsed) || paidAttemptsUsed < 0) {
    throw new Error("PAID_ATTEMPT_COUNT_INVALID");
  }
  if (!isApprovalValid(plan, approval)) throw new Error("GENERATION_APPROVAL_INVALID");
  if (!isPlanCurrent(plan, bundle)) throw new Error("GENERATION_PLAN_STALE");
  const limit = plan.initialAttempts + plan.maxPaidRetries;
  if (paidAttemptsUsed >= limit) throw new Error("PAID_ATTEMPT_LIMIT_REACHED");
}

import { hashJson, stableStringify } from "./io.mjs";
import { STATES } from "./validate.mjs";

const EDITABLE_FIELDS = new Set([
  "beat", "durationSeconds", "assetRefs", "characterAssetIds", "requiredAssetStates",
  "firstFrame", "blocking", "shotSize", "optics", "camera", "actionTiming", "physics",
  "lighting", "performance", "audioEffects", "dialogue", "continuity", "localConstraints",
  "primaryActions", "referenceFrameImage", "direction", "referenceBindings"
]);

export function reviseShot({
  bundle,
  shotId,
  field,
  value,
  reason,
  invalidatedPlanId = null,
  now = new Date()
}) {
  if (!EDITABLE_FIELDS.has(field)) throw new Error("REVISION_FIELD_NOT_EDITABLE");
  if (typeof reason !== "string" || !reason.trim()) throw new Error("REVISION_REASON_REQUIRED");

  const index = bundle.shots.findIndex((shot) => shot.shotId === shotId);
  if (index < 0) throw new Error("SHOT_NOT_FOUND");

  // Missing and explicit null source fields both mean unset for revision comparison.
  const before = bundle.shots[index][field] ?? null;
  if (stableStringify(before) === stableStringify(value)) throw new Error("REVISION_HAS_NO_CHANGE");

  const next = structuredClone(bundle);
  const shot = next.shots[index];
  shot[field] = structuredClone(value);
  shot.imageGenerationPrompt = "";
  shot.videoMotionPrompt = "";
  shot.qaStatus = "draft";
  if (STATES.indexOf(next.project.state) > STATES.indexOf("SCENES_LOCKED")) {
    next.project.state = "SCENES_LOCKED";
  }

  return {
    bundle: next,
    event: {
      type: "shot-revision",
      shotId,
      field,
      reason: reason.trim(),
      beforeValueHash: hashJson(before),
      afterValueHash: hashJson(value),
      sourceVersion: bundle.shots[index].version,
      invalidatedPlanId,
      occurredAt: now.toISOString()
    }
  };
}

import { validateProduction } from "./validate.mjs";
import { directionActing, directionSnapshot, directionTimeline } from "./direction.mjs";
import { resolveShotReferences } from "./reference-media.mjs";
import { compileDialogue } from "./voice-profiles.mjs";

const lines = (...values) => values.flat().filter((value) => value != null && value !== "");

const block = (title, values) => {
  const body = lines(values);
  return body.length ? `${title}\n${body.join("\n")}` : null;
};

const combine = (...values) => lines(values).join("；");
const labeled = (label, value) => value == null || value === "" ? null : `${label}${value}`;
const joinedLabel = (label, values) => values == null || values.length === 0 ? null : `${label}${values.join("；")}`;

function activeAssets(shot, assets) {
  const byId = new Map(assets.map((asset) => [asset.assetId, asset]));
  return shot.assetRefs.map((assetId) => byId.get(assetId)).filter(Boolean);
}

function renderSnapshots(snapshots) {
  return snapshots.map((snapshot) => {
    const values = Object.entries(snapshot?.values || {}).map(([key, value]) => `${key}=${value}`).join("；");
    return `${snapshot.assetId}{${values}}`;
  }).join("；");
}

function renderActing(acting) {
  return acting.map((actor) => `${actor.assetId}：意图=${actor.intention}；障碍=${actor.obstacle}；策略=${actor.tactic}；行为=${actor.behavior}；起始情绪=${actor.startEmotion}；结束情绪=${actor.endEmotion}；凝视目标=${actor.gazeTarget}；潜台词=${actor.subtext}；内在意图/潜台词仅指导表演，不说出口`);
}

function renderTimeline(timeline) {
  return timeline.map((segment) => `${segment.startSeconds}-${segment.endSeconds}秒：${segment.action}`);
}

function referenceManifest(shot, assets, imageOnly = false) {
  return resolveShotReferences({ shot, assets })
    .filter(ref => !imageOnly || ref.mediaType === "image")
    .map(ref => `${ref.assetId}: ${ref.referenceId} v${ref.version}；用途=${ref.purpose}；类型=${ref.mediaType}；本地文件=${ref.file.path}；SHA-256=${ref.file.sha256}`);
}

export function compileImagePrompt({ shot, scene, assets, includeLocalReferences = true }) {
  const active = activeAssets(shot, assets);
  const entry = directionSnapshot(shot.direction, "entry");
  const continuity = entry.length
    ? `；首帧连续性：${renderSnapshots(entry)}`
    : "";
  return lines(
    `当前主体：${active.map((asset) => `${asset.name}（${asset.descriptor}；状态：${asset.state}）`).join("；")}`,
    includeLocalReferences ? block("本地参考绑定（尚未上传或映射为模型附件）", referenceManifest(shot, assets, true)) : null,
    `第一帧可见结果：${shot.firstFrame}`,
    `地点和 GEO：${scene.timeWeather}；地标：${scene.landmarks.join("；")}；画面方向：${scene.screenDirection}；主体距离：${scene.subjectDistances.join("；")}；摄影机区域：${scene.cameraZone}；轴线：${scene.axisRule}`,
    `景别/摄影结果：${shot.shotSize}；${shot.optics}`,
    `灯光：${shot.lighting}；场景主光：${scene.keyLight}`,
    `材质/色板：${scene.palette}`,
    `连续性：${scene.continuityBaseline}；${shot.continuity}${continuity}`,
    `局部约束：${shot.localConstraints.join("；")}`
  ).join("\n");
}

export function compileVideoPrompt({ shot, scene, assets, voiceProfiles = [], includeLocalReferences = true }) {
  const active = activeAssets(shot, assets);
  const hasDirectionTimeline = shot.direction && Object.prototype.hasOwnProperty.call(shot.direction, "timeline");
  const timing = hasDirectionTimeline ? renderTimeline(directionTimeline(shot.direction)) : shot.actionTiming;
  const acting = shot.performance ? [shot.performance, ...renderActing(directionActing(shot.direction))] : renderActing(directionActing(shot.direction));
  const directionContinuity = shot.direction ? [
    `ENTRY ${renderSnapshots(directionSnapshot(shot.direction, "entry"))}`,
    `EXIT ${renderSnapshots(directionSnapshot(shot.direction, "exit"))}`,
    shot.direction.continuity?.resetReason ? `RESET REASON ${shot.direction.continuity.resetReason}` : null
  ] : [];
  return lines(
    block("SCENE CONTEXT", [combine(scene.timeWeather, scene.continuityBaseline)]),
    block("ACTIVE REFERENCES", active.map((asset) => `${asset.assetId}: ${asset.name}；${asset.descriptor}；状态=${asset.state}`)),
    includeLocalReferences ? block("LOCAL REFERENCE BINDINGS（尚未上传或映射为模型附件）", referenceManifest(shot, assets)) : null,
    block("LOCATION MAP", [
      joinedLabel("地标=", scene.landmarks),
      labeled("画面方向=", scene.screenDirection),
      joinedLabel("主体距离=", scene.subjectDistances),
      labeled("轴线=", scene.axisRule),
      labeled("摄影机区域=", scene.cameraZone)
    ]),
    block("FIRST FRAME AND SPATIAL BLOCKING", [shot.firstFrame, shot.blocking, labeled("连续性=", shot.continuity)]),
    block("OPTICS", [combine(shot.shotSize, shot.optics)]),
    block("CAMERA", [shot.camera]),
    block("ACTION TIMING", timing),
    block("PERFORMANCE", acting),
    block("DIRECTION CONTINUITY", directionContinuity),
    block("PHYSICS", [shot.physics]),
    block("LIGHTING", [combine(shot.lighting, labeled("场景主光=", scene.keyLight), labeled("色板=", scene.palette))]),
    block("AUDIO", [shot.audioEffects, ...compileDialogue({shot, assets, voiceProfiles})]),
    block("POSITIVE CONSTRAINTS", shot.localConstraints)
  ).join("\n\n");
}

export function compileShots(bundle) {
  const validation = validateProduction(bundle);
  if (validation.errors.length) {
    const error = new Error("VALIDATION_FAILED");
    error.code = "VALIDATION_FAILED";
    error.issues = validation.errors;
    throw error;
  }
  const scenes = new Map(bundle.scenes.map((scene) => [scene.sceneId, scene]));
  let anyChanged = false;
  const shots = bundle.shots.map((shot) => {
    const imageGenerationPrompt = compileImagePrompt({ shot, scene: scenes.get(shot.sceneId), assets: bundle.assets });
    const videoMotionPrompt = compileVideoPrompt({ shot, scene: scenes.get(shot.sceneId), assets: bundle.assets, voiceProfiles: bundle.project.voiceProfiles });
    const changed = imageGenerationPrompt !== shot.imageGenerationPrompt || videoMotionPrompt !== shot.videoMotionPrompt;
    anyChanged ||= changed;
    return {
      ...structuredClone(shot),
      imageGenerationPrompt,
      videoMotionPrompt,
      version: changed ? shot.version + 1 : shot.version,
      qaStatus: "validated"
    };
  });
  const result = { ...structuredClone(bundle), shots };
  if (anyChanged || (result.project.state === "SCENES_LOCKED" && result.shots.length > 0)) result.project.state = "SHOTS_VALIDATED";
  return result;
}

import { validateShotDirection } from "./direction.mjs";
import { validateReferenceMedia } from "./reference-media.mjs";
import { validateVoiceProfiles } from "./voice-profiles.mjs";

export const STATES = [
  "DRAFT", "BRIEF_APPROVED", "ASSETS_LOCKED", "SCENES_LOCKED",
  "SHOTS_VALIDATED", "LIBTV_SYNCED", "ANCHOR_PLAN_APPROVED", "ANCHORS_APPROVED",
  "VIDEO_PLAN_APPROVED", "GENERATED", "QA_PASSED"
];

const normalizeAssetName = (name) => String(name || "").trim().toLocaleLowerCase("zh-CN");
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const TYPE_LABELS = {
  string: "字符串", number: "有限数值", boolean: "布尔值", array: "数组",
  stringArray: "字符串数组", record: "对象", nullableString: "字符串或 null",
  positiveInteger: "正整数", nonnegativeInteger: "非负整数"
};

function matchesType(value, type) {
  if (type === "string") return typeof value === "string";
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "array" || type === "stringArray") return Array.isArray(value);
  if (type === "record") return isRecord(value);
  if (type === "positiveInteger") return Number.isSafeInteger(value) && value > 0;
  if (type === "nonnegativeInteger") return Number.isSafeInteger(value) && value >= 0;
  if (type === "nullableString") return value === null || typeof value === "string";
  return true;
}

export function validateProduction(bundle) {
  const errors = [];
  const warnings = [];
  const emit = (target, code, path, message) => target.push({
    level: target === errors ? "error" : "warning", code, path, message
  });
  const emitType = (path, expected) => emit(errors, "INVALID_FIELD_TYPE", path, `${path} 必须是${TYPE_LABELS[expected] || expected}`);
  const checkField = (record, field, path, type, missingCode, missingMessage) => {
    const value = record[field];
    if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) {
      emit(errors, missingCode, path, missingMessage);
      return false;
    }
    if (!matchesType(value, type)) {
      emitType(path, type === "positiveInteger" ? "正整数" : type === "nonnegativeInteger" ? "非负整数" : type);
      return false;
    }
    if (type === "stringArray") {
      const badIndex = value.findIndex((item) => typeof item !== "string");
      if (badIndex >= 0) emitType(`${path}[${badIndex}]`, "字符串");
    }
    return true;
  };
  const checkOptional = (record, field, path, type) => {
    if (record[field] === undefined) return true;
    if (!matchesType(record[field], type)) {
      emitType(path, type === "nonnegativeInteger" ? "非负整数" : type);
      return false;
    }
    if (type === "stringArray") {
      const badIndex = record[field].findIndex((item) => typeof item !== "string");
      if (badIndex >= 0) emitType(`${path}[${badIndex}]`, "字符串");
    }
    return true;
  };
  const checkRecord = (value, path) => {
    if (!isRecord(value)) {
      emit(errors, "INVALID_RECORD", path, `${path} 必须是对象记录`);
      return false;
    }
    return true;
  };

  if (!isRecord(bundle)) {
    emit(errors, "INVALID_BUNDLE", "bundle", "生产包必须是对象记录");
    return { errors, warnings };
  }

  const project = isRecord(bundle.project) ? bundle.project : null;
  const assets = Array.isArray(bundle.assets) ? bundle.assets : null;
  const scenes = Array.isArray(bundle.scenes) ? bundle.scenes : null;
  const shots = Array.isArray(bundle.shots) ? bundle.shots : null;
  if (!project) emit(errors, "INVALID_RECORD", "project", "project 必须是对象记录");
  if (!assets) emit(errors, "INVALID_CONTAINER", "assets", "assets 必须是数组");
  if (!scenes) emit(errors, "INVALID_CONTAINER", "scenes", "scenes 必须是数组");
  if (!shots) emit(errors, "INVALID_CONTAINER", "shots", "shots 必须是数组");

  let stateIndex = -1;
  if (project) {
    if (project.schemaVersion == null) {
      emit(errors, "MISSING_PROJECT_FIELD", "project.schemaVersion", "项目字段 schemaVersion 不能为空");
    } else if (!matchesType(project.schemaVersion, "positiveInteger")) {
      emit(errors, "INVALID_SCHEMA_VERSION", "project.schemaVersion", "schemaVersion 必须是正整数");
    }
    if (project.brief == null) {
      emit(errors, "MISSING_PROJECT_FIELD", "project.brief", "项目字段 brief 不能为空");
    } else {
      checkRecord(project.brief, "project.brief");
    }
    if (typeof project.state !== "string") emitType("project.state", "字符串");
    stateIndex = STATES.indexOf(project.state);
    if (typeof project.state === "string" && !STATES.includes(project.state)) {
      emit(errors, "UNKNOWN_STATE", "project.state", "未知生产状态");
    }
    if (typeof project.title !== "string") {
      emitType("project.title", "字符串");
    } else if (!project.title.trim()) {
      emit(errors, "MISSING_BRIEF_FIELD", "project.title", "项目标题不能为空");
    }
    const brief = isRecord(project.brief) ? project.brief : null;
    if (brief) {
      if (brief.approved == null) emit(errors, "MISSING_BRIEF_FIELD", "project.brief.approved", "创意简报批准状态不能为空");
      else if (!matchesType(brief.approved, "boolean")) emitType("project.brief.approved", "boolean");
      if (brief.approved === false) emit(errors, "BRIEF_NOT_APPROVED", "project.brief.approved", "创意简报尚未批准");
      const briefFields = [
        ["premise", "string"], ["genre", "string"], ["targetDurationSeconds", "number"],
        ["audience", "string"], ["aspectRatio", "string"], ["narrativeTone", "string"],
        ["visualRules", "stringArray"], ["soundRules", "stringArray"], ["commercial", "boolean"]
      ];
      for (const [field, type] of briefFields) {
        checkField(brief, field, `project.brief.${field}`, type, "MISSING_BRIEF_FIELD", `Brief 字段 ${field} 不能为空`);
      }
    }
  }

  const assetIds = new Set();
  const assetNames = new Set();
  const assetsById = new Map();
  if (assets) assets.forEach((asset, index) => {
    const path = `assets[${index}]`;
    if (!checkRecord(asset, path)) return;
    const requiredFields = [
      ["assetId", "string"], ["kind", "string"], ["name", "string"], ["descriptor", "string"],
      ["state", "string"], ["referenceRoles", "stringArray"], ["rightsStatus", "string"], ["locked", "boolean"]
    ];
    for (const [field, type] of requiredFields) {
      checkField(asset, field, `${path}.${field}`, type, "MISSING_ASSET_FIELD", `资产字段 ${field} 不能为空`);
    }
    checkOptional(asset, "referenceImageUrl", `${path}.referenceImageUrl`, "nullableString");
    if (typeof asset.assetId === "string") {
      if (assetIds.has(asset.assetId)) emit(errors, "DUPLICATE_ASSET_ID", `${path}.assetId`, "资产 ID 重复");
      assetIds.add(asset.assetId);
      assetsById.set(asset.assetId, asset);
    }
    if (typeof asset.kind === "string" && typeof asset.name === "string" && typeof asset.state === "string") {
      const normalizedName = JSON.stringify([asset.kind, normalizeAssetName(asset.name), asset.state]);
      if (assetNames.has(normalizedName)) emit(errors, "AMBIGUOUS_ASSET_NAME", `${path}.name`, "同类型、同名称、同状态的资产版本重复");
      assetNames.add(normalizedName);
    }
    if (asset.locked === false) emit(errors, "ASSET_NOT_LOCKED", `${path}.locked`, "资产尚未锁定");
    if (project?.brief?.commercial === true && asset.rightsStatus === "unknown") {
      emit(errors, "UNKNOWN_COMMERCIAL_RIGHTS", `${path}.rightsStatus`, "商业项目要求明确的素材权利状态");
    }
    const hasDeclaredIdentityImage = Array.isArray(asset.referenceMedia) && asset.referenceMedia.some(ref =>
      ref?.mediaType === "image" && Array.isArray(ref.roles) && ref.roles.includes("identity") && typeof ref.file?.path === "string");
    if (asset.kind === "character" && !asset.referenceImageUrl && !hasDeclaredIdentityImage) {
      emit(warnings, "IDENTITY_REFERENCE_MISSING", `${path}.referenceImageUrl`, "角色尚无身份参考图");
    }
  });

  const sceneIds = new Set();
  const scenesById = new Map();
  const requiredSceneFields = [
    ["sceneId", "string"], ["locationAssetId", "string"], ["timeWeather", "string"], ["landmarks", "stringArray"],
    ["screenDirection", "string"], ["subjectDistances", "stringArray"], ["axisRule", "string"], ["cameraZone", "string"],
    ["keyLight", "string"], ["palette", "string"], ["continuityBaseline", "string"], ["locked", "boolean"]
  ];
  if (scenes) scenes.forEach((scene, index) => {
    const path = `scenes[${index}]`;
    if (!checkRecord(scene, path)) return;
    for (const [field, type] of requiredSceneFields) {
      checkField(scene, field, `${path}.${field}`, type, "MISSING_SCENE_FIELD", `场景字段 ${field} 不能为空`);
    }
    if (typeof scene.sceneId === "string") {
      if (sceneIds.has(scene.sceneId)) emit(errors, "DUPLICATE_SCENE_ID", `${path}.sceneId`, "场景 ID 重复");
      sceneIds.add(scene.sceneId);
      scenesById.set(scene.sceneId, scene);
    }
    const location = assetsById.get(scene.locationAssetId);
    if (!location || location.kind !== "location") emit(errors, "MISSING_ASSET_REF", `${path}.locationAssetId`, "场景地点资产不存在或类型错误");
    if (scene.locked === false) emit(errors, "SCENE_NOT_LOCKED", `${path}.locked`, "场景尚未锁定");
  });

  if (Array.isArray(shots) && shots.length === 0 && stateIndex >= STATES.indexOf("SCENES_LOCKED")) {
    emit(errors, "SHOTS_REQUIRED", "shots", "场景锁定后至少需要一个镜头");
  }

  const shotIds = new Set();
  const contextLeak = /同上一镜|继续上一镜|如上|此前|前述/;
  const requiredShotFields = [
    ["shotId", "string"], ["sceneId", "string"], ["beat", "string"], ["durationSeconds", "number"],
    ["assetRefs", "stringArray"], ["firstFrame", "string"], ["blocking", "string"], ["shotSize", "string"],
    ["optics", "string"], ["camera", "string"], ["actionTiming", "stringArray"], ["physics", "string"],
    ["lighting", "string"], ["performance", "string"], ["audioEffects", "string"], ["continuity", "string"],
    ["localConstraints", "stringArray"], ["version", "nonnegativeInteger"]
  ];
  if (shots) shots.forEach((shot, index) => {
    const path = `shots[${index}]`;
    if (!checkRecord(shot, path)) return;
    if (typeof shot.shotId === "string") {
      if (shotIds.has(shot.shotId)) emit(errors, "DUPLICATE_SHOT_ID", `${path}.shotId`, "镜头 ID 重复");
      shotIds.add(shot.shotId);
    }
    for (const [field, type] of requiredShotFields) {
      checkField(shot, field, `${path}.${field}`, type, "MISSING_SHOT_FIELD", `镜头字段 ${field} 不能为空`);
    }
    for (const [field, type] of [
      ["characterAssetIds", "stringArray"], ["primaryActions", "stringArray"], ["dialogue", "array"],
      ["requiredAssetStates", "record"], ["referenceFrameImage", "nullableString"], ["imageGenerationPrompt", "string"],
      ["videoMotionPrompt", "string"], ["qaStatus", "string"]
    ]) {
      if (field === "requiredAssetStates" && shot[field] === null) continue;
      checkOptional(shot, field, `${path}.${field}`, type);
    }
    if (typeof shot.sceneId === "string" && !scenesById.has(shot.sceneId)) emit(errors, "MISSING_SCENE", `${path}.sceneId`, "镜头引用的场景不存在");
    if (Array.isArray(shot.assetRefs)) {
      for (const [refIndex, assetId] of shot.assetRefs.entries()) {
        if (typeof assetId === "string" && !assetsById.has(assetId)) emit(errors, "MISSING_ASSET_REF", `${path}.assetRefs[${refIndex}]`, "镜头引用的资产不存在");
      }
    }
    const activeNames = Array.isArray(shot.assetRefs)
      ? [...new Set(shot.assetRefs)].map((assetId) => {
        const name = assetsById.get(assetId)?.name;
        return typeof name === "string" ? normalizeAssetName(name) : "";
      }).filter(Boolean)
      : [];
    if (new Set(activeNames).size !== activeNames.length) emit(errors, "AMBIGUOUS_ASSET_NAME", `${path}.assetRefs`, "同一镜头引用了同名资产版本，提示词主体会产生歧义");
    if (isRecord(shot.requiredAssetStates)) {
      for (const [assetId, requiredState] of Object.entries(shot.requiredAssetStates)) {
        if (typeof requiredState !== "string") emitType(`${path}.requiredAssetStates.${assetId}`, "字符串");
        else if (assetsById.get(assetId)?.state !== requiredState) emit(errors, "ASSET_STATE_MISMATCH", `${path}.requiredAssetStates.${assetId}`, "镜头要求的资产状态与引用版本不一致");
      }
    }
    if (Array.isArray(shot.characterAssetIds)) {
      for (const [characterIndex, assetId] of shot.characterAssetIds.entries()) {
        const character = assetsById.get(assetId);
        if (!character || character.kind !== "character" || !(Array.isArray(shot.assetRefs) && shot.assetRefs.includes(assetId))) {
          emit(errors, "INVALID_CHARACTER_REF", `${path}.characterAssetIds[${characterIndex}]`, "镜头角色必须是当前 assetRefs 中的角色资产");
        }
      }
    }
    if (shot.durationSeconds != null && shot.durationSeconds !== ""
      && (typeof shot.durationSeconds !== "number" || !Number.isFinite(shot.durationSeconds)
        || shot.durationSeconds < 1 || shot.durationSeconds > 15)) {
      emit(errors, "INVALID_SHOT_DURATION", `${path}.durationSeconds`, "LibTV 单镜时长必须为 1–15 秒");
    }
    if (Array.isArray(shot.dialogue)) {
      const characterAssetIds = shot.characterAssetIds === undefined
        ? []
        : Array.isArray(shot.characterAssetIds) ? shot.characterAssetIds : null;
      for (const [dialogueIndex, line] of shot.dialogue.entries()) {
        const dialoguePath = `${path}.dialogue[${dialogueIndex}]`;
        if (!checkRecord(line, dialoguePath)) continue;
        for (const field of ["speakerAssetId", "text", "delivery"]) {
          checkField(line, field, `${dialoguePath}.${field}`, "string", "MISSING_SHOT_FIELD", `对白字段 ${field} 不能为空`);
        }
        if (typeof line.speakerAssetId === "string" && characterAssetIds && !characterAssetIds.includes(line.speakerAssetId)) {
          emit(errors, "DIALOGUE_SPEAKER_NOT_PRESENT", dialoguePath, "说话角色未出现在镜头角色列表");
        }
      }
    }
    const context = [shot.firstFrame, shot.blocking, shot.continuity].filter((value) => typeof value === "string").join("\n");
    if (contextLeak.test(context)) emit(errors, "CONTEXT_LEAK", path, "密封镜头包含依赖上一镜的语言");
    if (shot.primaryActions === undefined) {
      emit(errors, "MISSING_SHOT_FIELD", `${path}.primaryActions`, "镜头必须包含一个主要动作");
    } else if (Array.isArray(shot.primaryActions)) {
      if (!shot.primaryActions.length) emit(errors, "MISSING_SHOT_FIELD", `${path}.primaryActions`, "镜头必须包含一个主要动作");
      if (shot.primaryActions.length > 1) emit(warnings, "MULTIPLE_PRIMARY_ACTIONS", `${path}.primaryActions`, "单镜头包含多个主要动作");
    }
    if (stateIndex >= STATES.indexOf("ANCHORS_APPROVED") && !shot.referenceFrameImage) {
      emit(errors, "ANCHOR_REFERENCE_MISSING", `${path}.referenceFrameImage`, "锚点批准后的视频镜头必须绑定参考帧");
    }
    const prompt = `${typeof shot.imageGenerationPrompt === "string" ? shot.imageGenerationPrompt : ""}\n${typeof shot.videoMotionPrompt === "string" ? shot.videoMotionPrompt : ""}`;
    if (prompt.length > 4000) emit(warnings, "PROMPT_TOO_DENSE", path, "提示词可能过密");
    if (/附近|差不多|适当位置|某处/.test(`${typeof shot.firstFrame === "string" ? shot.firstFrame : ""}\n${typeof shot.blocking === "string" ? shot.blocking : ""}`)) {
      emit(warnings, "VAGUE_SPATIAL_LANGUAGE", path, "空间描述含糊");
    }
    if ((prompt.match(/不要|不应|禁止|避免/g) || []).length > 8) emit(warnings, "NEGATIVE_PROMPT_DENSITY", path, "负向约束过密");
    if (typeof shot.optics === "string" && /\b(?:18|24|35|50|85)mm\b/i.test(shot.optics)) emit(warnings, "UNVERIFIED_CAMERA_CLAIM", `${path}.optics`, "物理焦距声明需要传感器依据");
    const directionIssues = validateShotDirection({
      direction: shot.direction,
      shot,
      shots,
      assets: assets || [],
      shotIndex: index,
      path: `${path}.direction`
    });
    errors.push(...directionIssues.errors);
    warnings.push(...directionIssues.warnings);
  });
  for (const extra of [validateReferenceMedia(bundle), validateVoiceProfiles(bundle)]) {
    errors.push(...extra.errors);
    warnings.push(...extra.warnings);
  }
  return { errors, warnings };
}

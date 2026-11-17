import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, win32 } from "node:path";

const MEDIA_TYPES = new Set(["image", "video", "audio"]);
const SAFE_HASH = /^[a-f0-9]{64}$/;
const PURPOSE_RULES = new Map([
  ["identity", { kinds: new Set(["character"]), mediaTypes: new Set(["image", "video"]) }],
  ["wardrobe", { kinds: new Set(["character"]), mediaTypes: new Set(["image", "video"]) }],
  ["space", { kinds: new Set(["location"]), mediaTypes: new Set(["image", "video"]) }],
  ["lighting", { kinds: new Set(["location"]), mediaTypes: new Set(["image", "video"]) }],
  ["style", { kinds: new Set(["character", "location", "prop"]), mediaTypes: new Set(["image", "video"]) }],
  ["shape", { kinds: new Set(["prop"]), mediaTypes: new Set(["image", "video"]) }],
  ["material", { kinds: new Set(["prop", "location"]), mediaTypes: new Set(["image", "video"]) }],
  ["state", { kinds: new Set(["character", "location", "prop"]), mediaTypes: new Set(["image", "video"]) }],
  ["voice", { kinds: new Set(["character"]), mediaTypes: new Set(["audio"]) }],
]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

function emit(result, level, code, path, message) {
  result[level].push({ level: level === "errors" ? "error" : "warning", code, path, message });
}

function referencePath(assetIndex, referenceIndex) {
  return `assets[${assetIndex}].referenceMedia[${referenceIndex}]`;
}

function bindingPath(shotIndex, bindingIndex) {
  return `shots[${shotIndex}].referenceBindings[${bindingIndex}]`;
}

function getReferences(asset) {
  return Array.isArray(asset?.referenceMedia) ? asset.referenceMedia : [];
}

function indexReferences(bundle, result) {
  const byAsset = new Map();
  const byKey = new Map();
  const byId = new Map();
  const assets = Array.isArray(bundle?.assets) ? bundle.assets : [];
  assets.forEach((asset, assetIndex) => {
    if (!isRecord(asset)) return;
    const assetId = asset.assetId;
    const refs = asset.referenceMedia;
    if (refs === undefined) return;
    const assetPath = `assets[${assetIndex}].referenceMedia`;
    if (!Array.isArray(refs)) {
      emit(result, "errors", "INVALID_REFERENCE_MEDIA", assetPath, "referenceMedia 必须是数组");
      return;
    }
    const local = new Map();
    refs.forEach((reference, referenceIndex) => {
      const path = referencePath(assetIndex, referenceIndex);
      if (!isRecord(reference)) {
        emit(result, "errors", "INVALID_REFERENCE_MEDIA_RECORD", path, "参考素材必须是对象记录");
        return;
      }
      const { referenceId, version, mediaType, file, roles } = reference;
      let valid = true;
      if (!nonEmptyString(referenceId)) {
        emit(result, "errors", "INVALID_REFERENCE_ID", `${path}.referenceId`, "referenceId 必须是非空字符串");
        valid = false;
      }
      if (!positiveInteger(version)) {
        emit(result, "errors", "INVALID_REFERENCE_VERSION", `${path}.version`, "version 必须是正整数");
        valid = false;
      }
      if (!MEDIA_TYPES.has(mediaType)) {
        emit(result, "errors", "INVALID_REFERENCE_MEDIA_TYPE", `${path}.mediaType`, "mediaType 必须是 image、video 或 audio");
        valid = false;
      }
      if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !nonEmptyString(role))) {
        emit(result, "errors", "INVALID_REFERENCE_ROLES", `${path}.roles`, "roles 必须是非空字符串数组");
        valid = false;
      }
      if (!isRecord(file) || !nonEmptyString(file.path)
        || typeof file.sha256 !== "string" || !SAFE_HASH.test(file.sha256)) {
        emit(result, "errors", "INVALID_REFERENCE_FILE", `${path}.file`, "file 必须包含相对 path 和 64 位小写 SHA-256");
        valid = false;
      }
      if (isRecord(file) && nonEmptyString(file.path) && unsafeRelativePath(file.path)) {
        emit(result, "errors", "INVALID_REFERENCE_FILE_PATH", `${path}.file.path`, "参考文件路径必须是无空白、无 NUL、无 ADS 冒号的安全相对路径");
        valid = false;
      }
      if (Array.isArray(roles)) {
        roles.forEach((role, roleIndex) => {
          const rule = PURPOSE_RULES.get(role);
          if (!rule) {
            emit(result, "errors", "UNKNOWN_REFERENCE_PURPOSE", `${path}.roles[${roleIndex}]`, "参考素材用途不在已知用途目录中");
          } else if (!rule.kinds.has(asset.kind) || !rule.mediaTypes.has(mediaType)) {
            emit(result, "errors", "REFERENCE_MEDIA_TYPE_MISMATCH", `${path}.roles[${roleIndex}]`, "参考素材用途与资产类型或媒体类型不匹配");
          }
        });
      }
      const key = `${referenceId}\u0000${version}`;
      if (nonEmptyString(referenceId) && positiveInteger(version) && local.has(key)) {
        emit(result, "errors", "DUPLICATE_REFERENCE_VERSION", `${path}.version`, "同一资产的 referenceId/version 重复");
      }
      if (nonEmptyString(referenceId) && positiveInteger(version) && !local.has(key)) local.set(key, { assetId, reference, assetIndex, referenceIndex });
      if (valid) {
        if (byId.has(referenceId) && byId.get(referenceId).assetId !== assetId) {
          emit(result, "errors", "REFERENCE_ID_MULTI_ASSET", `${path}.referenceId`, "同一 referenceId 只能属于一个 assetId");
        } else if (!byId.has(referenceId)) {
          byId.set(referenceId, { assetId, reference });
        }
        byKey.set(`${assetId}\u0000${key}`, { assetId, reference, assetIndex, referenceIndex });
      }
    });
    byAsset.set(assetId, local);
  });
  return { byAsset, byKey, byId };
}

function inspectBindingShape(binding, path, result) {
  if (!isRecord(binding)) {
    emit(result, "errors", "INVALID_REFERENCE_BINDING", path, "reference binding 必须是对象记录");
    return false;
  }
  let valid = true;
  if (!nonEmptyString(binding.assetId)) {
    emit(result, "errors", "INVALID_REFERENCE_BINDING", `${path}.assetId`, "assetId 必须是非空字符串");
    valid = false;
  }
  if (!nonEmptyString(binding.referenceId)) {
    emit(result, "errors", "INVALID_REFERENCE_BINDING", `${path}.referenceId`, "referenceId 必须是非空字符串");
    valid = false;
  }
  if (!positiveInteger(binding.version)) {
    emit(result, "errors", "INVALID_REFERENCE_BINDING", `${path}.version`, "version 必须是正整数");
    valid = false;
  }
  if (!nonEmptyString(binding.purpose)) {
    emit(result, "errors", "INVALID_REFERENCE_BINDING", `${path}.purpose`, "purpose 必须是非空字符串");
    valid = false;
  }
  return valid;
}

export function validateReferenceMedia(bundle) {
  const result = { errors: [], warnings: [] };
  if (!isRecord(bundle)) {
    emit(result, "errors", "INVALID_BUNDLE", "bundle", "生产包必须是对象记录");
    return result;
  }
  const assets = Array.isArray(bundle.assets) ? bundle.assets : [];
  const shots = Array.isArray(bundle.shots) ? bundle.shots : [];
  const scenes = Array.isArray(bundle.scenes) ? bundle.scenes : [];
  const assetsById = new Map(assets.filter(isRecord).map((asset) => [asset.assetId, asset]));
  const scenesById = new Map(scenes.filter(isRecord).map((scene) => [scene.sceneId, scene]));
  const index = indexReferences(bundle, result);

  shots.forEach((shot, shotIndex) => {
    if (!isRecord(shot)) return;
    const path = `shots[${shotIndex}]`;
    const shotAssets = Array.isArray(shot.assetRefs) ? shot.assetRefs.filter(nonEmptyString) : [];
    if (shot.referenceBindings === undefined) {
      if (shotAssets.length) emit(result, "warnings", "REFERENCE_BINDINGS_MISSING", `${path}.referenceBindings`, "旧包未启用参考素材绑定，不能声称镜头已绑定参考素材");
      return;
    }
    if (!Array.isArray(shot.referenceBindings)) {
      emit(result, "errors", "INVALID_REFERENCE_BINDINGS", `${path}.referenceBindings`, "referenceBindings 必须是数组");
      return;
    }
    const scene = scenesById.get(shot.sceneId);
    const seen = new Set();
    const boundAssetIds = new Set();
    shot.referenceBindings.forEach((binding, bindingIndex) => {
      const bindingPathValue = bindingPath(shotIndex, bindingIndex);
      if (!inspectBindingShape(binding, bindingPathValue, result)) return;
      const key = `${binding.assetId}\u0000${binding.referenceId}\u0000${binding.version}\u0000${binding.purpose}`;
      if (seen.has(key)) emit(result, "errors", "DUPLICATE_REFERENCE_BINDING", bindingPathValue, "完全相同的参考素材绑定重复");
      seen.add(key);
      const asset = assetsById.get(binding.assetId);
      if (!asset || !shotAssets.includes(binding.assetId)) {
        emit(result, "errors", "REFERENCE_ASSET_NOT_IN_SHOT", `${bindingPathValue}.assetId`, "绑定资产必须存在且属于当前镜头 assetRefs");
        return;
      }
      boundAssetIds.add(binding.assetId);
      if (asset.kind === "location" && scene && scene.locationAssetId !== binding.assetId) {
        emit(result, "errors", "LOCATION_REFERENCE_ASSET_MISMATCH", `${bindingPathValue}.assetId`, "地点参考绑定资产必须等于当前场景 locationAssetId");
      }
      const reference = index.byKey.get(`${binding.assetId}\u0000${binding.referenceId}\u0000${binding.version}`)?.reference;
      if (!reference) {
        emit(result, "errors", "REFERENCE_NOT_FOUND", `${bindingPathValue}.referenceId`, "绑定必须指向资产上存在的精确 referenceId/version");
        return;
      }
      if (!Array.isArray(asset.referenceRoles) || !asset.referenceRoles.includes(binding.purpose)
        || !Array.isArray(reference.roles) || !reference.roles.includes(binding.purpose)) {
        emit(result, "errors", "REFERENCE_PURPOSE_NOT_ALLOWED", `${bindingPathValue}.purpose`, "用途必须同时属于参考素材 roles 和资产 referenceRoles");
      }
      const rule = PURPOSE_RULES.get(binding.purpose);
      if (rule && (!rule.kinds.has(asset.kind) || !rule.mediaTypes.has(reference.mediaType))) {
        emit(result, "errors", "REFERENCE_MEDIA_TYPE_MISMATCH", `${bindingPathValue}.purpose`, "用途与资产类型或参考素材媒体类型不匹配");
      }
    });
    for (const assetId of new Set(shotAssets)) {
      if (!boundAssetIds.has(assetId)) emit(result, "errors", "SHOT_ASSET_REFERENCE_MISSING", `${path}.referenceBindings`, "启用绑定后，镜头内每个 assetRef 都必须至少有一条参考素材绑定");
    }
  });
  return result;
}

export function resolveShotReferences({ shot, assets } = {}) {
  if (!isRecord(shot) || !Array.isArray(shot.referenceBindings) || !Array.isArray(assets)) return [];
  const byAsset = new Map(assets.filter(isRecord).map((asset) => [asset.assetId, asset]));
  return shot.referenceBindings.flatMap((binding) => {
    if (!isRecord(binding) || !nonEmptyString(binding.assetId) || !nonEmptyString(binding.referenceId) || !positiveInteger(binding.version) || !nonEmptyString(binding.purpose)) return [];
    const asset = byAsset.get(binding.assetId);
    const reference = getReferences(asset).find((candidate) => isRecord(candidate)
      && candidate.referenceId === binding.referenceId && candidate.version === binding.version);
    if (!reference) return [];
    return [{
      assetId: binding.assetId,
      referenceId: binding.referenceId,
      version: binding.version,
      purpose: binding.purpose,
      mediaType: reference.mediaType,
      file: structuredClone(reference.file),
    }];
  });
}

function unsafeRelativePath(value) {
  if (!nonEmptyString(value)) return true;
  if (value !== value.trim() || value.includes("\u0000") || value.includes(":")) return true;
  const text = value;
  if (isAbsolute(text) || win32.isAbsolute(text) || /^[a-zA-Z]:/.test(text) || /^\\\\/.test(text)) return true;
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(text)) return true;
  return text.split(/[\\/]+/).includes("..");
}

function packageRoot(bundle) {
  const value = bundle?.dir ?? bundle?.productionDir ?? bundle?.root;
  return nonEmptyString(value) ? resolve(value) : null;
}

async function hashFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function verifyOneFile(root, declaration, path, result) {
  if (!isRecord(declaration) || !nonEmptyString(declaration.path) || !SAFE_HASH.test(declaration.sha256 || "")) {
    emit(result, "errors", "REFERENCE_FILE_INVALID_DECLARATION", path, "文件声明格式无效");
    return null;
  }
  if (unsafeRelativePath(declaration.path)) {
    emit(result, "errors", "REFERENCE_FILE_UNSAFE_PATH", `${path}.path`, "参考文件路径必须是生产包内相对路径，禁止绝对路径、URL 和 ..");
    return null;
  }
  let rootReal;
  try {
    rootReal = await realpath(root);
  } catch {
    emit(result, "errors", "REFERENCE_FILE_PACKAGE_ROOT_MISSING", "bundle.dir", "生产包目录不存在或无法解析");
    return null;
  }
  const lexical = resolve(root, declaration.path);
  let actual;
  try {
    actual = await realpath(lexical);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") emit(result, "errors", "REFERENCE_FILE_MISSING", `${path}.path`, "参考文件不存在");
    else emit(result, "errors", "REFERENCE_FILE_UNREADABLE", `${path}.path`, "参考文件无法解析");
    return null;
  }
  const outside = relative(rootReal, actual);
  if (outside === ".." || isAbsolute(outside) || win32.isAbsolute(outside) || /^(?:\.\.[\\/]|[a-zA-Z]:)/.test(outside)) {
    emit(result, "errors", "REFERENCE_FILE_OUTSIDE_PACKAGE", `${path}.path`, "参考文件真实路径逃出生产包目录");
    return null;
  }
  let fileStat;
  try {
    fileStat = await stat(actual);
  } catch {
    emit(result, "errors", "REFERENCE_FILE_MISSING", `${path}.path`, "参考文件不存在");
    return null;
  }
  if (!fileStat.isFile()) {
    emit(result, "errors", "REFERENCE_FILE_NOT_REGULAR", `${path}.path`, "参考路径不是普通文件");
    return null;
  }
  if (fileStat.size === 0) {
    emit(result, "errors", "REFERENCE_FILE_EMPTY", `${path}.path`, "参考文件不能为空");
    return null;
  }
  let actualHash;
  try {
    actualHash = await hashFile(actual);
  } catch {
    emit(result, "errors", "REFERENCE_FILE_UNREADABLE", `${path}.path`, "参考文件无法读取");
    return null;
  }
  if (actualHash !== declaration.sha256) {
    emit(result, "errors", "REFERENCE_FILE_HASH_MISMATCH", `${path}.sha256`, "参考文件 SHA-256 与声明不一致");
    return null;
  }
  return { actualHash };
}

export async function verifyReferenceFiles(bundle) {
  const result = validateReferenceMedia(bundle);
  result.files = [];
  const root = packageRoot(bundle);
  if (!root) {
    const refs = Array.isArray(bundle?.assets) ? bundle.assets : [];
    refs.forEach((asset, assetIndex) => getReferences(asset).forEach((reference, referenceIndex) => {
      if (isRecord(reference) && isRecord(reference.file) && nonEmptyString(reference.file.path)) {
        emit(result, "errors", "REFERENCE_FILE_PACKAGE_ROOT_MISSING", "bundle.dir", "验证参考文件需要 bundle.dir 生产包目录");
      }
    }));
    return result;
  }
  const assets = Array.isArray(bundle?.assets) ? bundle.assets : [];
  for (let assetIndex = 0; assetIndex < assets.length; assetIndex += 1) {
    const asset = assets[assetIndex];
    for (let referenceIndex = 0; referenceIndex < getReferences(asset).length; referenceIndex += 1) {
      const reference = getReferences(asset)[referenceIndex];
      if (!isRecord(reference)) continue;
      const path = referencePath(assetIndex, referenceIndex);
      const verified = await verifyOneFile(root, reference.file, `${path}.file`, result);
      if (verified) {
        result.files.push({
          assetId: asset.assetId,
          referenceId: reference.referenceId,
          version: reference.version,
          path: reference.file.path,
          sha256: verified.actualHash,
          mediaType: reference.mediaType,
        });
      }
    }
  }
  return result;
}

const EPSILON = 1e-6;
const ACTING_FIELDS = [
  "assetId", "intention", "obstacle", "tactic", "behavior", "startEmotion", "endEmotion", "gazeTarget", "subtext"
];
const SNAPSHOT_KEYS = ["assetId", "values"];
const CONTINUITY_KEYS = ["fromShotId", "entry", "exit"];
const DIRECTION_KEYS = ["timeline", "acting", "continuity"];
const CONTINUITY_ALLOWED_KEYS = [...CONTINUITY_KEYS, "resetReason"];
const CONTEXT_LEAK = /同上一镜|继续上一镜|如上|此前|前述/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isSimpleRecord = (value) => {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const nonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const finiteNonnegative = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;

function issue(level, code, path, message) {
  return { level, code, path, message };
}

function addIssue(result, level, code, path, message) {
  result[level].push(issue(level === "errors" ? "error" : "warning", code, path, message));
}

function validateTimeline(direction, duration, path, result) {
  const timeline = direction.timeline;
  if (!Array.isArray(timeline) || timeline.length === 0) {
    addIssue(result, "errors", "DIRECTION_TIMELINE_INVALID", `${path}.timeline`, "timeline 必须是非空数组");
    return;
  }
  const validSegments = [];
  timeline.forEach((segment, index) => {
    const segmentPath = `${path}.timeline[${index}]`;
    if (!isRecord(segment)
      || Object.keys(segment).some((key) => !["startSeconds", "endSeconds", "action"].includes(key))) {
      addIssue(result, "errors", "DIRECTION_TIMELINE_INVALID", segmentPath, "时间段必须是 startSeconds、endSeconds、action 记录");
      return;
    }
    if (!finiteNonnegative(segment.startSeconds) || !finiteNonnegative(segment.endSeconds)) {
      addIssue(result, "errors", "DIRECTION_TIMELINE_INVALID", segmentPath, "时间边界必须是有限非负数");
    }
    if (!nonEmptyString(segment.action)) {
      addIssue(result, "errors", "DIRECTION_TIMELINE_INVALID", `${segmentPath}.action`, "action 不能为空");
    }
    if (finiteNonnegative(segment.startSeconds) && finiteNonnegative(segment.endSeconds)) {
      if (segment.endSeconds <= segment.startSeconds) {
        addIssue(result, "errors", "DIRECTION_TIMELINE_INVALID", segmentPath, "endSeconds 必须大于 startSeconds");
      }
      if (Number.isFinite(duration)
        && (segment.startSeconds < -EPSILON || segment.endSeconds > duration + EPSILON)) {
        addIssue(result, "errors", "DIRECTION_TIMELINE_BOUNDS", segmentPath, "时间段必须位于镜头时长范围内");
      }
      validSegments.push(segment);
    }
  });
  if (!validSegments.length) return;
  const first = validSegments[0];
  if (Math.abs(first.startSeconds) > EPSILON) {
    addIssue(result, "errors", "DIRECTION_TIMELINE_COVERAGE", `${path}.timeline`, "timeline 必须从 0 秒开始");
  }
  for (let index = 1; index < validSegments.length; index += 1) {
    const previous = validSegments[index - 1];
    const current = validSegments[index];
    const difference = current.startSeconds - previous.endSeconds;
    if (difference > EPSILON) {
      addIssue(result, "errors", "DIRECTION_TIMELINE_GAP", `${path}.timeline[${index}]`, "timeline 存在未覆盖的时间间隙");
    } else if (difference < -EPSILON) {
      addIssue(result, "errors", "DIRECTION_TIMELINE_OVERLAP", `${path}.timeline[${index}]`, "timeline 存在重叠时间段");
    }
  }
  if (Number.isFinite(duration) && Math.abs(validSegments.at(-1).endSeconds - duration) > EPSILON) {
    addIssue(result, "errors", "DIRECTION_TIMELINE_COVERAGE", `${path}.timeline`, "timeline 必须覆盖到镜头结束时间");
  }
}

function validateActing(direction, shot, assets, path, result) {
  if (!Array.isArray(direction.acting)) {
    addIssue(result, "errors", "DIRECTION_ACTING_INVALID", `${path}.acting`, "acting 必须是数组");
    return;
  }
  const refs = Array.isArray(shot.assetRefs) ? new Set(shot.assetRefs) : new Set();
  const assetsById = new Map(Array.isArray(assets) ? assets.map((asset) => [asset?.assetId, asset]) : []);
  const seen = new Set();
  direction.acting.forEach((actor, index) => {
    const actorPath = `${path}.acting[${index}]`;
    if (!isRecord(actor)) {
      addIssue(result, "errors", "DIRECTION_ACTING_INVALID", actorPath, "acting 项必须是对象记录");
      return;
    }
    for (const key of Object.keys(actor)) {
      if (!ACTING_FIELDS.includes(key)) {
        addIssue(result, "errors", "DIRECTION_ACTING_INVALID", `${actorPath}.${key}`, "acting 项含未知字段");
      }
    }
    for (const field of ACTING_FIELDS) {
      if (!nonEmptyString(actor[field])) {
        addIssue(result, "errors", "DIRECTION_ACTING_INVALID", `${actorPath}.${field}`, `${field} 必须是非空字符串`);
      }
    }
    if (typeof actor.assetId === "string") {
      if (!refs.has(actor.assetId) || assetsById.get(actor.assetId)?.kind !== "character") {
        addIssue(result, "errors", "DIRECTION_ACTING_ASSET_INVALID", `${actorPath}.assetId`, "acting 角色必须是当前 assetRefs 中的角色资产");
      }
      if (seen.has(actor.assetId)) {
        addIssue(result, "errors", "DIRECTION_ACTING_DUPLICATE", `${actorPath}.assetId`, "acting 角色不能重复");
      }
      seen.add(actor.assetId);
    }
  });
}

function validateSnapshot(value, expectedIds, path, result) {
  if (!Array.isArray(value)) {
    addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", path, "连续性快照必须是数组");
    return new Map();
  }
  const snapshots = new Map();
  value.forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(item) || Object.keys(item).some((key) => !SNAPSHOT_KEYS.includes(key))) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", itemPath, "快照项必须是 assetId、values 记录");
      return;
    }
    if (!nonEmptyString(item.assetId)) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", `${itemPath}.assetId`, "快照 assetId 不能为空");
    } else if (snapshots.has(item.assetId)) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_DUPLICATE", `${itemPath}.assetId`, "同一快照中 assetId 不能重复");
    } else {
      snapshots.set(item.assetId, { values: item.values, index });
    }
    if (!isSimpleRecord(item.values) || Object.keys(item.values).length === 0
      || Object.entries(item.values).some(([key, fieldValue]) => !nonEmptyString(key) || !nonEmptyString(fieldValue))) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_VALUES_INVALID", `${itemPath}.values`, "values 必须是至少包含一个非空字符串值的简单记录");
    }
  });
  const expected = new Set(expectedIds);
  for (const assetId of expected) {
    if (!snapshots.has(assetId)) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_ASSET_MISSING", path, `连续性快照缺少资产 ${assetId}`);
    }
  }
  for (const assetId of snapshots.keys()) {
    if (!expected.has(assetId)) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_ASSET_INVALID", path, `连续性快照包含未引用资产 ${assetId}`);
    }
  }
  return snapshots;
}

function compareSnapshots(entry, exit, path, result) {
  for (const assetId of new Set([...entry.keys(), ...exit.keys()])) {
    const entrySnapshot = entry.get(assetId);
    const exitSnapshot = exit.get(assetId);
    const entryValues = entrySnapshot?.values;
    const exitValues = exitSnapshot?.values;
    if (!isSimpleRecord(entryValues) || !isSimpleRecord(exitValues)) continue;
    if (JSON.stringify(Object.keys(entryValues).sort()) !== JSON.stringify(Object.keys(exitValues).sort())) {
      const field = Object.keys(entryValues).find((key) => !Object.prototype.hasOwnProperty.call(exitValues, key))
        || Object.keys(exitValues).find((key) => !Object.prototype.hasOwnProperty.call(entryValues, key));
      addIssue(result, "errors", "DIRECTION_CONTINUITY_KEYS_MISMATCH", `${path}.entry[${entrySnapshot.index}].values.${field}`, `资产 ${assetId} 的 entry/exit 字段集合不一致`);
    }
  }
}

function comparePredecessor(previousExit, currentEntry, path, result, resetReason) {
  for (const assetId of [...currentEntry.keys()].filter((key) => previousExit.has(key))) {
    const previous = previousExit.get(assetId)?.values;
    const currentSnapshot = currentEntry.get(assetId);
    const current = currentSnapshot?.values;
    const fields = isSimpleRecord(previous) && isSimpleRecord(current)
      ? new Set([...Object.keys(previous), ...Object.keys(current)])
      : new Set([...Object.keys(isSimpleRecord(current) ? current : {})]);
    const mismatch = !isSimpleRecord(previous) || !isSimpleRecord(current)
      || [...fields].some((field) => !Object.prototype.hasOwnProperty.call(previous, field)
        || !Object.prototype.hasOwnProperty.call(current, field)
        || previous[field] !== current[field]);
    if (!mismatch) continue;
    if (resetReason) {
      continue;
    }
    const field = [...fields].find((candidate) => !Object.prototype.hasOwnProperty.call(previous || {}, candidate)
      || !Object.prototype.hasOwnProperty.call(current || {}, candidate)
      || previous?.[candidate] !== current?.[candidate]) || "values";
    addIssue(result, "errors", "DIRECTION_CONTINUITY_MISMATCH", `${path}.entry[${currentSnapshot.index}].values.${field}`, `资产 ${assetId} 的前镜 exit 与当前 entry 不一致`);
  }
}

function collectDirectionText(direction) {
  const values = [];
  if (!isRecord(direction)) return values;
  if (Array.isArray(direction.timeline)) values.push(...direction.timeline.map((segment) => segment?.action));
  if (Array.isArray(direction.acting)) {
    for (const actor of direction.acting) {
      if (isRecord(actor)) values.push(...ACTING_FIELDS.filter((field) => field !== "assetId").map((field) => actor[field]));
    }
  }
  const continuity = direction.continuity;
  if (isRecord(continuity)) {
    values.push(continuity.resetReason);
    for (const key of ["entry", "exit"]) {
      if (Array.isArray(continuity[key])) {
        for (const snapshot of continuity[key]) {
          if (isRecord(snapshot) && isSimpleRecord(snapshot.values)) values.push(...Object.values(snapshot.values));
        }
      }
    }
  }
  return values.filter((value) => typeof value === "string");
}

export function validateShotDirection({ direction, shot, shots = [], assets = [], shotIndex = -1, path = "direction" } = {}) {
  const result = { errors: [], warnings: [] };
  const shotList = Array.isArray(shots) ? shots : [];
  if (direction === undefined) return result;
  if (!isRecord(direction)) {
    addIssue(result, "errors", "DIRECTION_INVALID_SHAPE", path, "direction 必须是对象记录");
    return result;
  }
  for (const key of Object.keys(direction)) {
    if (!DIRECTION_KEYS.includes(key)) {
      addIssue(result, "errors", "DIRECTION_INVALID_SHAPE", `${path}.${key}`, "direction 含未知字段");
    }
  }
  for (const field of DIRECTION_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(direction, field)) {
      addIssue(result, "errors", "DIRECTION_INVALID_SHAPE", `${path}.${field}`, `direction 缺少 ${field}`);
    }
  }
  validateTimeline(direction, shot?.durationSeconds, path, result);
  validateActing(direction, shot || {}, assets, path, result);
  const continuity = direction.continuity;
  let currentEntry = new Map();
  let currentExit = new Map();
  if (!isRecord(continuity)) {
    addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", `${path}.continuity`, "continuity 必须是对象记录");
  } else {
    for (const key of Object.keys(continuity)) {
      if (!CONTINUITY_ALLOWED_KEYS.includes(key)) {
        addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", `${path}.continuity.${key}`, "continuity 含未知字段");
      }
    }
    for (const field of CONTINUITY_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(continuity, field)) {
        addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", `${path}.continuity.${field}`, `continuity 缺少 ${field}`);
      }
    }
    if (continuity.fromShotId !== null && !nonEmptyString(continuity.fromShotId)) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", `${path}.continuity.fromShotId`, "fromShotId 必须是字符串或 null");
    }
    if (Object.prototype.hasOwnProperty.call(continuity, "resetReason") && !nonEmptyString(continuity.resetReason)) {
      addIssue(result, "errors", "DIRECTION_CONTINUITY_INVALID", `${path}.continuity.resetReason`, "resetReason 不能为空");
    }
    const expectedIds = Array.isArray(shot?.assetRefs) ? [...new Set(shot.assetRefs)] : [];
    currentEntry = validateSnapshot(continuity.entry, expectedIds, `${path}.continuity.entry`, result);
    currentExit = validateSnapshot(continuity.exit, expectedIds, `${path}.continuity.exit`, result);
    compareSnapshots(currentEntry, currentExit, `${path}.continuity`, result);

    const resetReason = nonEmptyString(continuity.resetReason) ? continuity.resetReason : null;
    if (resetReason) addIssue(result, "warnings", "DIRECTION_CONTINUITY_RESET", `${path}.continuity.resetReason`, `连续性已显式重设：${resetReason}`);
    if (nonEmptyString(continuity.fromShotId)) {
      const predecessorIndex = shotList.findIndex((candidate) => candidate?.shotId === continuity.fromShotId);
      if (predecessorIndex < 0) {
        addIssue(result, "errors", "DIRECTION_CONTINUITY_PREDECESSOR_MISSING", `${path}.continuity.fromShotId`, "前镜不存在");
      } else if (predecessorIndex >= shotIndex) {
        addIssue(result, "errors", "DIRECTION_CONTINUITY_PREDECESSOR_FUTURE", `${path}.continuity.fromShotId`, "前镜必须严格位于当前镜头之前");
      } else if (shotList[predecessorIndex]?.sceneId !== shot?.sceneId) {
        addIssue(result, "errors", "DIRECTION_CONTINUITY_PREDECESSOR_SCENE_MISMATCH", `${path}.continuity.fromShotId`, "前镜必须属于同一场景");
      } else if (!isRecord(shotList[predecessorIndex]?.direction?.continuity)) {
        addIssue(result, "errors", "DIRECTION_CONTINUITY_PREDECESSOR_NOT_STRUCTURED", `${path}.continuity.fromShotId`, "前镜必须具备 direction.continuity");
      } else {
        const previousExit = new Map((Array.isArray(shotList[predecessorIndex].direction.continuity.exit)
          ? shotList[predecessorIndex].direction.continuity.exit : [])
          .filter((snapshot) => isRecord(snapshot) && nonEmptyString(snapshot.assetId))
          .map((snapshot, index) => [snapshot.assetId, { values: snapshot.values, index }]));
        if (!Array.isArray(shotList[predecessorIndex].direction.continuity.exit)) {
          addIssue(result, "errors", "DIRECTION_CONTINUITY_PREDECESSOR_INVALID", `${path}.continuity.fromShotId`, "前镜 exit 必须是数组");
        }
        comparePredecessor(previousExit, currentEntry, `${path}.continuity`, result, resetReason);
      }
    }
  }
  if (CONTEXT_LEAK.test(collectDirectionText(direction).join("\n"))) {
    addIssue(result, "errors", "CONTEXT_LEAK", path, "方向描述包含依赖上一镜的语言");
  }
  return result;
}

export function directionTimeline(direction) {
  return Array.isArray(direction?.timeline) ? direction.timeline : [];
}

export function directionActing(direction) {
  return Array.isArray(direction?.acting) ? direction.acting : [];
}

export function directionSnapshot(direction, edge) {
  const snapshots = direction?.continuity?.[edge];
  if (!Array.isArray(snapshots)) return [];
  return snapshots;
}

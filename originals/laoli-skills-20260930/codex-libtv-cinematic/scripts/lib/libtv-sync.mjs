import { hashJson } from "./io.mjs";
import { validateProduction } from "./validate.mjs";
import { renderCanvasTextDocuments } from "./canvas-text.mjs";
import { buildNodeCreateArgs, getNodeCreatePosition } from "./canvas-layout.mjs";
import { compileShots } from "./compile.mjs";

const DOCUMENT_SPECS = {
  brief: { label: "Project Brief", type: "text", field: "content", scope: "group" },
  assets: { label: "Asset Bible", type: "text", field: "content", scope: "group" },
  scenes: { label: "Scene Bible", type: "text", field: "content", scope: "group" },
  storyboard: { label: "Master Storyboard", type: "script", field: "rows", scope: "project" },
  qa: { label: "QA Status", type: "text", field: "content", scope: "group" }
};

function syncError(code, issues) {
  const error = new Error(code);
  error.code = code;
  if (issues) error.issues = issues;
  return error;
}

function assertSyncReady(bundle) {
  const validation = validateProduction(bundle);
  if (validation.errors.length) throw syncError("VALIDATION_FAILED", validation.errors);
  if (!["SHOTS_VALIDATED", "LIBTV_SYNCED"].includes(bundle.project.state)) {
    throw syncError("PRODUCTION_NOT_READY_FOR_SYNC");
  }
  if (bundle.shots.some((shot) => !shot.imageGenerationPrompt || !shot.videoMotionPrompt || shot.qaStatus !== "validated")) {
    throw syncError("COMPILED_PROMPTS_REQUIRED");
  }
  if (bundle.project.voiceProfiles !== undefined || bundle.shots.some(shot => shot.referenceBindings !== undefined)
    || bundle.assets.some(asset => asset.voiceProfileId !== undefined || asset.referenceMedia !== undefined)) {
    const current = compileShots(bundle);
    if (current.shots.some((shot, i) => shot.imageGenerationPrompt !== bundle.shots[i].imageGenerationPrompt
      || shot.videoMotionPrompt !== bundle.shots[i].videoMotionPrompt)) throw syncError("COMPILED_PROMPTS_STALE");
  }
}

function byId(records, field) {
  return new Map(records.map((record) => [record[field], record]));
}

function toLibTvRows(bundle) {
  const assets = byId(bundle.assets, "assetId");
  const scenes = byId(bundle.scenes, "sceneId");
  return bundle.shots.map((shot, index) => {
    const scene = scenes.get(shot.sceneId);
    const location = assets.get(scene.locationAssetId);
    const characters = shot.characterAssetIds.map((assetId) => {
      const asset = assets.get(assetId);
      return {
        characterName: asset.name,
        characterDescription: `${asset.descriptor}；状态=${asset.state}`,
        characterImageUrl: asset.referenceImageUrl || ""
      };
    });
    const dialogue = (shot.dialogue || []).map((line) => {
      const speaker = assets.get(line.speakerAssetId);
      return `${speaker.name}：${line.text}（${line.delivery}）`;
    }).join("\n");
    const row = {
      id: shot.shotId,
      shotNumber: index + 1,
      durationSeconds: shot.durationSeconds,
      plotDescription: `${shot.beat}\n第一帧：${shot.firstFrame}\n摄影结果：${shot.optics}`,
      characters,
      shotSize: shot.shotSize,
      characterAction: shot.blocking,
      emotion: shot.performance,
      sceneTags: `${location.name}；${location.descriptor}；${scene.landmarks.join("；")}；${scene.screenDirection}；${scene.subjectDistances.join("；")}`,
      lightingAndAtmosphere: `${shot.lighting}；${scene.palette}`,
      audioEffects: shot.audioEffects,
      dialogue,
      imageGenerationPrompt: shot.imageGenerationPrompt,
      videoMotionPrompt: shot.videoMotionPrompt
    };
    if (shot.referenceFrameImage) row.videoReference = { referenceFrameImage: shot.referenceFrameImage };
    return row;
  });
}

function detectSyncConflict({ baseHash, localHash, remoteHash }) {
  if (!baseHash) return null;
  if (localHash !== baseHash && remoteHash !== baseHash && localHash !== remoteHash) return "BILATERAL_EDIT_CONFLICT";
  return null;
}

function buildCanvasDocuments(bundle) {
  assertSyncReady(bundle);
  const { slug } = bundle.project;
  const prefix = `[C2L:${slug}]`;
  const rows = toLibTvRows(bundle);
  const values = {
    brief: [bundle.briefMarkdown],
    ...renderCanvasTextDocuments(bundle),
    storyboard: rows
  };
  return Object.entries(DOCUMENT_SPECS).map(([key, spec]) => {
    const value = values[key];
    return { key, ...spec, name: `${prefix} ${spec.label}`, value, hash: hashJson(value), creationPosition: getNodeCreatePosition({ key, ...spec }) };
  });
}

function valueFromRun(result) {
  return result && typeof result === "object" && Object.prototype.hasOwnProperty.call(result, "json") ? result.json : result;
}

function listFromPayload(payload, key, code) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload[key])) return payload[key];
  throw syncError(code);
}

function assertResponseScope(payload, expected, code, reasonPrefix = "") {
  for (const [field, expectedValue] of Object.entries(expected)) {
    const actual = payload?.[field];
    const fieldPrefix = typeof reasonPrefix === "function" ? reasonPrefix(field) : reasonPrefix;
    const prefix = fieldPrefix ? `${fieldPrefix}-` : "";
    const reason = !payload || !Object.prototype.hasOwnProperty.call(payload, field) || actual === undefined || actual === null || actual === ""
      ? `${prefix}missing`
      : typeof actual !== "string"
        ? `${prefix}type`
        : actual !== expectedValue
          ? `${prefix}value`
          : null;
    if (reason) throw syncError(code, [{ code, field, reason }]);
  }
}

function assertRootListScope(payload, projectUuid) {
  const code = "LIBTV_ROOT_NODE_LIST_SCOPE_INVALID";
  assertResponseScope(payload, { projectUuid, scope: "all" }, code, (field) => field === "projectUuid" ? "project" : "scope");
  if (payload.groupNodeKey !== undefined && payload.groupNodeKey !== null && payload.groupNodeKey !== "") {
    throw syncError(code, [{ code, field: "groupNodeKey", reason: "non-empty" }]);
  }
}

function nodeKeyFromPayload(payload) {
  return payload?.nodeKey || payload?.node?.nodeKey || payload?.data?.nodeKey || payload?.data?.node?.nodeKey || payload?.result?.nodeKey || payload?.result?.node?.nodeKey || payload?.result?.data?.nodeKey || payload?.result?.data?.node?.nodeKey;
}

function nodeDataFromPayload(payload) {
  return payload?.data?.node?.data || payload?.data || payload?.node?.data || payload?.result?.data?.node?.data || payload?.result?.data || payload?.result?.node?.data || {};
}

function normalizeNodeQuery(result, requestedKey, expectedName, expectedType, field) {
  const payload = valueFromRun(result);
  const nodeKey = nodeKeyFromPayload(payload);
  const data = nodeDataFromPayload(payload);
  const name = data.name ?? payload?.name ?? payload?.node?.name ?? payload?.result?.name;
  const type = data.type ?? payload?.nodeType ?? payload?.type ?? payload?.node?.type;
  if (!nodeKey || nodeKey !== requestedKey) throw syncError("LIBTV_NODE_KEY_MISMATCH");
  if (name !== expectedName) throw syncError("LIBTV_NODE_IDENTITY_MISMATCH");
  if (type !== expectedType) throw syncError("LIBTV_NODE_TYPE_MISMATCH");
  return { nodeKey, name, type, value: data[field] ?? null };
}

async function inspectLibTv({ bundle, run }) {
  const projectUuid = bundle.project?.libtv?.projectUuid;
  if (!projectUuid) throw syncError("LIBTV_PROJECT_NOT_BOUND");
  const bindings = bundle.project.libtv.nodes;
  if (!bindings || typeof bindings !== "object" || Array.isArray(bindings)) {
    throw syncError("LIBTV_BINDINGS_INVALID", [{ code: "LIBTV_BINDINGS_INVALID", field: "nodes" }]);
  }
  const groupName = `[C2L:${bundle.project.slug}] ${bundle.project.title}`;
  const groupResult = valueFromRun(await run(["group", "list", "-p", projectUuid], { cwd: bundle.dir }));
  assertResponseScope(groupResult, { projectUuid }, "LIBTV_GROUP_LIST_SCOPE_INVALID");
  const groups = listFromPayload(groupResult, "groups", "LIBTV_GROUP_LIST_INVALID");
  for (const group of groups) {
    if (!group || !(group.name || group.label || group.groupName) || !(group.groupNodeKey || group.nodeKey)) {
      throw syncError("LIBTV_GROUP_LIST_INVALID");
    }
  }
  const matches = groups.filter((group) => (group.name || group.label || group.groupName) === groupName);
  if (matches.length > 1) throw syncError("DUPLICATE_ISOLATION_GROUP");
  const documents = buildCanvasDocuments(bundle);
  const boundKeys = new Map(Object.values(bundle.project.libtv.nodes || {}).filter((binding) => binding?.nodeKey).map((binding) => [binding.nodeKey, null]));
  const nodesByKey = {};
  const nodesByName = {};

  const inspectNodeList = async ({ listResult, scope, groupNodeKey = null }) => {
    const listedNodes = listFromPayload(listResult, "nodes", "LIBTV_NODE_LIST_INVALID");
    const scopedDocuments = documents.filter((document) => document.scope === scope);
    const byName = new Map(scopedDocuments.map((document) => [document.name, document]));
    const candidates = new Map();
    for (const entry of listedNodes) {
      const key = entry?.id || entry?.nodeKey;
      const name = entry?.name || entry?.label || entry?.nodeName;
      const type = entry?.type || entry?.nodeType || entry?.data?.type;
      if (!key || !name || !type) throw syncError("LIBTV_NODE_LIST_INVALID");
      if (boundKeys.has(key) || byName.has(name)) candidates.set(key, { name, type });
    }
    for (const [nodeKey, expected] of candidates) {
      const document = byName.get(expected.name) || scopedDocuments.find((item) => item.type === expected.type && Object.values(bundle.project.libtv.nodes || {}).some((binding) => binding?.nodeKey === nodeKey));
      if (!document) continue;
      const args = ["node", nodeKey, "-p", projectUuid];
      if (scope === "group") args.push("-g", groupNodeKey);
      const result = normalizeNodeQuery(await run(args, { cwd: bundle.dir }), nodeKey, expected.name, expected.type, document.field);
      nodesByKey[nodeKey] = result;
      (nodesByName[result.name] ||= []).push(result);
    }
  };

  let groupNodeKey = null;
  if (matches.length) {
    groupNodeKey = matches[0].groupNodeKey || matches[0].nodeKey;
    if (!groupNodeKey) throw syncError("LIBTV_GROUP_KEY_MISSING");
    const listResult = valueFromRun(await run(["node", "list", "-p", projectUuid, "-g", groupNodeKey], { cwd: bundle.dir }));
    assertResponseScope(listResult, { projectUuid, groupNodeKey }, "LIBTV_NODE_LIST_SCOPE_INVALID", (field) => field === "projectUuid" ? "project" : "group");
    await inspectNodeList({ listResult, scope: "group", groupNodeKey });
  }

  const rootResult = valueFromRun(await run(["node", "list", "-p", projectUuid], { cwd: bundle.dir }));
  assertRootListScope(rootResult, projectUuid);
  await inspectNodeList({ listResult: rootResult, scope: "project" });
  return { groupName, groupNodeKey, nodesByKey, nodesByName };
}

function sameNameNode(remote, name) {
  const matches = remote.nodesByName?.[name];
  if (Array.isArray(matches)) return matches.length ? matches[0] : null;
  return matches || null;
}

function planLibTvSync({ bundle, remote }) {
  const documents = buildCanvasDocuments(bundle);
  const bindings = bundle.project?.libtv?.nodes || {};
  const operations = [];
  for (const document of documents) {
    const binding = bindings[document.key] || null;
    const remoteByName = sameNameNode(remote, document.name);
    if (!binding) {
      operations.push(remoteByName
        ? { kind: "conflict", code: "UNBOUND_REMOTE_NODE", document, remoteNode: remoteByName }
        : { kind: "create", document, binding: null, remoteNode: null });
      continue;
    }
    const remoteNode = remote.nodesByKey?.[binding.nodeKey];
    if (!remoteNode) {
      operations.push({ kind: "conflict", code: "BOUND_REMOTE_NODE_MISSING", document, binding, remoteNode: null });
      continue;
    }
    if (remoteNode.name !== document.name || remoteNode.type !== document.type) {
      operations.push({ kind: "conflict", code: "REMOTE_NODE_IDENTITY_MISMATCH", document, binding, remoteNode });
      continue;
    }
    const localHash = document.hash;
    const baseHash = binding.lastSyncedHash;
    const remoteHash = hashJson(remoteNode.value);
    const conflict = detectSyncConflict({ baseHash, localHash, remoteHash });
    if (conflict) operations.push({ kind: "conflict", code: conflict, document, binding, remoteNode, baseHash, localHash, remoteHash });
    else if (remoteHash === localHash) operations.push({ kind: "noop", refreshBase: baseHash !== localHash, document, binding, remoteNode, baseHash, localHash, remoteHash });
    else if (remoteHash === baseHash) operations.push({ kind: "update", document, binding, remoteNode, baseHash, localHash, remoteHash });
    else if (baseHash && localHash === baseHash) operations.push({ kind: "conflict", code: "REMOTE_EDIT_CONFLICT", document, binding, remoteNode, baseHash, localHash, remoteHash });
    else operations.push({ kind: "conflict", code: "SYNC_BASE_MISMATCH", document, binding, remoteNode, baseHash, localHash, remoteHash });
  }
  return operations;
}

async function ensureGroup({ bundle, run, saveProject, remote }) {
  const projectUuid = bundle.project.libtv.projectUuid;
  let groupNodeKey = remote.groupNodeKey;
  if (!groupNodeKey) {
    const result = valueFromRun(await run(["group", "create", `[C2L:${bundle.project.slug}] ${bundle.project.title}`, "-p", projectUuid], { cwd: bundle.dir }));
    groupNodeKey = result?.groupNodeKey || result?.data?.groupNodeKey;
    if (!groupNodeKey) throw syncError("LIBTV_GROUP_KEY_MISSING");
    bundle.project.libtv.groupNodeKey = groupNodeKey;
    await saveProject(bundle);
  } else if (bundle.project.libtv.groupNodeKey !== groupNodeKey) {
    bundle.project.libtv.groupNodeKey = groupNodeKey;
    await saveProject(bundle);
  }
  return groupNodeKey;
}

function updateArgument(document) {
  return `${document.field}=${JSON.stringify(document.value)}`;
}

function resultNodeKey(result) {
  const payload = valueFromRun(result);
  return payload?.nodeKey || payload?.newNodeKey || payload?.data?.nodeKey || payload?.data?.newNodeKey;
}

async function applyLibTvSync({ bundle, run, saveProject: persist }) {
  const remote = await inspectLibTv({ bundle, run });
  const plan = planLibTvSync({ bundle, remote });
  const conflicts = plan.filter((operation) => operation.kind === "conflict");
  if (conflicts.length) {
    const error = syncError("LIBTV_SYNC_CONFLICT", conflicts);
    error.conflicts = conflicts;
    throw error;
  }
  const groupNodeKey = await ensureGroup({ bundle, run, saveProject: persist, remote });
  for (const operation of plan) {
    const { document } = operation;
    if (operation.kind === "noop") {
      if (operation.refreshBase) {
        bundle.project.libtv.nodes[document.key] = { ...operation.binding, lastSyncedHash: document.hash };
        if (document.key === "storyboard") bundle.project.libtv.lastSyncedRowsHash = document.hash;
        await persist(bundle);
      }
      continue;
    }
    const update = updateArgument(document);
    const nodeScope = document.scope === "project" ? ["-p", bundle.project.libtv.projectUuid] : ["-p", bundle.project.libtv.projectUuid, "-g", groupNodeKey];
    let result;
    if (operation.kind === "create") {
      result = await run(buildNodeCreateArgs({ document, projectUuid: bundle.project.libtv.projectUuid, groupNodeKey }), { cwd: bundle.dir });
    } else {
      result = await run(["node", operation.binding.nodeKey, ...nodeScope, "-u", update], { cwd: bundle.dir });
    }
    const nodeKey = operation.binding?.nodeKey || resultNodeKey(result);
    if (!nodeKey) throw syncError("LIBTV_NODE_KEY_MISSING");
    bundle.project.libtv.nodes[document.key] = { nodeKey, lastSyncedHash: document.hash };
    if (document.key === "storyboard") bundle.project.libtv.lastSyncedRowsHash = document.hash;
    await persist(bundle);
  }
  const verification = await verifyLibTvSync({ bundle, run });
  if (!verification.ok) throw syncError("LIBTV_POST_WRITE_VERIFY_FAILED", verification.issues);
  bundle.project.state = "LIBTV_SYNCED";
  await persist(bundle);
  return verification;
}

async function verifyLibTvSync({ bundle, run }) {
  let remote;
  try {
    remote = await inspectLibTv({ bundle, run });
  } catch (error) {
    if (["LIBTV_NODE_KEY_MISMATCH", "LIBTV_NODE_IDENTITY_MISMATCH", "LIBTV_NODE_TYPE_MISMATCH"].includes(error.code)) {
      return { ok: false, issues: [{ code: error.code === "LIBTV_NODE_TYPE_MISMATCH" ? "REMOTE_NODE_TYPE_MISMATCH" : "REMOTE_NODE_IDENTITY_MISMATCH" }], groupNodeKey: bundle.project.libtv.groupNodeKey ?? null };
    }
    throw error;
  }
  const documents = buildCanvasDocuments(bundle);
  const issues = [];
  for (const document of documents) {
    const binding = bundle.project.libtv.nodes?.[document.key];
    const node = binding?.nodeKey ? remote.nodesByKey?.[binding.nodeKey] : null;
    if (!node) {
      issues.push({ code: "REMOTE_NODE_MISSING", key: document.key });
      continue;
    }
    if (node.name !== document.name) issues.push({ code: "REMOTE_NODE_IDENTITY_MISMATCH", key: document.key });
    if (node.type !== document.type) issues.push({ code: "REMOTE_NODE_TYPE_MISMATCH", key: document.key });
    if (hashJson(node.value) !== document.hash) issues.push({ code: "REMOTE_CONTENT_HASH_MISMATCH", key: document.key });
    if (document.key === "storyboard") {
      if (!Array.isArray(node.value) || node.value.length !== bundle.shots.length) {
        issues.push({ code: "REMOTE_ROW_COUNT_MISMATCH", key: document.key });
      } else if (node.value.some((row, index) => !row || row.shotNumber !== index + 1 || !row.imageGenerationPrompt || !row.videoMotionPrompt)) {
        issues.push({ code: "REMOTE_STORYBOARD_CORE_FIELD_MISMATCH", key: document.key });
      }
    }
  }
  return { ok: issues.length === 0, issues, groupNodeKey: remote.groupNodeKey };
}

export {
  applyLibTvSync,
  buildCanvasDocuments,
  detectSyncConflict,
  inspectLibTv,
  planLibTvSync,
  toLibTvRows,
  verifyLibTvSync
};

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { assertAssetImageApproval, assertAssetImageModel, assertAssetImagePlan } from "./asset-plan.mjs";
import { hashJson, readJson, writeJsonAtomic } from "./io.mjs";

const uuid = (s) => typeof s === "string" && /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(s);
const fail = (code) => { throw new Error(code); };
const safeCode = (error) => /^[A-Z][A-Z0-9_]*$/.test(error?.message || "") ? error.message : "ASSET_IMAGE_EXECUTION_FAILED";

// Private transport: no public arbitrary-argv generation runner. CLI 1.1.3 owns
// the synchronous wait; never detach, poll, set a timeout or replay a paid call.
function transport(executable, execFileImpl) {
  return (args, cwd, expectJson = true) => new Promise((resolve, reject) => {
    try {
      const child = execFileImpl(executable, args, {
        cwd, shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 20 * 1024 * 1024
      }, (error, stdout) => {
        if (error) return reject(new Error("ASSET_IMAGE_CLI_FAILED"));
        if (!expectJson) return resolve(null);
        try { resolve(JSON.parse(String(stdout).trim())); }
        catch { reject(new Error("ASSET_IMAGE_CLI_RESPONSE_UNVERIFIED")); }
      });
      child?.stdin?.end?.();
    } catch { reject(new Error("ASSET_IMAGE_CLI_FAILED")); }
  });
}

export async function assertAssetProduction(projectDir, request) {
  const root = await realpath(projectDir);
  const project = await readJson(join(root, "project.json"));
  if (project.slug !== request.productionSlug) fail("ASSET_IMAGE_PRODUCTION_MISMATCH");
  // The first original character is a proposal. It never sets asset locks or
  // commercial rights, and does not require a nonexistent reference image.
  const assets = await readJson(join(root, "assets.json"));
  const matches = assets.filter((a) => a.assetId === request.assetId);
  if (matches.length !== 1 || matches[0].kind !== "character") fail("ASSET_IMAGE_CHARACTER_NOT_FOUND");
  return root;
}

async function directory(path) {
  await mkdir(path, { recursive: true });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail("ASSET_IMAGE_LEDGER_PATH_INVALID");
}

async function ledgerRoot(root) {
  const base = join(root, ".asset-generation");
  await directory(base);
  const executions = join(base, "executions");
  await directory(executions);
  return executions;
}

function scope(request) {
  return ["-p", request.target.projectUuid, "-g", request.target.groupNodeKey];
}

function nameFor(plan) {
  return `[C2L:${plan.request.productionSlug}] ${plan.request.assetId} ${plan.planId}`;
}

function params(request) {
  return ["--prompt", request.prompt, "-s", `model=${request.modelName}`, "-s", `modeType=${request.mode}`, "-s", "count=1",
    "-s", `settings.ratio=${request.ratio}`, "-s", `settings.resolution=${request.resolution}`,
    "-s", `settings.quality=${request.quality}`];
}

function checkedList(value, request) {
  if (value?.projectUuid !== request.target.projectUuid || value?.scope !== "group"
      || value?.groupNodeKey !== request.target.groupNodeKey || !Array.isArray(value.nodes)
      || value.count !== value.nodes.length) fail("ASSET_IMAGE_REMOTE_SCOPE_UNVERIFIED");
  return value.nodes;
}

function checkedNode(value, plan, nodeKey) {
  const data = value?.data;
  if (value?.nodeKey !== nodeKey || !data || data.type !== "image" || data.name !== nameFor(plan)) {
    fail("ASSET_IMAGE_NODE_IDENTITY_UNVERIFIED");
  }
  const request = plan.request;
  const p = data.params;
  if (!p || p.model !== request.modelKey || p.modeType !== request.mode || p.prompt !== request.prompt || p.count !== 1
      || p.settings?.ratio !== request.ratio || p.settings?.resolution !== request.resolution
      || p.settings?.quality !== request.quality) fail("ASSET_IMAGE_NODE_PARAMETERS_UNVERIFIED");
  return data;
}

function outputUrls(data) {
  const urls = data.url ?? [];
  if (!Array.isArray(urls) || urls.some((u) => typeof u !== "string" || !/^https:\/\//.test(u))) {
    fail("ASSET_IMAGE_OUTPUT_UNVERIFIED");
  }
  return urls;
}

async function recordFirst(path, value) {
  const file = await open(path, "wx");
  try { await file.writeFile(`${JSON.stringify(value, null, 2)}\n`); await file.sync(); }
  finally { await file.close(); }
}

async function findDownloadedImage(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.length !== 1 || !entries[0].isFile()) fail("ASSET_IMAGE_DOWNLOAD_UNVERIFIED");
  const path = join(dir, entries[0].name);
  const bytes = await readFile(path);
  const png = bytes.length > 32 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes.length > 32 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.length > 32 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!png && !jpeg && !webp) fail("ASSET_IMAGE_DOWNLOAD_UNVERIFIED");
  return { path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
    format: png ? "png" : jpeg ? "jpeg" : "webp", visualReview: "pending" };
}

async function collect({ root, recordDir, state, plan, run }) {
  const request = plan.request;
  const list = checkedList(await run(["node", "list", ...scope(request)], root), request);
  if (!list.some((n) => (n.id || n.nodeKey) === state.nodeKey && n.type === "image" && n.name === nameFor(plan))) {
    fail("ASSET_IMAGE_NODE_IDENTITY_UNVERIFIED");
  }
  const data = checkedNode(await run(["node", state.nodeKey, ...scope(request)], root), plan, state.nodeKey);
  if (outputUrls(data).length !== 1) fail("ASSET_IMAGE_OUTPUT_NOT_READY");
  // Each recovery download uses a fresh directory; it can never overwrite the
  // user's source or mistake an old local image for a new result.
  let downloadDir;
  for (let i = 1; i < 1000; i += 1) {
    downloadDir = join(recordDir, `download-${i}`);
    try { await mkdir(downloadDir); break; }
    catch (error) { if (error.code !== "EEXIST") throw error; downloadDir = null; }
  }
  if (!downloadDir) fail("ASSET_IMAGE_DOWNLOAD_LIMIT_REACHED");
  await run(["download", "-n", state.nodeKey, ...scope(request), "-o", downloadDir], root, false);
  const artifact = await findDownloadedImage(downloadDir);
  const result = { ...state, stage: "downloaded-pending-review", artifact, lastError: null };
  await writeJsonAtomic(join(recordDir, "state.json"), result);
  return result;
}

export async function executeAssetImage({ projectDir, request, plan, approval,
  executable = process.env.LIBTV_BIN || "libtv", execFileImpl = execFile, now = new Date() }) {
  // Validation happens before even read-only provider calls. A new plan or a
  // changed prompt cannot reuse approval for an earlier payload.
  assertAssetImagePlan(plan, { request, now });
  assertAssetImageApproval(plan, approval);
  const root = await assertAssetProduction(projectDir, request);
  const records = await ledgerRoot(root);
  const recordDir = join(records, plan.planId);
  try { await lstat(recordDir); fail("ASSET_IMAGE_ALREADY_CLAIMED"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const run = transport(executable, execFileImpl);
  const model = await run(["model", request.modelName], root);
  assertAssetImageModel(model, request);
  if (hashJson(model) !== plan.modelContractHash) fail("ASSET_IMAGE_MODEL_CONTRACT_CHANGED");
  const nodes = checkedList(await run(["node", "list", ...scope(request)], root), request);
  if (nodes.some((n) => n.name === nameFor(plan))) fail("ASSET_IMAGE_REMOTE_NAME_EXISTS");
  // Atomic mkdir claims the one allowed attempt across competing processes.
  // Keep this tombstone on *every* failure, including uncertain create/run.
  try { await mkdir(recordDir); }
  catch (error) { if (error.code === "EEXIST") fail("ASSET_IMAGE_ALREADY_CLAIMED"); throw error; }
  let state = { schemaVersion: 1, planId: plan.planId, planHash: plan.planHash,
    stage: "creating-node", nodeKey: null, attemptLimit: 1, claimedAt: now.toISOString() };
  const stateFile = join(recordDir, "state.json");
  await recordFirst(stateFile, state);
  try {
    const created = await run(["node", "create", nameFor(plan), "-t", "image", ...scope(request), ...params(request)], root);
    const nodeKey = created?.nodeKey;
    if (!uuid(nodeKey) || nodes.some((n) => (n.id || n.nodeKey) === nodeKey)) fail("ASSET_IMAGE_CREATE_UNVERIFIED");
    state = { ...state, stage: "node-created", nodeKey };
    await writeJsonAtomic(stateFile, state);
    const createdList = checkedList(await run(["node", "list", ...scope(request)], root), request);
    if (!createdList.some((n) => (n.id || n.nodeKey) === nodeKey && n.type === "image" && n.name === nameFor(plan))) {
      fail("ASSET_IMAGE_REMOTE_SCOPE_UNVERIFIED");
    }
    const data = checkedNode(await run(["node", nodeKey, ...scope(request)], root), plan, nodeKey);
    if (outputUrls(data).length) fail("ASSET_IMAGE_NEW_NODE_HAS_OUTPUT");
    // Recheck expiry immediately before the single billable call. Parameters
    // are repeated in that call so a stale model/default cannot silently run.
    assertAssetImagePlan(plan, { request, now: new Date() });
    state = { ...state, stage: "generation-started" };
    await writeJsonAtomic(stateFile, state);
    await run(["node", nodeKey, ...scope(request), ...params(request), "--run"], root);
    return await collect({ root, recordDir, state, plan, run });
  } catch (error) {
    await writeJsonAtomic(stateFile, { ...state, failedStage: state.stage,
      stage: "reconciliation-required", lastError: safeCode(error) });
    throw new Error(safeCode(error));
  }
}

export async function recoverAssetImage({ projectDir, plan,
  executable = process.env.LIBTV_BIN || "libtv", execFileImpl = execFile }) {
  // Expired quotes may still recover previously submitted media. No run,
  // create, update or upload command is reachable from this function.
  assertAssetImagePlan(plan, { now: new Date(plan.createdAt) });
  const root = await assertAssetProduction(projectDir, plan.request);
  const recordDir = join(await ledgerRoot(root), plan.planId);
  const stat = await lstat(recordDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail("ASSET_IMAGE_LEDGER_PATH_INVALID");
  const state = await readJson(join(recordDir, "state.json"));
  if (state.planId !== plan.planId || state.planHash !== plan.planHash) {
    fail("ASSET_IMAGE_RECOVERY_BINDING_UNVERIFIED");
  }
  const submitted = state.stage === "generation-started"
    || state.stage === "reconciliation-required" && state.failedStage === "generation-started";
  if (!submitted && state.stage !== "downloaded-pending-review") {
    if (!["creating-node", "node-created", "reconciliation-required"].includes(state.stage)) {
      fail("ASSET_IMAGE_RECOVERY_BINDING_UNVERIFIED");
    }
    // A crash before a durable submission receipt is ambiguous. Provide a
    // read-only reconciliation entry instead of resuming a possibly paid run.
    const run = transport(executable, execFileImpl);
    const candidates = checkedList(await run(["node", "list", ...scope(plan.request)], root), plan.request)
      .filter((n) => n.name === nameFor(plan));
    if (candidates.length > 1) fail("ASSET_IMAGE_RECOVERY_BINDING_UNVERIFIED");
    const candidateKey = candidates[0]?.id || candidates[0]?.nodeKey || null;
    if (candidateKey && (!uuid(candidateKey) || state.nodeKey && candidateKey !== state.nodeKey)) {
      fail("ASSET_IMAGE_RECOVERY_BINDING_UNVERIFIED");
    }
    const outputCount = candidateKey ? outputUrls(checkedNode(
      await run(["node", candidateKey, ...scope(plan.request)], root), plan, candidateKey)).length : null;
    const report = { kind: "asset-image-reconciliation", planId: plan.planId,
      stage: "reconciliation-required", candidateNodeKey: candidateKey,
      remotePresence: candidateKey ? "present" : "missing", outputCount, paidSubmission: "unverified",
      nextAction: "已只读核对目标节点。请核对平台任务及扣点记录；无输出不代表未收费。不要重放旧计划，确认情况后再决定是否另建计划。" };
    await writeJsonAtomic(join(recordDir, "reconciliation.json"), report);
    return report;
  }
  if (!uuid(state.nodeKey)) fail("ASSET_IMAGE_RECOVERY_BINDING_UNVERIFIED");
  if (state.stage === "downloaded-pending-review") {
    const artifact = state.artifact;
    // Do not blindly report an old manifest as an extant file.
    const pathWithin = typeof artifact?.path === "string" ? relative(recordDir, artifact.path) : "..";
    if (!pathWithin || pathWithin.startsWith("..") || isAbsolute(pathWithin)
      || await realpath(artifact.path) !== artifact.path
      || createHash("sha256").update(await readFile(artifact.path)).digest("hex") !== artifact.sha256) {
      fail("ASSET_IMAGE_LOCAL_ARTIFACT_CHANGED");
    }
    return state;
  }
  return collect({ root, recordDir, state, plan, run: transport(executable, execFileImpl) });
}

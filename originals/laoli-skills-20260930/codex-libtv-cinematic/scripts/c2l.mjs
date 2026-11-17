import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { computeGenerationScope, createGenerationPlan, recordApproval } from "./lib/approvals.mjs";
import { compileShots } from "./lib/compile.mjs";
import { appendNdjson, loadProduction, saveProject, stableStringify, writeJsonAtomic } from "./lib/io.mjs";
import { createLibTvRunner } from "./lib/libtv-runner.mjs";
import { applyLibTvSync, inspectLibTv, planLibTvSync, verifyLibTvSync } from "./lib/libtv-sync.mjs";
import { reviseShot } from "./lib/revisions.mjs";
import { validateProduction } from "./lib/validate.mjs";
import { verifyReferenceFiles } from "./lib/reference-media.mjs";
import { buildHiggsfieldHandoff, preflightHiggsfield } from "./lib/higgsfield-adapter.mjs";

const COMMANDS = [
  "help", "init", "validate", "compile", "review", "revise-shot", "sync-libtv", "verify-libtv",
  "plan-generation", "approve-plan", "higgsfield-preflight", "prepare-higgsfield-handoff",
  "prepare-submission", "verify-submission"
];
const BOOLEAN_FLAGS = new Set(["write", "apply", "draft"]);

class CliError extends Error {
  constructor(code, exitCode = 1, issues) {
    super(code);
    this.code = code;
    this.exitCode = exitCode;
    if (issues) this.issues = issues;
  }
}

const SYNC_ISSUE_MESSAGES = {
  LIBTV_BINDINGS_INVALID: "本地节点绑定表缺失或格式错误，请先核对并恢复绑定记录。",
  LIBTV_GROUP_LIST_SCOPE_INVALID: "分组列表响应的项目范围缺失、格式错误或与请求不一致。",
  LIBTV_NODE_LIST_SCOPE_INVALID: "节点列表响应的项目或分组范围缺失、格式错误或与请求不一致。",
  UNBOUND_REMOTE_NODE: "远端已有同名节点，但本地没有绑定；请先核对节点身份。",
  BOUND_REMOTE_NODE_MISSING: "本地绑定的节点未在目标分组找到。",
  BILATERAL_EDIT_CONFLICT: "本地和远端都已修改，请核对差异后决定保留的内容。",
  REMOTE_EDIT_CONFLICT: "远端内容已修改，请先核对该节点。",
  SYNC_BASE_MISMATCH: "同步基线缺失或不一致，请先核对该节点。",
  REMOTE_NODE_MISSING: "读回时未找到已绑定的目标节点。",
  REMOTE_NODE_IDENTITY_MISMATCH: "读回的节点身份与预期不一致。",
  REMOTE_NODE_TYPE_MISMATCH: "读回的节点类型与预期不一致。",
  REMOTE_CONTENT_HASH_MISMATCH: "读回内容与本地编译结果不一致。",
  REMOTE_ROW_COUNT_MISMATCH: "读回的分镜行数与本地不一致。",
  REMOTE_STORYBOARD_CORE_FIELD_MISMATCH: "读回的分镜序号或提示词不完整。"
};
const DOCUMENT_KEYS = new Set(["brief", "assets", "scenes", "storyboard", "qa"]);
const isErrorCode = (value) => typeof value === "string" && /^[A-Z][A-Z0-9_]*$/.test(value);

function diagnosticSummary(error, code) {
  if (!Array.isArray(error.issues) || !error.issues.length) return null;
  // Explicit projection keeps full document values, prompts and remote payloads out of errors.
  const issues = error.issues.slice(0, 100).map((issue) => {
    const detail = { code: isErrorCode(issue?.code) ? issue.code : "CLI_FAILED" };
    if (code === "VALIDATION_FAILED") {
      if (typeof issue?.path === "string") detail.path = issue.path.slice(0, 200);
      if (typeof issue?.message === "string") detail.message = issue.message.slice(0, 300);
    } else {
      const key = issue?.document?.key ?? issue?.key;
      if (DOCUMENT_KEYS.has(key)) detail.path = `libtv.nodes.${key}`;
      if (detail.code === "LIBTV_BINDINGS_INVALID") detail.path = "project.libtv.nodes";
      if (["LIBTV_GROUP_LIST_SCOPE_INVALID", "LIBTV_NODE_LIST_SCOPE_INVALID"].includes(detail.code)
          && ["projectUuid", "groupNodeKey"].includes(issue?.field)) detail.path = `response.${issue.field}`;
      detail.message = SYNC_ISSUE_MESSAGES[detail.code] || "请核对该项同步结果。";
    }
    return detail;
  });
  return {
    ok: false, code, issues, omittedIssueCount: error.issues.length - issues.length,
    nextAction: code === "VALIDATION_FAILED"
      ? "按 issues 中的字段路径修正生产包，再运行 validate。"
      : "核对列出的节点和同步基线，解决差异后重新预览同步。"
  };
}

function usageError(code = "CLI_USAGE") {
  throw new CliError(code, 2);
}

function parseFlags(tokens, allowed) {
  const flags = {};
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token?.startsWith("--")) usageError("CLI_INVALID_ARGUMENT");
    const name = token.slice(2);
    if (!allowed.has(name) || flags[name] !== undefined) usageError("CLI_UNKNOWN_FLAG");
    if (BOOLEAN_FLAGS.has(name)) {
      flags[name] = true;
      continue;
    }
    const value = tokens[++index];
    if (value === undefined || value.startsWith("--")) usageError("CLI_MISSING_ARGUMENT");
    flags[name] = value;
  }
  return flags;
}

function requireFlags(flags, names) {
  for (const name of names) if (typeof flags[name] !== "string" || flags[name] === "") usageError("CLI_MISSING_ARGUMENT");
}

function requireNonNegativeIntegers(flags, names) {
  for (const name of names) {
    if (!/^\d+$/.test(flags[name]) || !Number.isSafeInteger(Number(flags[name]))) usageError("CLI_INVALID_ARGUMENT");
  }
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { usageError("INVALID_JSON"); }
}

async function readJsonFile(path) {
  try { return JSON.parse(await readFile(resolve(path), "utf8")); } catch { usageError("INVALID_JSON"); }
}

function resultFromRunner(value) {
  return value && typeof value === "object" && Object.hasOwn(value, "json") ? value.json : value;
}

function schemaSupports(schema, flags) {
  const properties = schema?.properties;
  if (!properties || typeof properties !== "object") return false;
  const modeTypes = properties.modeType?.items;
  if (!modeTypes || !Object.hasOwn(modeTypes, flags.mode)) return false;
  if (!enumContains(properties.ratio, flags.ratio) || !enumContains(properties.resolution, flags.resolution)) return false;
  if (!enumContains(properties.duration, Number(flags.duration))) return false;
  const count = properties.count;
  if (!enumContains(count, Number(flags.count))) return false;
  return true;
}

function enumContains(entry, value) {
  const values = Array.isArray(entry) ? entry : entry?.enum;
  if (!Array.isArray(values)) return false;
  return values.some((candidate) => {
    if (candidate === value) return true;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const keys = Object.keys(candidate).sort();
    return keys.length === 2 && keys[0] === "displayName" && keys[1] === "value"
      && typeof candidate.displayName === "string" && candidate.displayName.length > 0
      && candidate.value === value;
  });
}

function imageReferenceCount(bundle, shot) {
  const references = new Set();
  if (shot.referenceFrameImage != null) {
    if (typeof shot.referenceFrameImage !== "string") return null;
    if (shot.referenceFrameImage.trim()) references.add(shot.referenceFrameImage.trim());
  }
  const assets = new Map(bundle.assets.map((asset) => [asset.assetId, asset]));
  for (const assetId of shot.assetRefs || []) {
    const value = assets.get(assetId)?.referenceImageUrl;
    if (value == null) continue;
    if (typeof value !== "string") return null;
    if (value.trim()) references.add(value.trim());
  }
  return references.size;
}

function schemaSupportsMode(schema, flags, bundle, shots) {
  const properties = schema?.properties;
  const modeRange = properties?.modeType?.items?.[flags.mode];
  if (!Array.isArray(modeRange) || modeRange.length !== 2
    || !modeRange.every((value) => Number.isSafeInteger(value) && value >= 0)
    || modeRange[0] > modeRange[1]) return false;
  const imageCounts = shots.map((shot) => imageReferenceCount(bundle, shot));
  if (imageCounts.some((count) => count === null)) return false;
  const referenceCount = properties.referenceCount ?? properties.referenceImages?.count ?? properties.referenceImages?.maxItems;
  const acceptsReferenceCount = (count) => Array.isArray(referenceCount)
    ? referenceCount.some((candidate) => typeof candidate === "number" && candidate === count)
    : enumContains(referenceCount, count);
  if (referenceCount !== undefined && imageCounts.some((count) => !acceptsReferenceCount(count))) return false;
  if (flags.mode === "text2video") {
    if (imageCounts.some((count) => count !== 0)) return false;
  } else if (["singleImage2video", "frames2video", "image2video"].includes(flags.mode)) {
    if (imageCounts.some((count) => count < modeRange[0] || count > modeRange[1])) return false;
  } else {
    return false;
  }
  return imageCounts.every((count) => count >= modeRange[0] && count <= modeRange[1]);
}

async function loadBundle(project, { verifyFiles = true } = {}) {
  try {
    const bundle = await loadProduction(project);
    if (verifyFiles) {
      const report = await verifyReferenceFiles(bundle);
      if (report.errors.length) throw new CliError("VALIDATION_FAILED", 1, report.errors);
      bundle.localReferenceVerification = report;
    }
    return bundle;
  } catch (error) {
    if (error instanceof SyntaxError || error?.name === "SyntaxError") throw new CliError("INVALID_JSON", 2);
    throw error;
  }
}

function isReadyHiggsfieldPreflight(value) {
  try {
    if (!value || value.status !== "ready" || value.sideEffects !== false) return false;
    const expected = value.route === "codex-plugin"
      ? preflightHiggsfield({ installedPluginIds: [value.pluginId] })
      : value.route === "official-skills"
        ? preflightHiggsfield({ installedSkillManifest: value.manifest })
        : null;
    return expected !== null && stableStringify(expected) === stableStringify(value);
  } catch {
    return false;
  }
}

async function commandHelp() {
  return { ok: true, commands: COMMANDS };
}

async function main(argv) {
  const [command, ...tokens] = argv;
  if (!command || !COMMANDS.includes(command)) usageError("CLI_UNKNOWN_COMMAND");
  if (command === "help") {
    if (tokens.length) usageError("CLI_UNKNOWN_FLAG");
    return commandHelp();
  }
  if (command === "init") {
    const flags = parseFlags(tokens, new Set(["root", "slug", "title"]));
    requireFlags(flags, ["root", "slug", "title"]);
    const { initProduction } = await import("./lib/io.mjs");
    try { return { ok: true, project: await initProduction({ root: flags.root, slug: flags.slug, title: flags.title }) }; }
    catch (error) {
      const code = error.code || error.message || "INIT_FAILED";
      throw new CliError(code, code === "INVALID_PRODUCTION_SLUG" ? 2 : 1);
    }
  }
  if (command === "higgsfield-preflight") {
    const flags = parseFlags(tokens, new Set(["available-plugins-json", "installed-plugins-json", "official-skill-candidate-json", "installed-skill-manifest-json"]));
    requireFlags(flags, ["available-plugins-json", "installed-plugins-json"]);
    return preflightHiggsfield({
      availablePluginIds: await readJsonFile(flags["available-plugins-json"]),
      installedPluginIds: await readJsonFile(flags["installed-plugins-json"]),
      officialSkillCandidate: flags["official-skill-candidate-json"] ? await readJsonFile(flags["official-skill-candidate-json"]) : undefined,
      installedSkillManifest: flags["installed-skill-manifest-json"] ? await readJsonFile(flags["installed-skill-manifest-json"]) : undefined
    });
  }
  if (command === "approve-plan") {
    const flags = parseFlags(tokens, new Set(["project", "plan", "phrase"]));
    requireFlags(flags, ["project", "plan", "phrase"]);
    const plan = await readJsonFile(flags.plan);
    const record = recordApproval(plan, flags.phrase);
    await appendNdjson(join(resolve(flags.project), "approvals.ndjson"), record);
    return record;
  }

  const projectFlags = new Set(["project"]);
  if (command === "prepare-submission" || command === "verify-submission") {
    const allowed=new Set(["project","request","model-schema",command==="prepare-submission"?"write":"preparation"]);
    const flags=parseFlags(tokens,allowed);
    requireFlags(flags,["project","request","model-schema",...(command==="verify-submission"?["preparation"]:[])]);
    const {prepareSubmission,assertSubmissionCurrent}=await import("./lib/submission.mjs");
    const input={bundle:await loadBundle(flags.project,{verifyFiles:false}),request:await readJsonFile(flags.request),modelSchema:await readJsonFile(flags["model-schema"])};
    if(command==="verify-submission") return assertSubmissionCurrent({...input,preparation:await readJsonFile(flags.preparation)});
    const preparation=await prepareSubmission(input);
    const output=flags.write?await (await import("./lib/submission-review.mjs")).saveSubmissionPreparation(input.bundle.dir,preparation):{};
    return {ok:true,written:Boolean(flags.write),preparation,...output};
  }
  if (command === "compile") projectFlags.add("write");
  if (command === "sync-libtv") projectFlags.add("apply");
  if (command === "validate" || command === "verify-libtv") {
    const flags = parseFlags(tokens, projectFlags);
    requireFlags(flags, ["project"]);
    const bundle = await loadBundle(flags.project);
    if (command === "validate") {
      const validation = validateProduction(bundle);
      if (validation.errors.length) throw new CliError("VALIDATION_FAILED", 1, validation.errors);
      return { ...validation, referenceFiles: { checked: bundle.localReferenceVerification.files.length,
        status: bundle.localReferenceVerification.files.length ? "verified-local-bytes" : "none",
        scope: "本地文件与哈希；媒体内容身份及声音一致性未验收" } };
    }
    const verification = await verifyLibTvSync({ bundle, run: createLibTvRunner() });
    if (!verification.ok) throw new CliError("LIBTV_VERIFY_FAILED", 1, verification.issues);
    return verification;
  }
  if (command === "compile") {
    const flags = parseFlags(tokens, projectFlags);
    requireFlags(flags, ["project"]);
    const bundle = compileShots(await loadBundle(flags.project));
    if (flags.write) {
      await writeJsonAtomic(join(bundle.dir, "shots.json"), bundle.shots);
      await saveProject(bundle);
    }
    return { ok: true, project: bundle.dir, bundle };
  }
  if (command === "review") {
    const flags = parseFlags(tokens, new Set(["project", "write", "draft"]));
    requireFlags(flags, ["project"]);
    const bundle = await loadBundle(flags.project);
    const { buildProductionDraftReview, buildProductionReview } = await import("./lib/review.mjs");
    const { html, ...summary } = flags.draft ? buildProductionDraftReview(bundle) : buildProductionReview(bundle);
    const outputPath = join(bundle.dir, flags.draft ? "review-draft.html" : "review.html");
    if (flags.write) await writeFile(outputPath, html, "utf8");
    return { ok: true, written: Boolean(flags.write), outputPath, ...summary };
  }
  if (command === "revise-shot") {
    const flags = parseFlags(tokens, new Set(["project", "shot", "field", "value-json", "reason", "invalidated-plan"]));
    requireFlags(flags, ["project", "shot", "field", "value-json", "reason"]);
    // A broken binding must remain editable even when its old file is missing.
    const bundle = await loadBundle(flags.project, { verifyFiles: false });
    const revised = reviseShot({ bundle, shotId: flags.shot, field: flags.field, value: parseJson(flags["value-json"]), reason: flags.reason, invalidatedPlanId: flags["invalidated-plan"] });
    try {
      await writeJsonAtomic(join(revised.bundle.dir, "shots.json"), revised.bundle.shots);
      await saveProject(revised.bundle);
      await appendNdjson(join(revised.bundle.dir, "iterations.ndjson"), revised.event);
    } catch (error) {
      throw new CliError(`${error.code || "WRITE_FAILED"}_MANUAL_RECONCILIATION_REQUIRED`);
    }
    return revised.event;
  }
  if (command === "sync-libtv") {
    const flags = parseFlags(tokens, projectFlags);
    requireFlags(flags, ["project"]);
    const bundle = await loadBundle(flags.project);
    const run = createLibTvRunner();
    if (flags.apply) return applyLibTvSync({ bundle, run, saveProject });
    const remote = await inspectLibTv({ bundle, run });
    const operations = planLibTvSync({ bundle, remote });
    const conflicts = operations.filter((operation) => operation.kind === "conflict");
    if (conflicts.length) throw new CliError("LIBTV_SYNC_CONFLICT", 1, conflicts);
    return { ok: true, operations, remote };
  }
  if (command === "plan-generation") {
    const flags = parseFlags(tokens, new Set(["project", "provider", "model", "mode", "shots", "ratio", "resolution", "duration", "count", "initial-attempts", "max-paid-retries", "known-price-or-credits", "preflight"]));
    requireFlags(flags, ["project", "provider", "model", "mode", "shots", "ratio", "resolution", "duration", "count", "initial-attempts", "max-paid-retries"]);
    requireNonNegativeIntegers(flags, ["duration", "count", "initial-attempts", "max-paid-retries"]);
    if (flags.provider === "libtv" && flags.preflight) usageError("CLI_UNKNOWN_FLAG");
    const bundle = await loadBundle(flags.project);
    const rawShotIds = flags.shots.split(",");
    if (!rawShotIds.length || rawShotIds.some((id) => !id.trim())) usageError("CLI_INVALID_ARGUMENT");
    const shotIds = rawShotIds.map((id) => id.trim());
    if (new Set(shotIds).size !== shotIds.length) usageError("CLI_INVALID_ARGUMENT");
    const validation = validateProduction(bundle);
    if (validation.errors.length) throw new CliError("VALIDATION_FAILED", 1, validation.errors);
    const selected = bundle.shots.filter((shot) => shotIds.includes(shot.shotId));
    if (selected.length !== shotIds.length || selected.some((shot) => !shot.imageGenerationPrompt || !shot.videoMotionPrompt || shot.qaStatus !== "validated")) throw new CliError("COMPILED_PROMPTS_REQUIRED");
    const recomputed = compileShots(bundle);
    const recomputedById = new Map(recomputed.shots.map((shot) => [shot.shotId, shot]));
    if (selected.some((shot) => {
      const fresh = recomputedById.get(shot.shotId);
      return !fresh || fresh.imageGenerationPrompt !== shot.imageGenerationPrompt || fresh.videoMotionPrompt !== shot.videoMotionPrompt;
    })) throw new CliError("COMPILED_PROMPTS_REQUIRED");
    const scope = computeGenerationScope(bundle, shotIds);
    if (flags.provider === "libtv") {
      let schemaResult;
      try {
        schemaResult = resultFromRunner(await createLibTvRunner()(["model", flags.model], { cwd: bundle.dir }));
      } catch (error) {
        if (error?.code === "GENERATION_COMMAND_BLOCKED" || error?.message === "GENERATION_COMMAND_BLOCKED") throw error;
        throw new CliError("MODEL_SCHEMA_UNVERIFIED");
      }
      if (schemaResult?.modality !== "video" || !schemaSupports(schemaResult.schema, flags) || !schemaSupportsMode(schemaResult.schema, flags, bundle, selected)) throw new CliError("MODEL_SCHEMA_UNVERIFIED");
    } else if (flags.provider === "higgsfield") {
      if (!flags.preflight) usageError("CLI_MISSING_ARGUMENT");
      const preflight = await readJsonFile(flags.preflight);
      if (!isReadyHiggsfieldPreflight(preflight)) throw new CliError("HIGGSFIELD_PLUGIN_NOT_READY");
    } else throw new CliError("PROVIDER_UNSUPPORTED");
    return createGenerationPlan({ provider: flags.provider, model: flags.model, mode: flags.mode, ...scope, ratio: flags.ratio, resolution: flags.resolution, duration: Number(flags.duration), count: Number(flags.count), initialAttempts: Number(flags["initial-attempts"]), maxPaidRetries: Number(flags["max-paid-retries"]), knownPriceOrCredits: flags["known-price-or-credits"] === undefined ? null : parseJson(flags["known-price-or-credits"]), now: new Date() });
  }
  if (command === "prepare-higgsfield-handoff") {
    const flags = parseFlags(tokens, new Set(["project", "plan", "approval", "preflight"]));
    requireFlags(flags, ["project", "plan", "approval", "preflight"]);
    return buildHiggsfieldHandoff({ bundle: await loadBundle(flags.project), plan: await readJsonFile(flags.plan), approval: await readJsonFile(flags.approval), preflight: await readJsonFile(flags.preflight) });
  }
  usageError("CLI_UNKNOWN_COMMAND");
}

try {
  const value = await main(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(value)}\n`);
} catch (error) {
  const candidate = error?.code || error?.message;
  const code = isErrorCode(candidate) ? candidate : "CLI_FAILED";
  process.stderr.write(`${code}\n`);
  const diagnostics = diagnosticSummary(error, code);
  if (diagnostics) process.stderr.write(`${JSON.stringify(diagnostics)}\n`);
  process.exitCode = error instanceof CliError ? error.exitCode : 1;
}

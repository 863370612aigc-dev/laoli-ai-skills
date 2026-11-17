import { mkdir, open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { assertAssetImageRequest, createAssetImagePlan, recordAssetImageApproval } from "./lib/asset-plan.mjs";
import { assertAssetProduction, executeAssetImage, recoverAssetImage } from "./lib/asset-executor.mjs";
import { readJson } from "./lib/io.mjs";
import { createLibTvRunner } from "./lib/libtv-runner.mjs";

const HELP = {
  commands: {
    plan: "--project <production-dir> --request <request.json>",
    approve: "--project <production-dir> --plan <plan.json> --phrase <exact-phrase>",
    execute: "--project <production-dir> --request <request.json> --plan <plan.json> --approval <approval.json>",
    recover: "--project <production-dir> --plan <plan.json>"
  },
  scope: "单张原创人物参考图；Lib Image 或 Lib Image 2.5 Pro / 3:4 / 2K / high；1 次尝试，0 自动重试。",
  notes: "报价、预算和目标须填写后才能建计划；execute 是唯一收费入口。recover 仅查询/下载。不会批准或锁定角色，不会修改剧本。"
};

function flags(tokens, required) {
  const values = {};
  for (let i = 0; i < tokens.length; i += 2) {
    const name = tokens[i]?.replace(/^--/, "");
    if (!tokens[i]?.startsWith("--") || !required.includes(name) || name in values
      || !tokens[i + 1] || tokens[i + 1].startsWith("--")) throw new Error("ASSET_IMAGE_CLI_USAGE");
    values[name] = tokens[i + 1];
  }
  if (required.some((name) => !values[name])) throw new Error("ASSET_IMAGE_CLI_USAGE");
  return values;
}

async function saveImmutable(root, category, filename, data) {
  const base = join(root, ".asset-generation");
  const dir = join(base, category);
  await mkdir(dir, { recursive: true });
  // Immutable approval/plan files must stay inside this production, including
  // on machines where a previous process left a junction at the output path.
  if (await realpath(base) !== base || await realpath(dir) !== dir) throw new Error("ASSET_IMAGE_LEDGER_PATH_INVALID");
  const path = join(dir, filename);
  let file;
  try { file = await open(path, "wx"); }
  catch (error) { if (error.code === "EEXIST") throw new Error("ASSET_IMAGE_RECORD_EXISTS"); throw error; }
  try { await file.writeFile(`${JSON.stringify(data, null, 2)}\n`); await file.sync(); }
  finally { await file.close(); }
  return path;
}

export async function main(argv, { readOnlyRunner = createLibTvRunner(), execute = executeAssetImage, recover = recoverAssetImage } = {}) {
  const [command = "help", ...tokens] = argv;
  if (command === "help" && !tokens.length) return HELP;
  if (command === "plan") {
    const f = flags(tokens, ["project", "request"]);
    const request = await readJson(resolve(f.request));
    const root = await assertAssetProduction(f.project, request);
    // Invalid/incomplete requests are rejected locally, before a model query.
    assertAssetImageRequest(request);
    const response = await readOnlyRunner(["model", request.modelName], { cwd: root });
    const plan = createAssetImagePlan(request, { modelSchema: response.json ?? response });
    const path = await saveImmutable(root, "plans", `${plan.planId}.json`, plan);
    return { planId: plan.planId, path, plan, approvalPhrase: `批准人物图 ${plan.planId}`, executable: false };
  }
  if (command === "approve") {
    const f = flags(tokens, ["project", "plan", "phrase"]);
    const plan = await readJson(resolve(f.plan));
    const approval = recordAssetImageApproval(plan, f.phrase);
    const root = await assertAssetProduction(f.project, plan.request);
    const path = await saveImmutable(root, "approvals", `${plan.planId}.json`, approval);
    return { path, approval, generated: false };
  }
  if (command === "execute") {
    const f = flags(tokens, ["project", "request", "plan", "approval"]);
    const [request, plan, approval] = await Promise.all([f.request, f.plan, f.approval].map((p) => readJson(resolve(p))));
    return execute({ projectDir: f.project, request, plan, approval });
  }
  if (command === "recover") {
    const f = flags(tokens, ["project", "plan"]);
    return recover({ projectDir: f.project, plan: await readJson(resolve(f.plan)) });
  }
  throw new Error("ASSET_IMAGE_CLI_USAGE");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.stdout.write(`${JSON.stringify(await main(process.argv.slice(2)))}\n`); }
  catch (error) {
    const code = /^[A-Z][A-Z0-9_]*$/.test(error?.message || "") ? error.message : "ASSET_IMAGE_CLI_FAILED";
    process.stderr.write(`${code}\n`);
    process.exitCode = 1;
  }
}

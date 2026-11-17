import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

const JSON_FILES = ["project.json", "assets.json", "scenes.json", "shots.json"];

function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key])]));
  }
  return value;
}

export function stableStringify(value) {
  return JSON.stringify(normalize(value));
}

export function hashJson(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

export async function writeJsonAtomic(path, value) {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporaryPath, path);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function readNdjson(path) {
  const text = await readFile(path, "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function toDirectoryPath(dir) {
  return dir instanceof URL ? fileURLToPath(dir) : resolve(String(dir));
}

export async function initProduction({ root, slug, title }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("INVALID_PRODUCTION_SLUG");
  await mkdir(root, { recursive: true });
  const dir = join(root, slug);
  if (await exists(dir)) throw new Error("PRODUCTION_ALREADY_EXISTS");
  await mkdir(dir, { recursive: false });
  await writeJsonAtomic(join(dir, "project.json"), {
    schemaVersion: 1,
    slug,
    title,
    state: "DRAFT",
    brief: { approved: false, commercial: false },
    libtv: { projectUuid: null, groupNodeKey: null, nodes: {}, lastSyncedRowsHash: null }
  });
  await Promise.all([
    writeFile(join(dir, "brief.md"), `# ${title}\n`, "utf8"),
    ...["assets.json", "scenes.json", "shots.json"].map((name) => writeJsonAtomic(join(dir, name), [])),
    writeFile(join(dir, "iterations.ndjson"), "", "utf8"),
    writeFile(join(dir, "approvals.ndjson"), "", "utf8")
  ]);
  return dir;
}

export async function loadProduction(dir) {
  const resolvedDir = toDirectoryPath(dir);
  const [project, assets, scenes, shots, briefMarkdown, iterations, approvals] = await Promise.all([
    ...JSON_FILES.map((name) => readJson(join(resolvedDir, name))),
    readFile(join(resolvedDir, "brief.md"), "utf8"),
    readNdjson(join(resolvedDir, "iterations.ndjson")),
    readNdjson(join(resolvedDir, "approvals.ndjson"))
  ]);
  return { dir: resolvedDir, project, briefMarkdown, assets, scenes, shots, iterations, approvals };
}

export async function saveProject(bundle) {
  await writeJsonAtomic(join(bundle.dir, "project.json"), bundle.project);
}

export async function appendNdjson(path, record) {
  await appendFile(path, `${JSON.stringify(record)}\n`, "utf8");
}

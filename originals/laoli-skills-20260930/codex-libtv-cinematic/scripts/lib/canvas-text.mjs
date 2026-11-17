import { stableStringify } from "./io.mjs";
import { validateProduction } from "./validate.mjs";

const NOT_PROVIDED = "未提供";
const KIND_LABELS = { character: "角色", location: "地点", prop: "道具" };
const REFERENCE_ROLE_LABELS = {
  identity: "身份",
  wardrobe: "服装",
  space: "空间",
  material: "材质",
  lighting: "灯光",
  shape: "形状",
  state: "状态",
  style: "风格"
};
const RIGHTS_LABELS = { owned: "自有", licensed: "已授权", unknown: "未知" };

function safeJson(value) {
  try {
    return stableStringify(value) || NOT_PROVIDED;
  } catch {
    return NOT_PROVIDED;
  }
}

function display(value, emptyLabel = NOT_PROVIDED) {
  if (value === undefined || value === null || value === "") return emptyLabel;
  if (Array.isArray(value)) return value.length ? value.map((item) => display(item)).join("、") : emptyLabel;
  if (typeof value === "object") return Object.keys(value).length ? safeJson(value) : emptyLabel;
  return String(value);
}

function displayBoolean(value) {
  if (typeof value !== "boolean") return NOT_PROVIDED;
  return value ? "是" : "否";
}

function displayBinding(value) {
  return display(value, "未绑定");
}

function displayMapped(value, labels) {
  if (Array.isArray(value)) return value.length ? value.map((item) => displayMapped(item, labels)).join("、") : NOT_PROVIDED;
  if (typeof value === "string" && labels[value]) return `${labels[value]}（${value}）`;
  return display(value);
}

function renderAsset(asset, index) {
  return [
    `资产 ${index + 1}`,
    `身份：${display(asset?.name)}`,
    `类型：${displayMapped(asset?.kind, KIND_LABELS)}`,
    `资产 ID：${display(asset?.assetId)}`,
    `描述：${display(asset?.descriptor)}`,
    `状态：${display(asset?.state)}`,
    `参考职责：${displayMapped(asset?.referenceRoles, REFERENCE_ROLE_LABELS)}`,
    `参考 URL：${display(asset?.referenceImageUrl)}`,
    `权利状态：${displayMapped(asset?.rightsStatus, RIGHTS_LABELS)}`,
    `已锁定：${displayBoolean(asset?.locked)}`,
    `LibTV 绑定：${displayBinding(asset?.libtvNodeKey)}`,
    `提供方绑定：${displayBinding(asset?.providerBindings)}`
  ].join("\n");
}

function renderScene(scene, index) {
  return [
    `场景 ${index + 1}`,
    `场景 ID：${display(scene?.sceneId)}`,
    `地点资产 ID：${display(scene?.locationAssetId)}`,
    `时间与天气：${display(scene?.timeWeather)}`,
    `地标：${display(scene?.landmarks)}`,
    `画面方向：${display(scene?.screenDirection)}`,
    `主体距离：${display(scene?.subjectDistances)}`,
    `轴线规则：${display(scene?.axisRule)}`,
    `摄影机区域：${display(scene?.cameraZone)}`,
    `主光：${display(scene?.keyLight)}`,
    `色板：${display(scene?.palette)}`,
    `连续性基线：${display(scene?.continuityBaseline)}`,
    `已锁定：${displayBoolean(scene?.locked)}`
  ].join("\n");
}

function renderList(title, records, renderRecord) {
  const sections = [title, `${title.replace("表", "")}总数：${records.length}`];
  if (!records.length) sections.push(`${title.replace("表", "")}记录：${NOT_PROVIDED}`);
  else sections.push(...records.map(renderRecord));
  return sections.join("\n\n");
}

function renderIssues(title, issues) {
  if (!issues.length) return `${title}：无`;
  return [`${title}：`, ...issues.map((issue) => `- [${display(issue?.code)}] ${display(issue?.path)}：${display(issue?.message)}`)].join("\n");
}

function renderQa(bundle) {
  const project = bundle?.project && typeof bundle.project === "object" ? bundle.project : {};
  const shots = Array.isArray(bundle?.shots) ? bundle.shots : [];
  const validation = validateProduction(bundle);
  const targetDuration = project.brief?.targetDurationSeconds;
  const durationsKnown = shots.every((shot) => typeof shot?.durationSeconds === "number" && Number.isFinite(shot.durationSeconds));
  const totalDuration = durationsKnown ? shots.reduce((sum, shot) => sum + shot.durationSeconds, 0) : null;
  const difference = typeof targetDuration === "number" && Number.isFinite(targetDuration) && totalDuration !== null
    ? targetDuration - totalDuration
    : null;
  const versions = shots.length
    ? shots.map((shot) => `${display(shot?.shotId)}=${display(shot?.version)}`).join("、")
    : NOT_PROVIDED;
  return [
    "质量状态",
    "本地校验：已运行结构校验",
    "远端读回：同步后待单独核对",
    `项目 schema 版本：${display(project.schemaVersion)}`,
    `镜头总数：${shots.length}`,
    `已标记校验镜头：${shots.filter((shot) => shot?.qaStatus === "validated").length}`,
    `目标时长（秒）：${display(targetDuration)}`,
    `分镜总时长（秒）：${display(totalDuration)}`,
    `待确认差额（秒）：${display(difference)}`,
    `镜头版本：${versions}`,
    renderIssues("校验错误", validation.errors),
    renderIssues("校验警告", validation.warnings)
  ].join("\n");
}

export function renderCanvasTextDocuments(bundle) {
  const assets = Array.isArray(bundle?.assets) ? bundle.assets : [];
  const scenes = Array.isArray(bundle?.scenes) ? bundle.scenes : [];
  return {
    assets: [renderList("资产表", assets, renderAsset)],
    scenes: [renderList("场景表", scenes, renderScene)],
    qa: [renderQa(bundle)]
  };
}

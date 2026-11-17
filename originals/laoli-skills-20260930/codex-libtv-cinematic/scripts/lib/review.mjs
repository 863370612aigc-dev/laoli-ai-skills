import { hashJson } from "./io.mjs";
import { buildCanvasDocuments, toLibTvRows } from "./libtv-sync.mjs";
import { compileImagePrompt, compileVideoPrompt } from "./compile.mjs";
import { renderCanvasTextDocuments } from "./canvas-text.mjs";
import { validateProduction } from "./validate.mjs";
import { resolveShotReferences } from "./reference-media.mjs";

const DRAFT_PENDING_CODES = new Set([
  "BRIEF_NOT_APPROVED", "ASSET_NOT_LOCKED", "SCENE_NOT_LOCKED", "UNKNOWN_COMMERCIAL_RIGHTS"
]);
const DRAFT_DOCUMENT_SPECS = {
  brief: { label: "Project Brief", type: "text", field: "content" },
  assets: { label: "Asset Bible", type: "text", field: "content" },
  scenes: { label: "Scene Bible", type: "text", field: "content" },
  storyboard: { label: "Master Storyboard", type: "script", field: "rows" },
  qa: { label: "QA Status", type: "text", field: "content" }
};

const escapeHtml = value => String(value ?? "未提供").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
const pre = value => `<pre>${escapeHtml(value)}</pre>`;
const field = (label, value) => `<div><dt>${label}</dt><dd>${escapeHtml(value || "未提供")}</dd></div>`;

const PURPOSES = {identity:"身份",wardrobe:"服装",space:"空间",lighting:"灯光",shape:"形状",material:"材质",state:"状态",style:"风格",voice:"声音"};
const MEDIA = {image:"图片",video:"视频",audio:"音频"};
const purposeName = purpose => `${PURPOSES[purpose] || purpose}（${purpose}）`;
function referenceText(ref) {
  return `${ref.referenceId} v${ref.version} · ${MEDIA[ref.mediaType] || ref.mediaType} · ${purposeName(ref.purpose)}\n文件：${ref.file.path}\nSHA-256：${ref.file.sha256}`;
}
function voiceText(profile) {
  return `${profile.voiceId} v${profile.version} · ${profile.language}\n声音描述：${profile.description}\n语速：${profile.pace.description}；${profile.pace.syllablesPerSecond} 音节/秒（目标值）\n发音规则：${profile.pronunciationRules.map(rule => `${rule.text} → ${rule.pronunciation}`).join("；") || "无特殊规则"}\n声音一致性未验收；文字规范与实际听感须分开审阅。`;
}
function mediaFields(shot, bundle) {
  const refs = resolveShotReferences({shot, assets:bundle.assets});
  const assets = new Map(bundle.assets.map(asset => [asset.assetId, asset]));
  const references = refs.length ? refs.map(ref => `${assets.get(ref.assetId).name}（${ref.assetId}）\n${referenceText(ref)}`).join("\n\n")
    : "本镜尚未建立具体文件版本绑定；旧参考 URL 不能替代本地文件核验。";
  const voices = [...new Set((shot.dialogue || []).map(line => line.speakerAssetId))].map(assetId => {
    const asset = assets.get(assetId);
    const profile = bundle.project.voiceProfiles?.find(item => item.voiceId === asset?.voiceProfileId);
    return `${asset?.name || assetId}：${profile ? voiceText(profile) : "尚无声音主档；声音一致性未验收"}`;
  }).join("\n\n");
  const checked = refs.length && refs.every(ref => bundle.localReferenceVerification?.files?.some(file =>
    file.assetId === ref.assetId && file.referenceId === ref.referenceId && file.version === ref.version
    && file.path === ref.file.path && file.sha256 === ref.file.sha256));
  return field("参考素材绑定", references)
    + field("文件核验边界", checked ? "本次本地读取已核对文件与 SHA-256。内容身份、用途是否正确及媒体质量仍需人工审阅。" : "文件内容哈希尚未核验；此处仅展示结构关联。通过 CLI 重新生成审阅页可核验当前文件。")
    + field("角色声音主档", voices || "本镜无对白；声音一致性未验收。");
}
function mediaCatalog(bundle) {
  const entries = bundle.assets.flatMap(asset => (asset.referenceMedia || []).map(ref => {
    const usage = bundle.shots.flatMap(shot => (shot.referenceBindings || []).filter(binding => binding.assetId === asset.assetId
      && binding.referenceId === ref.referenceId && binding.version === ref.version).map(binding => `${shot.shotId} / ${purposeName(binding.purpose)}`));
    return `${asset.name}（${asset.assetId}）\n${ref.referenceId} v${ref.version} · ${MEDIA[ref.mediaType]}\n文件：${ref.file.path}\nSHA-256：${ref.file.sha256}\n允许用途：${ref.roles.map(purposeName).join("、")}\n使用镜头：${usage.join("；") || "未使用"}`;
  }));
  const voices = (bundle.project.voiceProfiles || []).map(profile => `${voiceText(profile)}\n关联角色：${bundle.assets.filter(asset => asset.voiceProfileId === profile.voiceId).map(asset => asset.name).join("、") || "未绑定"}`);
  if (!entries.length && !voices.length) return "";
  return `<section id="media" class="document"><div class="section-heading"><p class="eyebrow">LOCAL MEDIA & VOICE</p><h2>参考文件与声音主档</h2></div>${pre([...entries,...voices].join("\n\n"))}</section>`;
}

function directionFields(shot, assets) {
  if (!shot.direction) return field("导演核验", "尚无结构化时间线和首尾状态，本镜未进行这些核验。");
  const names = new Map(assets.map(asset => [asset.assetId, asset.name]));
  const direction = shot.direction;
  const snapshots = edge => direction.continuity[edge].map(item =>
    `${names.get(item.assetId) || item.assetId}：${Object.entries(item.values).map(([key, value]) => `${key}=${value}`).join("；")}`
  ).join("\n");
  const acting = direction.acting.map(actor =>
    `${names.get(actor.assetId) || actor.assetId}：目的 ${actor.intention}；阻力 ${actor.obstacle}；策略 ${actor.tactic}。\n可见行为：${actor.behavior}；视线：${actor.gazeTarget}；情绪：${actor.startEmotion} → ${actor.endEmotion}。\n未说出的意图：${actor.subtext}`
  ).join("\n\n");
  const link = direction.continuity.fromShotId
    ? `核对来源：${direction.continuity.fromShotId}`
    : "独立首帧，未声明跨镜衔接";
  return field("动作时间线", direction.timeline.map(segment => `${segment.startSeconds}–${segment.endSeconds} 秒：${segment.action}`).join("\n"))
    + field("角色行为", acting || "无角色表演条目")
    + field("首帧状态", snapshots("entry"))
    + field("结束状态", snapshots("exit"))
    + field("衔接检查", `${link}。${direction.continuity.resetReason ? `显式重置，需审阅：${direction.continuity.resetReason}` : "按填写的状态值核对；仍需检查文字描述和生成结果。"}`);
}

function validationFailure(issues) {
  const error = new Error("VALIDATION_FAILED");
  error.code = "VALIDATION_FAILED";
  error.issues = issues;
  return error;
}

function prepareDraftBundle(bundle) {
  const validation = validateProduction(bundle);
  const pending = validation.errors.filter(issue => DRAFT_PENDING_CODES.has(issue.code));
  const blocking = validation.errors.filter(issue => !DRAFT_PENDING_CODES.has(issue.code));
  if (!Array.isArray(bundle.shots) || bundle.shots.length === 0) {
    blocking.push({ level: "error", code: "SHOTS_REQUIRED", path: "shots", message: "制作草案至少需要一个镜头" });
  }
  if (blocking.length) throw validationFailure(blocking);

  const scenes = new Map(bundle.scenes.map(scene => [scene.sceneId, scene]));
  const shots = bundle.shots.map(shot => {
    const scene = scenes.get(shot.sceneId);
    return {
      ...structuredClone(shot),
      imageGenerationPrompt: compileImagePrompt({ shot, scene, assets: bundle.assets }),
      videoMotionPrompt: compileVideoPrompt({ shot, scene, assets: bundle.assets, voiceProfiles: bundle.project.voiceProfiles })
    };
  });
  return { bundle: { ...structuredClone(bundle), shots }, pendingApprovals: pending.length };
}

function buildDraftDocuments(bundle) {
  const { slug } = bundle.project;
  const prefix = `[C2L:${slug}]`;
  const rows = toLibTvRows(bundle);
  const values = {
    brief: [bundle.briefMarkdown],
    ...renderCanvasTextDocuments(bundle),
    storyboard: rows
  };
  return Object.entries(DRAFT_DOCUMENT_SPECS).map(([key, spec]) => ({
    key,
    ...spec,
    scope: key === "storyboard" ? "project" : "group",
    name: `${prefix} ${spec.label}`,
    value: values[key],
    hash: hashJson(values[key])
  }));
}

// This is an inert, offline snapshot. Source text is never parsed as HTML/Markdown.
function renderProductionReview(bundle, { draft = false, pendingApprovals = 0 } = {}) {
  const documents = draft ? buildDraftDocuments(bundle) : buildCanvasDocuments(bundle);
  const byKey = Object.fromEntries(documents.map(document => [document.key, document]));
  const rows = toLibTvRows(bundle);
  const totalSeconds = bundle.shots.reduce((total, shot) => total + shot.durationSeconds, 0);
  const targetSeconds = bundle.project.brief.targetDurationSeconds;
  const durationNote = totalSeconds === targetSeconds
    ? `分镜总时长与目标一致：${totalSeconds} 秒。`
    : `时长待确认：目标 ${targetSeconds} 秒，当前分镜 ${totalSeconds} 秒，相差 ${Math.abs(targetSeconds - totalSeconds)} 秒。`;
  const catalog = mediaCatalog(bundle);
  const documentHashes = documents.map(({ key, hash }) => ({ key, hash }));
  const snapshotHash = hashJson(catalog ? {documents:documentHashes, catalog, files:bundle.localReferenceVerification?.files || []} : documentHashes);
  const projectUuid = bundle.project.libtv?.projectUuid;
  const canvasLink = typeof projectUuid === "string" && /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(projectUuid)
    ? `<a class="canvas-link" href="https://www.liblib.tv/canvas?projectId=${encodeURIComponent(projectUuid)}" target="_blank" rel="noopener noreferrer">打开目标画布 ↗</a>` : "";
  let elapsed = 0;
  const shots = rows.map((row, index) => {
    const source = bundle.shots[index];
    const start = elapsed;
    elapsed += row.durationSeconds;
    return `<article class="shot" id="shot-${index + 1}">
      <header class="shot-heading"><span class="shot-number">${String(index + 1).padStart(2, "0")}</span><div><p class="eyebrow">${escapeHtml(source.shotId)} · ${start}–${elapsed} 秒 · v${source.version}</p><h3>${escapeHtml(source.beat)}</h3></div><span class="duration">${row.durationSeconds} 秒</span></header>
      <dl class="shot-grid">${field("第一帧", source.firstFrame)}${field("人物与调度", source.blocking)}${field("景别与摄影机", `${source.shotSize}；${source.camera}`)}${field("表演", source.performance)}${field("场景", row.sceneTags)}${field("光线", row.lightingAndAtmosphere)}${field("对白", row.dialogue || "无对白")}${field("声音", row.audioEffects)}${directionFields(source, bundle.assets)}${mediaFields(source, bundle)}</dl>
      <details><summary>${draft ? "图像提示词（草稿）" : "图像提示词"}</summary>${pre(row.imageGenerationPrompt)}</details>
      <details><summary>${draft ? "视频提示词（草稿）" : "视频提示词"}</summary>${pre(row.videoMotionPrompt)}</details>
    </article>`;
  }).join("\n");
  const documentSection = (key, title, subtitle) => `<section id="${key}" class="document"><div class="section-heading"><p class="eyebrow">${subtitle}</p><h2>${title}</h2></div>${pre(byKey[key].value.join("\n\n"))}</section>`;
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(bundle.project.title)} · ${draft ? "制作草案·待确认" : "创作审阅"}</title>
<style>
:root{--paper:#f6f2e9;--surface:#fffdf7;--ink:#203329;--muted:#66736b;--line:#dad6c9;--accent:#657646;--warning:#a06b32;--body:"Microsoft YaHei",system-ui,sans-serif;--display:"STFangsong","FangSong",Georgia,serif;--mono:Consolas,monospace}
*{box-sizing:border-box}html{scroll-padding-top:24px}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.8 var(--body)}a{color:inherit}a:focus-visible,summary:focus-visible{outline:3px solid var(--warning);outline-offset:5px}header.masthead{max-width:1280px;margin:auto;padding:44px 40px 28px;border-bottom:1px solid var(--line)}.masthead-top{display:flex;justify-content:space-between;gap:20px;align-items:center}.brand{font-size:14px;letter-spacing:.14em}.canvas-link{font-size:13px;text-underline-offset:5px}.eyebrow{color:var(--muted);font:12px/1.6 var(--mono);letter-spacing:.03em;margin:0 0 10px;overflow-wrap:anywhere}h1{font:normal clamp(30px,4vw,50px)/1.3 var(--display);margin:30px 0 18px;overflow-wrap:anywhere}h2{font:normal 29px/1.5 var(--display);margin:0}h3{font-size:18px;line-height:1.6;margin:0;overflow-wrap:anywhere}.facts{display:flex;flex-wrap:wrap;gap:10px 28px;color:var(--muted);font-size:13px}.facts strong{color:var(--ink);font-size:20px;margin-right:5px}.notice{margin-top:24px;padding:12px 18px;background:var(--surface);border-left:3px solid var(--warning);font-size:14px}.notice p{margin:2px 0}.notice small{color:var(--muted)}.workspace{display:grid;grid-template-columns:170px minmax(0,1fr);gap:36px;max-width:1280px;margin:auto;padding:32px 40px 64px}.contents{align-self:start;position:sticky;top:28px}.contents p{font-size:12px;color:var(--muted);margin:0 0 16px}.contents a{display:block;text-decoration:none;border-left:2px solid var(--line);padding:9px 0 9px 15px;font-size:14px}.contents a:hover{border-color:var(--accent);background:var(--surface)}main{min-width:0}.section-heading{margin-bottom:20px}.document{margin-bottom:44px;scroll-margin-top:28px}.document>pre{background:var(--surface);border:1px solid var(--line);padding:26px;margin:0}.shot{border:1px solid var(--line);background:var(--surface);padding:24px;margin-bottom:22px}.shot-heading{display:flex;gap:18px;align-items:start;padding-bottom:20px;border-bottom:1px solid var(--line)}.shot-heading>div{flex:1;min-width:0}.shot-number{font:40px/1 var(--display);color:var(--accent);padding-top:5px}.duration{font:12px/1.5 var(--mono);white-space:nowrap;padding:5px 8px;border:1px solid var(--line)}.shot-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px 26px;margin:24px 0}.shot-grid>div{min-width:0}dt{font-size:12px;color:var(--muted);margin-bottom:5px}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.95 var(--body);max-width:100%;margin:16px 0 0}details{border-top:1px solid var(--line);padding:13px 0}summary{cursor:pointer;font-size:14px;color:var(--accent)}details pre{font-size:13px;color:var(--ink)}footer{border-top:1px solid var(--line);padding-top:20px;font-size:12px;color:var(--muted);overflow-wrap:anywhere}footer code{font:11px var(--mono)}
@media(max-width:700px){header.masthead{padding:24px 20px}.masthead-top{flex-wrap:wrap}.workspace{display:block;padding:20px}.contents{position:static;display:flex;flex-wrap:wrap;gap:4px 12px;margin-bottom:30px}.contents p{width:100%;margin-bottom:4px}.contents a{border:0;padding:5px 0;font-size:13px}.shot{padding:18px}.shot-heading{gap:12px}.shot-number{font-size:32px}.duration{display:none}.shot-grid{grid-template-columns:1fr;gap:16px}.document>pre{padding:18px}.facts{gap:6px 18px}h2{font-size:25px}}
@media print{body{background:white}.contents,.canvas-link{display:none}.workspace{display:block;padding:20px}.shot{break-inside:avoid}details pre{display:block}header.masthead{padding:20px}.notice{border:1px solid var(--line)}}
</style></head><body>
<header class="masthead"><div class="masthead-top"><span class="brand">${draft ? "制作草案·待确认 / DRAFT REVIEW" : "创作审阅 / STORY REVIEW"}</span>${canvasLink}</div><h1>${escapeHtml(bundle.project.title)}</h1><div class="facts"><span><strong>${rows.length}</strong>个镜头</span><span><strong>${totalSeconds}</strong>秒分镜</span><span><strong>${bundle.assets.length}</strong>项资产</span><span><strong>${bundle.scenes.length}</strong>个场景</span></div><div class="notice"><p>${escapeHtml(draft ? `制作草案·待确认：${pendingApprovals} 项待确认。${durationNote}` : durationNote)}</p><small>${draft ? "本页只用于确认 Brief、资产授权/锁定和场景锁定；提示词为临时草稿，不会写回生产包或触发 LibTV。" : "本页是本地分镜审阅稿；图片、视频与成片尚未验收。请先检查故事覆盖、人物一致性和镜头衔接。"}</small></div></header>
<div class="workspace"><nav class="contents" aria-label="审阅目录"><p>审阅顺序</p><a href="#brief">创作简报</a><a href="#assets">角色与资产</a><a href="#scenes">场景与空间</a>${catalog ? '<a href="#media">参考文件与声音主档</a>' : ''}<a href="#storyboard">逐镜分镜</a><a href="#qa">检查与待确认</a></nav><main>
${documentSection("brief", "创作简报", "BRIEF")}
${documentSection("assets", "角色与资产", "ASSETS")}
${documentSection("scenes", "场景与空间", "SCENES")}
${catalog}
<section id="storyboard" class="document"><div class="section-heading"><p class="eyebrow">STORYBOARD</p><h2>逐镜分镜</h2></div>${shots}</section>
${documentSection("qa", "检查与待确认", "REVIEW CHECKS")}
<footer>${draft ? "此页面是制作草案快照；确认待处理项后再回到正式校验和编译。" : "此页面为生成时的内容快照。脚本或镜头修改后，请重新生成审阅页。"}<br>版本标记 <code>${snapshotHash}</code></footer>
</main></div></body></html>`;
  return { html, snapshotHash, shotCount: rows.length, totalSeconds, targetSeconds };
}

export function buildProductionReview(bundle) {
  return renderProductionReview(bundle);
}

export function buildProductionDraftReview(bundle) {
  const prepared = prepareDraftBundle(bundle);
  return {
    ...renderProductionReview(prepared.bundle, { draft: true, pendingApprovals: prepared.pendingApprovals }),
    mode: "draft",
    pendingApprovals: prepared.pendingApprovals
  };
}

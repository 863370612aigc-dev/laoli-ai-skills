import {mkdir,realpath,lstat,readFile,writeFile} from "node:fs/promises";
import {join,relative,isAbsolute,win32} from "node:path";

const escape = value => String(value ?? "未提供").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const pre = value => `<pre>${escape(value)}</pre>`;
const field = (label,value) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`;
const types={image:"图片",video:"视频",audio:"音频"};
export function renderSubmissionText(p) {
  return ["模型提交准备 · 不可执行",`${p.modelKey} / ${p.shotId} / ${p.modeType}`,
    "本地格式与附件映射审阅，不代表生成批准。没有上传、远端写入或收费调用。声音一致性未验收。",
    "执行前尚需完成",...p.blockers.map(b=>`- ${b.slot?`${b.slot}：`:""}${b.message}`),
    "参考附件",...p.attachments.map(ref=>`${ref.slot} · ${types[ref.mediaType]}\n资产：${ref.assetId}\n参考：${ref.referenceId} v${ref.version}\n用途：${ref.uses.map(use=>use.purpose).join("、")}\n文件：${ref.file.path}\nSHA-256：${ref.file.sha256}\n平台状态：${ref.platform.status==="needs-upload"?"待上传或绑定，未执行":`${ref.platform.nodeKey}（仅声明，未验证）`}`),
    "明确排除的参考",p.excludedReferences.map(ref=>`${ref.referenceId} v${ref.version} / ${ref.purpose}：${ref.reason}`).join("\n") || "无",
    "模型参数",JSON.stringify(p.parameters,null,2),"提交提示词预览",p.candidateNodeData?.params.prompt || p.promptTemplate,
    `准备包：${p.preparationId}\n源数据：${p.sourceHash}\n模型契约：${p.modelContractHash}`].join("\n\n")+"\n";
}
export function renderSubmissionReview(p) {
  const attachments=p.attachments.map(ref=>`<article><h3>${escape(ref.slot)} · ${escape(types[ref.mediaType])}</h3><dl>
    ${field("资产与版本",`${ref.assetId} / ${ref.referenceId} v${ref.version}`)}${field("用途",ref.uses.map(use=>use.purpose).join("、"))}
    ${field("本地文件",ref.file.path)}${field("文件 SHA-256",ref.file.sha256)}
    ${field("平台绑定",ref.platform.status==="needs-upload"?"待上传或绑定；未执行上传":`${ref.platform.nodeKey}（仅声明，未读回核验）`)}
    </dl></article>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>模型提交准备 · ${escape(p.shotId)}</title><style>
:root{--paper:#f6f2e9;--surface:#fffdf7;--ink:#203329;--muted:#66736b;--line:#dad6c9;--accent:#657646}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.8 "Microsoft YaHei",system-ui,sans-serif}main{max-width:1100px;margin:auto;padding:32px}h1{font-size:32px;font-weight:500}h2{font-size:23px;font-weight:500;margin-top:32px}h3{font-size:18px;margin:0 0 16px}.label{color:var(--accent);font-size:13px}.notice,article,section>pre{background:var(--surface);border:1px solid var(--line);padding:20px}.notice{border-left:4px solid var(--accent)}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}dl{margin:0;display:grid;gap:14px}dt{font-size:12px;color:var(--muted)}dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:14px;line-height:1.9}details{margin:18px 0}summary{cursor:pointer;color:var(--accent)}summary:focus-visible{outline:3px solid var(--accent)}footer{border-top:1px solid var(--line);padding-top:20px;color:var(--muted);font-size:12px;overflow-wrap:anywhere}@media(max-width:700px){main{padding:20px}.cards{grid-template-columns:1fr}h1{font-size:27px}}@media print{body{background:white}article{break-inside:avoid}}
</style></head><body><main><p class="label">LOCAL PREPARATION / 不可执行</p><h1>模型提交准备</h1>
<p>${escape(p.modelKey)} · ${escape(p.shotId)} · ${escape(p.modeType)}</p>
<div class="notice">这是本地格式与附件映射审阅，不代表生成批准。没有上传、远端节点写入或收费调用。<br>声音一致性未验收；本地文件与模型快照检查不替代真实媒体审阅及执行前核对。</div>
<section><h2>执行前尚需完成</h2><ul>${p.blockers.map(b=>`<li>${escape(b.slot?`${b.slot}：`:"")}${escape(b.message)}</li>`).join("")}</ul></section>
<section><h2>参考附件 · ${p.attachments.length} 项</h2><div class="cards">${attachments || "本次明确未选择附件"}</div></section>
<section><h2>明确排除的参考</h2>${pre(p.excludedReferences.map(ref=>`${ref.assetId} / ${ref.referenceId} v${ref.version} / ${ref.purpose}：${ref.reason}`).join("\n") || "无")}</section>
<section><h2>模型参数</h2>${pre(JSON.stringify(p.parameters,null,2))}</section>
<section><h2>提交提示词预览</h2>${pre(p.candidateNodeData?.params.prompt || p.promptTemplate)}<p>${p.candidateNodeData?"Node 占位符依据未验证的节点声明生成，仍不能执行。":"C2L_REF 只是本地槽位，不是平台素材 ID。"}</p></section>
<details><summary>契约与来源标记</summary>${pre(`准备包：${p.preparationId}\n模型契约：${p.modelContractHash}\n源数据：${p.sourceHash}\n请求：${p.requestHash}\n内容：${p.preparationHash}`)}</details>
<footer>此页为本地快照。文件、镜头、声音主档、参数、模型契约或节点声明变化后，应重新准备并验证。<br>${escape(p.preparationId)}</footer>
</main></body></html>`;
}
function outputError(code) {const error=new Error(code);error.code=code;return error;}
async function checkExisting(path, expected) {
  try {
    const info=await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || await readFile(path,"utf8")!==expected) throw outputError("SUBMISSION_OUTPUT_CONFLICT");
    return true;
  } catch(error) {if(error.code==="ENOENT")return false;throw error;}
}
export async function saveSubmissionPreparation(dir,preparation) {
  if (typeof preparation?.preparationId!=="string" || !/^PREP-[A-F0-9]{16}$/.test(preparation.preparationId)) throw outputError("SUBMISSION_INVALID_ID");
  const root=await realpath(dir), output=join(root,"submission-preparations");
  await mkdir(output,{recursive:true});
  const actual=await realpath(output), delta=relative(root,actual);
  if (delta===".." || delta.startsWith(`..${win32.sep}`) || delta.startsWith("../") || isAbsolute(delta) || win32.isAbsolute(delta)) throw outputError("SUBMISSION_OUTPUT_OUTSIDE_PACKAGE");
  const outputPath=join(actual,`${preparation.preparationId}.json`),reviewPath=join(actual,`${preparation.preparationId}.html`),textReviewPath=join(actual,`${preparation.preparationId}.txt`);
  const entries=[[outputPath,`${JSON.stringify(preparation,null,2)}\n`],[reviewPath,renderSubmissionReview(preparation)],[textReviewPath,renderSubmissionText(preparation)]];
  // Check every output first so a known conflict never causes a partial replacement.
  const existing=await Promise.all(entries.map(([path,body])=>checkExisting(path,body)));
  for (let i=0;i<entries.length;i++) if(!existing[i]) {
    try {await writeFile(entries[i][0],entries[i][1],{encoding:"utf8",flag:"wx"});}
    catch(error) {if(error.code==="EEXIST")throw outputError("SUBMISSION_OUTPUT_CONFLICT");throw error;}
  }
  return {outputPath,reviewPath,textReviewPath};
}

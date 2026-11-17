import { hashJson, stableStringify } from "./io.mjs";
import { validateProduction } from "./validate.mjs";
import { verifyReferenceFiles, resolveShotReferences } from "./reference-media.mjs";
import { compileShots, compileImagePrompt, compileVideoPrompt } from "./compile.mjs";
import { buildModelParameters } from "./submission-contract.mjs";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const BINDING_KEYS = ["assetId", "referenceId", "version", "purpose"];
const refKey = ref => JSON.stringify([ref.assetId, ref.referenceId, ref.version]);
const useKey = ref => JSON.stringify([ref.assetId, ref.referenceId, ref.version, ref.purpose]);
const UUID = /^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;

function fail(code, path, message) {
  const error = new Error(code);
  error.code = code;
  error.issues = [{level:"error",code,path,message}];
  throw error;
}
function exact(value, keys, path) {
  if (!record(value)) fail("SUBMISSION_INVALID_FIELD",path,"必须是对象");
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail("SUBMISSION_UNKNOWN_FIELD",`${path}.${key}`,"此字段不属于本地提交准备契约");
}
function array(value, path) {
  if (!Array.isArray(value)) fail("SUBMISSION_INVALID_FIELD",path,"必须是数组");
  return value;
}
function selectReferences(shot, assets, request) {
  if (!Array.isArray(shot.referenceBindings)) fail("SUBMISSION_REFERENCE_BINDINGS_REQUIRED","shot.referenceBindings","先登记具体文件版本与用途");
  const available = new Map(resolveShotReferences({shot,assets}).map(ref=>[useKey(ref),ref]));
  const seen = new Set();
  const attachments = new Map();
  for (const [index,selected] of array(request.references,"request.references").entries()) {
    const path = `request.references[${index}]`;
    exact(selected,BINDING_KEYS,path);
    const key = useKey(selected);
    if (seen.has(key)) fail("SUBMISSION_REFERENCE_DUPLICATE",path,"同一参考用途被重复选择或排除");
    if (!available.has(key)) fail("SUBMISSION_REFERENCE_NOT_IN_SHOT",path,"必须选择本镜头的准确参考绑定");
    seen.add(key);
    const ref = available.get(key), resource = refKey(ref);
    if (!attachments.has(resource)) attachments.set(resource,{
      slot:`R${String(attachments.size+1).padStart(2,"0")}`, assetId:ref.assetId,referenceId:ref.referenceId,version:ref.version,
      mediaType:ref.mediaType,file:structuredClone(ref.file),uses:[]
    });
    attachments.get(resource).uses.push({...selected});
  }
  const excluded = array(request.excludedReferences ?? [],"request.excludedReferences");
  for (const [index,entry] of excluded.entries()) {
    const path = `request.excludedReferences[${index}]`;
    exact(entry,[...BINDING_KEYS,"reason"],path);
    if (!text(entry.reason)) fail("SUBMISSION_EXCLUSION_REASON_REQUIRED",`${path}.reason`,"排除参考必须写明原因");
    const key = useKey(entry);
    if (seen.has(key)) fail("SUBMISSION_REFERENCE_DUPLICATE",path,"同一参考用途被重复选择或排除");
    if (!available.has(key)) fail("SUBMISSION_REFERENCE_NOT_IN_SHOT",path,"排除项必须属于当前镜头绑定");
    seen.add(key);
  }
  if (seen.size !== available.size) fail("SUBMISSION_REFERENCE_UNACCOUNTED","request.references","每条镜头参考必须明确选择或说明排除原因，不可静默遗漏");
  return {attachments:[...attachments.values()],excludedReferences:structuredClone(excluded)};
}
function bindPlatform(attachments, request) {
  const target = request.target ?? null;
  if (target !== null) {
    exact(target,["projectUuid"],"request.target");
    if (typeof target.projectUuid!=="string" || !UUID.test(target.projectUuid)) fail("SUBMISSION_INVALID_TARGET","request.target.projectUuid","画布 ID 必须是明确的 UUID 字符串");
  }
  const byRef = new Map(attachments.map(ref=>[refKey(ref),ref]));
  const bound = new Set(), nodes = new Set();
  for (const [index,binding] of array(request.platformBindings ?? [],"request.platformBindings").entries()) {
    const path=`request.platformBindings[${index}]`;
    exact(binding,["assetId","referenceId","version","sha256","mediaType","provider","projectUuid","nodeKey"],path);
    const key=refKey(binding), ref=byRef.get(key);
    if (!ref) fail("SUBMISSION_PLATFORM_REFERENCE_UNKNOWN",path,"平台声明必须对应本次选择的文件版本");
    if (bound.has(key)) fail("SUBMISSION_PLATFORM_DUPLICATE",path,"一个参考版本只能有一份平台节点声明");
    if (binding.provider!=="libtv" || binding.sha256!==ref.file.sha256 || binding.mediaType!==ref.mediaType) fail("SUBMISSION_PLATFORM_SOURCE_MISMATCH",path,"提供方、文件哈希或媒体类型不一致");
    if (!target || binding.projectUuid!==target.projectUuid) fail("SUBMISSION_PLATFORM_TARGET_MISMATCH",`${path}.projectUuid`,"素材节点声明必须属于本次明确的画布");
    if (typeof binding.nodeKey!=="string" || !/^[A-Za-z0-9_-]{1,128}$/.test(binding.nodeKey)) fail("SUBMISSION_INVALID_NODE_KEY",`${path}.nodeKey`,"需要准确节点 ID，不能用名称、URL 或占位符");
    if (nodes.has(binding.nodeKey)) fail("SUBMISSION_PLATFORM_NODE_REUSED",`${path}.nodeKey`,"同一节点不能冒充两个不同参考文件版本");
    bound.add(key);nodes.add(binding.nodeKey);
    ref.platform={status:"declared-unverified",provider:"libtv",projectUuid:binding.projectUuid,nodeKey:binding.nodeKey};
  }
  for (const ref of attachments) ref.platform ??= {status:"needs-upload"};
  return target;
}

// No runner, upload API or generation executor is imported here.
export async function prepareSubmission({bundle,request,modelSchema}) {
  exact(request,["schemaVersion","provider","modelKey","shotId","modeType","parameters","references","excludedReferences","target","platformBindings"],"request");
  if (request.schemaVersion!==1 || request.provider!=="libtv") fail("SUBMISSION_REQUEST_UNSUPPORTED","request","只支持 schemaVersion=1 的 LibTV 本地准备");
  const validation=validateProduction(bundle);
  if (validation.errors.length) {
    const error=new Error("VALIDATION_FAILED");error.code="VALIDATION_FAILED";error.issues=validation.errors;throw error;
  }
  const shot=bundle.shots.find(s=>s.shotId===request.shotId);
  if (!shot) fail("SUBMISSION_SHOT_NOT_FOUND","request.shotId","镜头不存在");
  const scene=bundle.scenes.find(s=>s.sceneId===shot.sceneId);
  const assets=bundle.assets.filter(a=>shot.assetRefs.includes(a.assetId));
  if (shot.referenceFrameImage || assets.some(a=>a.referenceImageUrl)) fail("SUBMISSION_LEGACY_REFERENCE_UNMAPPED","shot.referenceFrameImage","先将旧参考 URL 或参考帧登记为明确的本地文件版本和用途，再准备提交");
  const fresh=compileShots(bundle).shots.find(s=>s.shotId===shot.shotId);
  if (shot.qaStatus!=="validated" || !shot.imageGenerationPrompt || !shot.videoMotionPrompt || shot.imageGenerationPrompt!==fresh.imageGenerationPrompt || shot.videoMotionPrompt!==fresh.videoMotionPrompt)
    fail("SUBMISSION_COMPILED_PROMPTS_STALE","shot","请先重新持久化编译当前镜头");
  const {attachments,excludedReferences}=selectReferences(shot,bundle.assets,request);
  const target=bindPlatform(attachments,request);
  const isImage=request.modelKey==="lib-image-2.5-s";
  if (!isImage && request.parameters?.duration!==shot.durationSeconds) fail("SUBMISSION_DURATION_MISMATCH","request.parameters.duration","提交时长必须与已编译镜头一致，不静默改时长");
  const base=isImage
    ? compileImagePrompt({shot,scene,assets:bundle.assets,includeLocalReferences:false})
    : compileVideoPrompt({shot,scene,assets:bundle.assets,voiceProfiles:bundle.project.voiceProfiles,includeLocalReferences:false});
  if (/\{\{\s*(?:Node|C2L_REF)\b/i.test(base)) fail("SUBMISSION_RESERVED_REFERENCE_TOKEN","shot","源文字不能自行包含平台节点或内部参考占位符");
  const references=attachments.map(ref=>`{{C2L_REF ${ref.slot}}}: ${ref.uses.map(use=>`${use.assetId} / ${use.purpose}`).join("；")}`).join("\n");
  const promptTemplate=base+(references?`\n\nREFERENCE ATTACHMENTS\n${references}`:"");
  const built=buildModelParameters({modelSchema,modelKey:request.modelKey,modeType:request.modeType,parameters:request.parameters,attachments,prompt:promptTemplate});
  if (!isImage && built.settings.enableSound==="off" && ((shot.dialogue || []).length || attachments.some(ref=>ref.mediaType==="audio")))
    fail("SUBMISSION_SOUND_REQUIRED","request.parameters.enableSound","本镜包含对白或音频参考，不能在提交时静默关闭声音；请先明确修订音频制作方案");
  const {prompt:unusedPrompt,...parameters}=built;
  const files=await verifyReferenceFiles(bundle);
  if (files.errors.length) {
    const error=new Error("VALIDATION_FAILED");error.code="VALIDATION_FAILED";error.issues=files.errors;throw error;
  }
  const blockers=[
    {code:"CURRENT_MODEL_RECHECK_REQUIRED",message:"此结果基于传入的模型快照；执行前须重新核对当前契约"},
    {code:"CURRENT_QUOTE_AND_APPROVAL_REQUIRED",message:"尚未核对本次报价与预算，也不代表生成批准"},
    {code:"MEDIA_CONTENT_REVIEW_REQUIRED",message:"本地文件哈希通过不证明内容身份或质量；声音一致性未验收"}
  ];
  if (!target) blockers.push({code:"TARGET_REQUIRED",message:"尚未指定实际目标画布"});
  for (const ref of attachments) blockers.push(ref.platform.status==="needs-upload"
    ? {code:"UPLOAD_REQUIRED",slot:ref.slot,message:"待上传或绑定已存在素材节点；本轮不执行上传"}
    : {code:"PLATFORM_READBACK_REQUIRED",slot:ref.slot,message:"已有节点声明仍须只读核对范围、类型与媒体内容，未验证"});
  const mapped=target && attachments.every(ref=>ref.platform.status==="declared-unverified");
  let candidateNodeData=null;
  if (mapped) {
    const tokens=new Map(attachments.map(ref=>[ref.slot,ref.platform.nodeKey]));
    const mappedPrompt=promptTemplate.replace(/\{\{C2L_REF (R\d+)\}\}/g,(_,slot)=>`{{Node ${tokens.get(slot)}}}`);
    // Check maxLength again because concrete node IDs may be longer than local slots.
    const params=buildModelParameters({modelSchema,modelKey:request.modelKey,modeType:request.modeType,parameters:request.parameters,attachments,prompt:mappedPrompt});
    candidateNodeData={type:isImage?"image":"video",params};
  }
  const source={project:{slug:bundle.project.slug,brief:bundle.project.brief},shot,scene,assets,
    voices:(bundle.project.voiceProfiles || []).filter(profile=>assets.some(asset=>asset.voiceProfileId===profile.voiceId))};
  const payload={schemaVersion:1,kind:"model-submission-preparation",mode:"prepare-only",executable:false,
    provider:"libtv",modelKey:request.modelKey,shotId:shot.shotId,modeType:request.modeType,target:structuredClone(target),
    sourceHash:hashJson(source),requestHash:hashJson(request),modelContractHash:hashJson(modelSchema),
    schemaEvidence:"supplied-local-snapshot",parameters,promptTemplate,attachments,excludedReferences,candidateNodeData,
    upstreamNodeKeys: mapped ? attachments.map(ref=>ref.platform.nodeKey) : [],
    checkedLocalFiles:files.files.length,warnings:validation.warnings,blockers};
  const preparationHash=hashJson(payload);
  return {...payload,preparationHash,preparationId:`PREP-${preparationHash.slice(0,16).toUpperCase()}`};
}

export async function assertSubmissionCurrent({preparation,...input}) {
  const current=await prepareSubmission(input);
  if (stableStringify(preparation)!==stableStringify(current)) fail("SUBMISSION_STALE","preparation","准备包、源数据、参数、模型契约或平台声明已变化，请重新准备；旧包不能继续使用");
  return {ok:true,mode:"prepare-only",executable:false,preparationId:current.preparationId};
}

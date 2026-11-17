import { isApprovalValid, isPlanCurrent } from "./approvals.mjs";

export const OFFICIAL_HIGGSFIELD_PLUGIN_ID = "app-6a3293e129088191abf0875820e839da@openai-curated-remote";
export const OFFICIAL_HIGGSFIELD_SKILLS_SOURCE = "https://github.com/higgsfield-ai/skills";

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function frozenClone(value) {
  return deepFreeze(structuredClone(value));
}

function validatePluginIds(value) {
  if (!Array.isArray(value) || !value.every((id) => typeof id === "string")) {
    throw new Error("INVALID_HIGGSFIELD_PLUGIN_IDS");
  }
  return value;
}

function validateManifest(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("INVALID_HIGGSFIELD_MANIFEST");
  }
  if (value.source !== OFFICIAL_HIGGSFIELD_SKILLS_SOURCE) {
    throw new Error("UNTRUSTED_HIGGSFIELD_SOURCE");
  }
  if (typeof value.version !== "string" || !/^\d+\.\d+\.\d+$/.test(value.version)) {
    throw new Error("INVALID_HIGGSFIELD_VERSION");
  }
  if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(value.sha256)) {
    throw new Error("INVALID_HIGGSFIELD_SHA256");
  }
  if (!Number.isSafeInteger(value.entrypointCount) || value.entrypointCount <= 0) {
    throw new Error("INVALID_HIGGSFIELD_ENTRYPOINT_COUNT");
  }
  return {
    source: value.source,
    version: value.version,
    sha256: value.sha256,
    entrypointCount: value.entrypointCount
  };
}

function validateLocalSkillName(value) {
  if (typeof value !== "string") throw new Error("INVALID_LOCAL_SKILL_NAME");
  if (value.trim().toLocaleLowerCase("en-US") === "higgsfield") {
    throw new Error("UPSTREAM_SKILL_NAME_COLLISION");
  }
}

export function preflightHiggsfield({
  availablePluginIds = [],
  installedPluginIds = [],
  officialSkillCandidate = null,
  installedSkillManifest = null,
  localSkillName = "codex-libtv-cinematic"
} = {}) {
  validatePluginIds(availablePluginIds);
  validatePluginIds(installedPluginIds);
  validateLocalSkillName(localSkillName);

  if (installedPluginIds.includes(OFFICIAL_HIGGSFIELD_PLUGIN_ID)) {
    return frozenClone({
      status: "ready",
      route: "codex-plugin",
      pluginId: OFFICIAL_HIGGSFIELD_PLUGIN_ID,
      sideEffects: false
    });
  }

  if (installedSkillManifest !== null && installedSkillManifest !== undefined) {
    const validatedManifest = validateManifest(installedSkillManifest);
    return frozenClone({
      status: "ready",
      route: "official-skills",
      manifest: validatedManifest,
      sideEffects: false
    });
  }

  if (availablePluginIds.includes(OFFICIAL_HIGGSFIELD_PLUGIN_ID)) {
    return frozenClone({
      status: "install-required",
      route: "codex-plugin",
      pluginId: OFFICIAL_HIGGSFIELD_PLUGIN_ID,
      sideEffects: false
    });
  }

  if (officialSkillCandidate !== null && officialSkillCandidate !== undefined) {
    const validatedManifest = validateManifest(officialSkillCandidate);
    return frozenClone({
      status: "install-required",
      route: "official-skills",
      manifest: validatedManifest,
      sideEffects: false
    });
  }

  return frozenClone({
    status: "unavailable",
    pluginId: OFFICIAL_HIGGSFIELD_PLUGIN_ID,
    source: OFFICIAL_HIGGSFIELD_SKILLS_SOURCE,
    sideEffects: false
  });
}

function verifiedReadyIdentity(preflight) {
  if (!preflight || preflight.status !== "ready" || preflight.sideEffects !== false) return null;
  if (preflight.route === "codex-plugin") {
    return preflight.pluginId === OFFICIAL_HIGGSFIELD_PLUGIN_ID
      ? { route: preflight.route, identity: OFFICIAL_HIGGSFIELD_PLUGIN_ID }
      : null;
  }
  if (preflight.route === "official-skills") {
    try {
      const validatedManifest = validateManifest(preflight.manifest);
      return validatedManifest
        ? { route: preflight.route, identity: validatedManifest }
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function buildHiggsfieldHandoff({ bundle, plan, approval, preflight } = {}) {
  const verified = verifiedReadyIdentity(preflight);
  if (!verified) throw new Error("HIGGSFIELD_PLUGIN_NOT_READY");
  if (!plan || plan.provider !== "higgsfield") throw new Error("PROVIDER_PLAN_MISMATCH");
  if (!isApprovalValid(plan, approval)) throw new Error("GENERATION_APPROVAL_INVALID");
  if (!isPlanCurrent(plan, bundle)) throw new Error("GENERATION_PLAN_STALE");

  const byId = new Map(bundle.shots.map((shot) => [shot.shotId, shot]));
  const shots = plan.shotIds.map((shotId) => {
    const shot = byId.get(shotId);
    if (!shot) throw new Error("PLANNED_SHOT_NOT_FOUND");
    return {
      shotId,
      prompt: shot.videoMotionPrompt,
      referenceFrameImage: shot.referenceFrameImage,
      inputAssetIds: shot.assetRefs.filter((id) => plan.inputAssetIds.includes(id))
    };
  });

  return frozenClone({
    schemaVersion: 1,
    providerRoute: verified.route,
    providerIdentity: verified.identity,
    mode: "prepare-only",
    planId: plan.planId,
    planHash: plan.planHash,
    shots
  });
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const nonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;

const overrideFields = new Set([
  "voiceProfileId", "voiceProfile", "voice", "voiceVersion", "voiceDescription",
  "language", "pace", "speed", "rate", "syllablesPerSecond", "pronunciation",
  "pronunciationRules"
]);

function issue(level, code, path, message) {
  return { level, code, path, message };
}

function readProfiles(bundle) {
  return bundle?.project?.voiceProfiles;
}

function collectProfiles(bundle, errors) {
  const profiles = readProfiles(bundle);
  if (profiles === undefined) return new Map();
  if (!Array.isArray(profiles)) {
    errors.push(issue("error", "INVALID_VOICE_PROFILES", "project.voiceProfiles", "project.voiceProfiles 必须是数组"));
    return new Map();
  }
  const byId = new Map();
  profiles.forEach((profile, index) => {
    const path = `project.voiceProfiles[${index}]`;
    if (!isRecord(profile)) {
      errors.push(issue("error", "INVALID_VOICE_PROFILE_RECORD", path, "声音主档必须是对象记录"));
      return;
    }
    const voiceIdPath = `${path}.voiceId`;
    if (!nonEmptyString(profile.voiceId)) {
      errors.push(issue("error", profile.voiceId == null || profile.voiceId === "" ? "MISSING_VOICE_PROFILE_FIELD" : "INVALID_FIELD_TYPE", voiceIdPath, "声音主档 voiceId 必须是非空字符串"));
    } else if (profile.voiceId !== profile.voiceId.trim()) {
      errors.push(issue("error", "INVALID_VOICE_PROFILE_VALUE", voiceIdPath, "voiceId 不得包含首尾空白"));
    } else if (byId.has(profile.voiceId)) {
      errors.push(issue("error", "DUPLICATE_VOICE_ID", voiceIdPath, "声音主档 voiceId 重复"));
    } else {
      byId.set(profile.voiceId, profile);
    }

    if (!Number.isSafeInteger(profile.version) || profile.version <= 0) {
      errors.push(issue("error", profile.version == null ? "MISSING_VOICE_PROFILE_FIELD" : typeof profile.version !== "number" ? "INVALID_FIELD_TYPE" : "INVALID_VOICE_PROFILE_VALUE", `${path}.version`, "声音主档 version 必须是正整数"));
    }
    for (const field of ["description", "language"]) {
      if (!nonEmptyString(profile[field])) {
        errors.push(issue("error", profile[field] == null || profile[field] === "" ? "MISSING_VOICE_PROFILE_FIELD" : "INVALID_FIELD_TYPE", `${path}.${field}`, `声音主档 ${field} 必须是非空字符串`));
      }
    }

    const pacePath = `${path}.pace`;
    if (!isRecord(profile.pace)) {
      errors.push(issue("error", profile.pace == null ? "MISSING_VOICE_PROFILE_FIELD" : "INVALID_FIELD_TYPE", pacePath, "声音主档 pace 必须是对象记录"));
    } else {
      if (!nonEmptyString(profile.pace.description)) {
        errors.push(issue("error", profile.pace.description == null || profile.pace.description === "" ? "MISSING_VOICE_PROFILE_FIELD" : "INVALID_FIELD_TYPE", `${pacePath}.description`, "语速描述必须是非空字符串"));
      }
      if (typeof profile.pace.syllablesPerSecond !== "number" || !Number.isFinite(profile.pace.syllablesPerSecond) || profile.pace.syllablesPerSecond <= 0) {
        const code = profile.pace.syllablesPerSecond == null ? "MISSING_VOICE_PROFILE_FIELD" : typeof profile.pace.syllablesPerSecond !== "number" ? "INVALID_FIELD_TYPE" : "INVALID_VOICE_PROFILE_VALUE";
        errors.push(issue("error", code, `${pacePath}.syllablesPerSecond`, "syllablesPerSecond 必须是正的有限数值"));
      }
    }

    const rulesPath = `${path}.pronunciationRules`;
    if (!Array.isArray(profile.pronunciationRules)) {
      errors.push(issue("error", profile.pronunciationRules == null ? "MISSING_VOICE_PROFILE_FIELD" : "INVALID_FIELD_TYPE", rulesPath, "发音规则必须是数组"));
    } else {
      const ruleTexts = new Set();
      profile.pronunciationRules.forEach((rule, ruleIndex) => {
        const rulePath = `${rulesPath}[${ruleIndex}]`;
        if (!isRecord(rule)) {
          errors.push(issue("error", "INVALID_FIELD_TYPE", rulePath, "发音规则必须是对象记录"));
          return;
        }
        for (const field of ["text", "pronunciation"]) {
          if (!nonEmptyString(rule[field])) {
            errors.push(issue("error", rule[field] == null || rule[field] === "" ? "MISSING_VOICE_PROFILE_FIELD" : "INVALID_FIELD_TYPE", `${rulePath}.${field}`, `发音规则 ${field} 必须是非空字符串`));
          }
        }
        if (nonEmptyString(rule.text)) {
          const text = rule.text.trim();
          if (ruleTexts.has(text)) errors.push(issue("error", "DUPLICATE_PRONUNCIATION_RULE_TEXT", `${rulePath}.text`, "相同文本的发音规则重复或冲突"));
          ruleTexts.add(text);
        }
      });
    }

    for (const field of ["verification", "status"]) {
      if (hasOwn(profile, field)) {
        errors.push(issue("error", "VOICE_PROFILE_VERIFICATION_UNSUPPORTED", `${path}.${field}`, "声音主档不支持 verification/status 字段"));
      }
    }
  });
  return byId;
}

function validateBindingsAndDialogue(bundle, byId, errors, warnings) {
  const assets = Array.isArray(bundle?.assets) ? bundle.assets : [];
  const assetsById = new Map();
  assets.forEach((asset, index) => {
    if (isRecord(asset) && nonEmptyString(asset.assetId)) assetsById.set(asset.assetId, asset);
    if (!isRecord(asset) || !hasOwn(asset, "voiceProfileId")) return;
    const path = `assets[${index}].voiceProfileId`;
    if (!nonEmptyString(asset.voiceProfileId)) {
      errors.push(issue("error", "INVALID_FIELD_TYPE", path, "voiceProfileId 必须是非空字符串"));
    } else if (asset.voiceProfileId !== asset.voiceProfileId.trim()) {
      errors.push(issue("error", "INVALID_VOICE_PROFILE_VALUE", path, "voiceProfileId 不得包含首尾空白"));
    } else if (asset.kind !== "character") {
      errors.push(issue("error", "VOICE_PROFILE_REF_NOT_CHARACTER", path, "声音主档只能绑定到 character 资产"));
    } else if (!byId.has(asset.voiceProfileId)) {
      errors.push(issue("error", "VOICE_PROFILE_REF_MISSING", path, "资产引用的声音主档不存在"));
    }
  });

  if (!Array.isArray(bundle?.shots)) return;
  bundle.shots.forEach((shot, shotIndex) => {
    if (!isRecord(shot) || !Array.isArray(shot.dialogue)) return;
    shot.dialogue.forEach((line, lineIndex) => {
      const path = `shots[${shotIndex}].dialogue[${lineIndex}]`;
      if (!isRecord(line)) return;
      for (const field of overrideFields) {
        if (hasOwn(line, field)) {
          errors.push(issue("error", "DIALOGUE_VOICE_OVERRIDE", `${path}.${field}`, "对白不得局部覆盖声音主档；请修改资产绑定的统一主档"));
        }
      }
      const asset = assetsById.get(line.speakerAssetId);
      if (asset?.kind === "character" && !resolveVoiceProfile(asset, byId)) {
        warnings.push(issue("warning", "VOICE_PROFILE_MISSING", path, "有对白角色没有声音主档；声音一致性未验收"));
      }
    });
  });
}

export function validateVoiceProfiles(bundle) {
  const errors = [];
  const warnings = [];
  if (!isRecord(bundle)) {
    errors.push(issue("error", "INVALID_BUNDLE", "bundle", "生产包必须是对象记录"));
    return { errors, warnings };
  }
  const byId = collectProfiles(bundle, errors);
  validateBindingsAndDialogue(bundle, byId, errors, warnings);
  return { errors, warnings };
}

export function resolveVoiceProfile(asset, voiceProfiles = []) {
  if (!isRecord(asset) || !nonEmptyString(asset.voiceProfileId)) return undefined;
  if (voiceProfiles instanceof Map) return voiceProfiles.get(asset.voiceProfileId);
  if (!Array.isArray(voiceProfiles)) return undefined;
  return voiceProfiles.find((profile) => isRecord(profile) && nonEmptyString(profile.voiceId) && profile.voiceId === asset.voiceProfileId);
}

function renderProfile(profile) {
  const rules = Array.isArray(profile.pronunciationRules) && profile.pronunciationRules.length
    ? profile.pronunciationRules.map((rule) => `${rule.text}→${rule.pronunciation}`).join("；")
    : "无";
  return `语言=${profile.language}；voiceId=${profile.voiceId}；version=${profile.version}；描述=${profile.description}；语速=${profile.pace.syllablesPerSecond}音节/秒（${profile.pace.description}）；发音规则=${rules}；声音一致性未验收`;
}

export function compileDialogue({ shot = {}, assets = [], voiceProfiles = [] } = {}) {
  const assetById = new Map((Array.isArray(assets) ? assets : []).filter(isRecord).map((asset) => [asset.assetId, asset]));
  return (Array.isArray(shot.dialogue) ? shot.dialogue : []).map((line) => {
    const speaker = line?.speakerAssetId ?? "";
    const base = `${speaker}:「${line?.text ?? ""}」；${line?.delivery ?? ""}`;
    const profile = resolveVoiceProfile(assetById.get(speaker), voiceProfiles);
    return profile ? `${base}；${renderProfile(profile)}` : base;
  });
}

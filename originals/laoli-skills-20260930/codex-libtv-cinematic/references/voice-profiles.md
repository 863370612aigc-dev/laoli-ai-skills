# 角色声音主档

声音主档是生产包中角色声音规格的唯一文字来源。它用于把同一角色的语言、声音描述、语速约束和发音规则统一注入对白编译结果。

## 数据结构

将可选的 `project.voiceProfiles` 设为数组。每个元素必须包含唯一的 `voiceId`、正整数 `version`、非空 `description` 和 `language`，以及：

```json
{
  "pace": {
    "description": "略慢，句尾留出短呼吸",
    "syllablesPerSecond": 4.2
  },
  "pronunciationRules": [
    { "text": "录音机", "pronunciation": "lù yīn jī" }
  ]
}
```

`pronunciationRules` 可以为空，但同一主档不能重复同一个 `text`。`assets[].voiceProfileId` 只能出现在 `character` 资产上，并且必须指向现有的 `voiceId`。同一角色的不同参考资产可以绑定同一个主档。

对白继续只使用 `speakerAssetId`、`text` 和 `delivery` 这三个声音相关字段。`voiceProfileId`、`voiceProfile`、`pace`、`speed`、`rate`、`syllablesPerSecond`、`pronunciation` 和 `pronunciationRules` 等局部覆盖字段会被拒绝；其他历史业务字段不会被本模块泛化拒绝。

## 编译与审阅边界

使用 `validateVoiceProfiles(bundle)` 获得 `{ errors, warnings }`，再使用 `compileDialogue({ shot, assets, voiceProfiles })` 编译对白。没有主档的旧包仍输出原格式：

```text
char-lin:「找到了。」；低声，呼吸未稳
```

有主档时，编译结果在原对白后追加语言、`voiceId`/版本、声音描述、语速数值和描述、完整发音规则，并明确写入“声音一致性未验收”。模块不会替换对白原文，也不会根据语速估算或声称对白时长已通过。

有对白的 `character` 资产缺少主档时产生 `VOICE_PROFILE_MISSING` 警告；没有对白的镜头不会因为缺少主档额外告警。声音主档是文字约束，本阶段不支持 `verification` 或 `status` 字段，出现任何值都会报错；不能把文字描述当成实际声音一致性验证。`voiceId` 和 `voiceProfileId` 必须精确匹配，不允许首尾空白。

## 示例

```js
import {
  compileDialogue,
  validateVoiceProfiles
} from "./scripts/lib/voice-profiles.mjs";

const result = validateVoiceProfiles(bundle);
if (result.errors.length === 0) {
  const lines = compileDialogue({
    shot,
    assets: bundle.assets,
    voiceProfiles: bundle.project.voiceProfiles
  });
}
```

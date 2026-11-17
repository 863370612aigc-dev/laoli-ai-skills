# 模型提交契约（Task 21）

本契约只负责把本地已验证的平铺参数编译成 LibTV 节点参数对象。它不登录、不上传、不生成，也不代表平台当前可用性或价格。

## 支持范围

当前只适配本轮读取到的公开模型 schema：

- `lib-image-2.5-s`：`image2image`。`count`、`ratio`、`resolution`、`quality`、`background` 必须逐项显式提供；图片附件只能是图片。
- `star-video2`：`singleImage2video`、`image2video`、`mixed2video`。`count`、`ratio`、`resolution`、`duration`、`enableSound`、`searchEnabled`、`autoCompliance` 必须逐项显式提供。`searchEnabled` 固定为 `0`，`autoCompliance` 固定为 `1`。

`frames2video` 和 `audio2video` 暂无语义适配，调用会以 `SUBMISSION_MODE_UNSUPPORTED` 失败。契约不静默补默认值、升级画质、截断提示词或改写参数。

## 接口

```js
buildModelParameters({
  modelSchema,
  modelKey,
  modeType,
  parameters,
  attachments,
  prompt
})
```

`modelSchema` 必须同时匹配外层 `modelKey`、`modality` 和内层 `schema.modelKey`。返回值形状为：

```js
{
  modelKey,
  prompt,
  count,
  settings: {},
  advancedSettings: {}, // 仅视频
  modeType               // 仅视频
}
```

字段桶和 `property.originalField` 依据已观测 schema 做严格契约检查。枚举参数接受字符串或只有 `value` 字段的对象，返回时统一为枚举值；滑块按 `min`、`max`、`step` 检查。提示词必须非空；schema 的 `maxLength: 0` 表示不设上限，正数上限超出时失败。

顶层 `schema.rules` 也会被验证。当前只接受 `require` 中的 `prompt`、`media`，`mode` 为 `any` 或 `all`（缺省为 `all`），以及可选的 `forModeTypes` 数组；陌生字段或陌生要求直接失败。规则适用于当前模式时，会对非空提示词和附件是否存在进行实际检查。

附件必须是去重后的记录数组，记录至少含 `mediaType: "image" | "video" | "audio"`。视频模式的总数量和 `mixed2videoConfig` 中的图片、视频、音频上限均按 schema 检查。附件去重、用途合并和平台素材句柄映射由上层准备流程负责。

失败抛出带 `code` 和 `issues` 的 `SubmissionContractError`；`issues` 为可定位的 `{ level, code, path, message }` 数组，不在错误消息中回显完整提示词。

## 快照边界

测试夹具 `test/fixtures/libtv-1.1.3/submission-models/` 是 2026-09-14 从本地 CLI 读取的公开 schema 快照，仅用于可重复的本地契约测试。快照不证明未来实时 schema、模型可用性、附件上传成功、声音/画面质量或费用；真实小样仍须重新核对具体模型、参数、报价和预算并取得独立批准。

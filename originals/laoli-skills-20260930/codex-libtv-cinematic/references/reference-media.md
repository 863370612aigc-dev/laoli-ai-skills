# 参考素材绑定

参考素材是生产包内的本地事实。资产可以声明 `referenceMedia` 数组，每项使用稳定的 `referenceId`、正整数 `version`、`image`/`video`/`audio` 媒体类型、生产包相对路径及小写 SHA-256：

```json
{
  "referenceId": "lin-identity-v1",
  "version": 1,
  "mediaType": "image",
  "file": {
    "path": "references/lin-identity-v1.jpg",
    "sha256": "<64 位小写十六进制>"
  },
  "roles": ["identity", "wardrobe"]
}
```

同一 `referenceId` 可以有多个版本，但一个 ID 只能属于一个 `assetId`，并且 `referenceId` 与 `version` 必须唯一。镜头绑定保存精确版本，不会自动替换为最新版本：

```json
{
  "assetId": "char-lin-base",
  "referenceId": "lin-identity-v1",
  "version": 1,
  "purpose": "identity"
}
```

用途必须同时出现在参考素材的 `roles` 与资产的 `referenceRoles`。当前用途与媒体/资产类型规则为：`identity`、`wardrobe` 用于角色图像或视频；`space`、`lighting` 用于地点图像或视频；`shape` 用于道具图像或视频；`material` 用于道具或地点图像或视频；`state` 用于角色、地点或道具图像或视频；`style` 用于角色、地点或道具图像或视频；`voice` 仅用于角色音频。目录中的每个 `roles` 也会单独校验未知用途和媒体/资产兼容性。文字用途描述不等于已验证的身份、声音或连续性一致性。

镜头一旦存在 `referenceBindings`，镜头 `assetRefs` 中的每个资产都必须至少有一条绑定；地点绑定的 `assetId` 必须等于当前场景的 `locationAssetId`。未启用绑定的旧包会产生 `REFERENCE_BINDINGS_MISSING` 警告，不能据此声称镜头已经绑定参考素材。

本地接口位于 `scripts/lib/reference-media.mjs`：

- `validateReferenceMedia(bundle)` 同步返回 `{ errors, warnings }`，检查结构、资产归属、精确版本、用途、媒体类型、地点和重复绑定。
- `verifyReferenceFiles(bundle)` 异步校验 `bundle.dir` 下声明的文件，返回 `{ errors, warnings, files }`。它只读取生产包内的普通非空文件并以流式方式计算 SHA-256；拒绝绝对路径、盘符路径、UNC、URL、`..` 和真实路径逃出生产包的符号链接。`files` 只包含实际核验成功的声明。
- `resolveShotReferences({ shot, assets })` 按镜头绑定顺序返回解析后的 `{ assetId, referenceId, version, purpose, mediaType, file }`，供主控编译和审阅使用。解析不会把缺失版本静默替换为其他版本。

该模块不联网、不上传、不识别文件内容，也不把本地哈希通过变成声音一致性、人物身份或最终成片质量验收。

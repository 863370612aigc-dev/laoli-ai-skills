# 本地模型提交准备

此入口把已编译镜头与明确选中的参考文件转换为模型参数和附件映射。它始终返回 `mode: prepare-only`、`executable: false`，不是生成计划、上传许可或生成批准。没有远端调用，也不读取登录态；仍须在实际执行前重新核对模型、费用、素材内容及平台节点。

## 入口

```powershell
node "<skill-root>/scripts/c2l.mjs" prepare-submission --project "<production-dir>" --request "<request.json>" --model-schema "<model-schema.json>"
node "<skill-root>/scripts/c2l.mjs" prepare-submission --project "<production-dir>" --request "<request.json>" --model-schema "<model-schema.json>" --write
node "<skill-root>/scripts/c2l.mjs" verify-submission --project "<production-dir>" --request "<request.json>" --model-schema "<model-schema.json>" --preparation "<preparation.json>"
```

不带 `--write` 只返回预览。带 `--write` 在生产包内的 `submission-preparations/` 保存同一 `PREP-...` ID 的 JSON、HTML 和纯文本审阅稿。相同内容可重复核验，已有产物内容不同则报冲突，不覆盖。输出目录符号链接不能逃出生产包。

`model-schema.json` 接收官方 `libtv model <精确 modelKey>` 的完整 JSON 输出。准备命令本身不联网；传入快照不等于当前在线契约。当前适配器和参数检查见 [模型契约](submission-contract.md)，来源记录见 [核对记录](submission-sources.json)。不要从旧测试 fixture 推断当前报价或权限。

## 请求示例

以下是结构示例，人物、参考 ID 和镜头 ID 必须替换为当前生产包中的真实绑定。参数仅用于本地准备示例，不是本次生成选择或费用承诺。

```json
{
  "schemaVersion": 1,
  "provider": "libtv",
  "modelKey": "star-video2",
  "shotId": "S01_SH001",
  "modeType": "mixed2video",
  "parameters": {
    "count": 1, "ratio": "16:9", "resolution": "720p", "duration": 4,
    "enableSound": "on", "searchEnabled": 0, "autoCompliance": 1
  },
  "references": [
    {"assetId":"char-example","referenceId":"face-example","version":1,"purpose":"identity"}
  ],
  "excludedReferences": [],
  "target": null,
  "platformBindings": []
}
```

每条 `shot.referenceBindings` 必须在 `references` 中选用，或者在 `excludedReferences` 中填同样四个字段及非空 `reason`。不自动把音频丢出图片请求；应明确排除音频并说明原因。一个文件版本有多个参考用途时合并成一个附件，同时保留全部用途；附件槽位按选择顺序排列，不按文件名或媒体类型静默重排。

视频时长必须等于已编译镜头时长；有对白或选中音频时不能关闭声音。旧 `referenceFrameImage` 或 `referenceImageUrl` 须先迁移为明确文件绑定，不能默默忽略。首尾帧与纯音频驱动暂未适配，不能借用多图参考模式冒充相同语义。

## 平台素材节点声明

已有素材节点可记录到 `platformBindings`，每项必须包含：

- `assetId`、`referenceId`、`version`、`sha256`、`mediaType`：准确对应本次选中的文件版本。
- `provider: "libtv"`、`projectUuid`、`nodeKey`：准确的节点 ID，不能用名称或 URL。`projectUuid` 必须与请求 `target.projectUuid` 完全一致。

没有节点声明时显示 `needs-upload`；已有声明也只显示 `declared-unverified`。本阶段不会查询或接受“已验证”标记。每个文件版本只能声明一次，不能把同一平台节点复用给不同文件版本。

提示词准备时重新编译创作内容，去掉编译器自动附加的本地文件路径和 SHA 清单；随后按用途添加 `{{C2L_REF R01}}` 等本地槽位。源文字不能自行包含 `{{Node ...}}` 或内部槽位，避免引入未审核节点。

仅当目标和全部节点声明都齐全时才提供 `candidateNodeData`：参数中的本地槽位会转换为 `{{Node <nodeKey>}}`，上游节点 ID 列在 `upstreamNodeKeys`。这些是待核对的节点数据及入边清单，不是直接调用的 HTTP 请求或执行命令。没有声明时 `candidateNodeData: null`，本地槽位不能直接提交给模型。

## 核验和限制

准备和验证每次都会重读文件并核对哈希。准备包同时绑定当前镜头/场景/资产/声音主档、请求、模型快照与平台声明。任何变化或准备包篡改均要求重新准备；先改源数据而未重新编译时会报告旧提示词失效。

本地检查不证明平台节点真实存在、文件与远端内容一致、附件实际顺序、账号权限、供应商计费、真实声音一致性或生成效果。`candidateNodeData` 仍不可执行，历史价格和旧批准均不适用。下一阶段须先完成具体素材及平台节点的读回核验，再另行处理报价、预算和生成批准。

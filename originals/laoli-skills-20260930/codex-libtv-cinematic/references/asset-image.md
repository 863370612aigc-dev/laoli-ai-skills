# 单张原创人物图执行

本入口解决第一张角色参考图尚不存在的问题。它不会生成整个短片，也不会更改角色锁定、商业权利、分镜或原稿。旧 `c2l.mjs` 的无生成门禁保持有效。

## 本阶段范围

- 精确选择 `Lib Image`（`lib-image-2`）或 `Lib Image 2.5 Pro`（`lib-image-2.5-s`），零参考输入的 `image2image` 模式。不得把两者混用，也不默认切换 Fast、超高或极致画质。
- 仅原创成年虚构角色，正面半身；3:4、2K、high、1 张。
- 明确已有画布 UUID 和普通分组 UUID；为本计划新建一个独立图片节点。
- 一次初始生成、零自动付费重试；每次新尝试都需要新的报价和精确批准。
- 下载保留平台默认水印设置；不声明未知会员权益。输出仍待人工检查脸、服装、构图、清晰度与可用性。

## 请求文件

保存到生产包内。下列 `null` 是待填写项，不是零费用，不可建立计划。

```json
{
  "schemaVersion": 1,
  "kind": "original-character-image",
  "productionSlug": "example-production",
  "assetId": "char-main",
  "prompt": "在这里填写用户将审阅的完整原创成年虚构角色提示词。",
  "modelKey": "lib-image-2",
  "modelName": "Lib Image",
  "mode": "image2image",
  "ratio": "3:4",
  "resolution": "2K",
  "quality": "high",
  "count": 1,
  "initialAttempts": 1,
  "maxPaidRetries": 0,
  "inputAssetIds": [],
  "target": { "projectUuid": null, "groupNodeKey": null },
  "quote": { "amount": null, "unit": "credits", "source": null, "observedAt": null, "expiresAt": null },
  "budgetCap": null
}
```

`amount` 和 `budgetCap` 必须使用同一单位（积分 `credits` 或人民币 `CNY`）；`source` 写可复核的账户报价来源，禁止密码、令牌或 Cookie。日期使用 UTC ISO 格式。根据实际报价有效期填写 `expiresAt`；平台未承诺有效期时，先现场核价并设置短的人工复核期限，不能把它描述成平台承诺。不要为通过程序写测试价格。模型目录、宣传折扣和会员起价都不能替代当前账户报价。本地数值检查不能强制供应商锁价或限制供应商实际扣款。

`project.json` 的 slug 和 `assets.json` 的人物 ID 须存在。人物可以保持 `locked:false` / `rightsStatus:unknown`，因为当前只是生成待审候选；这些字段不会被自动更新。

选择 Pro 时把示例中的 modelKey/modelName 同时改成 `lib-image-2.5-s` / `Lib Image 2.5 Pro`，再核实该型号报价。新型号可能不返回 schema.modelName，程序会核对精确型号映射、查询名称和两处 modelKey，不因名称缺失而放宽到任意模型。计划内预算是拟议单次上限，必须随完整计划批准后才能执行。

## 执行顺序

```text
node "<skill-root>/scripts/asset-image.mjs" plan --project "<production-dir>" --request "<request.json>"
```

只读查询当前模型，验证参数支持与报价/预算/目标，把不可变计划写入 `.asset-generation/plans/`。把计划、完整提示词、节点名、目标和费用交给用户审阅。节点名为 `[C2L:<productionSlug>] <assetId> <planId>`；本次只新增这个图片节点并生成 1 张，不新建画布或分组。需要新建目标时先展示该具体动作并获得相应授权。

收到工具输出对应的精确 `批准人物图 ASSET-...` 后：

```text
node "<skill-root>/scripts/asset-image.mjs" approve --project "<production-dir>" --plan "<plan.json>" --phrase "批准人物图 ASSET-..."
node "<skill-root>/scripts/asset-image.mjs" execute --project "<production-dir>" --request "<request.json>" --plan "<plan.json>" --approval "<approval.json>"
```

`execute` 会收费。CLI 自己同步等待终态，外部不要加 timeout、后台脱离进程或另行轮询。状态记录写入 `.asset-generation/executions/<planId>/state.json`，并在首次远端写入前占用该计划。再运行同一计划会拒绝；并发进程也只能有一个占用成功。不要删记录以解除门禁。

## 中断与回收

```text
node "<skill-root>/scripts/asset-image.mjs" recover --project "<production-dir>" --plan "<plan.json>"
```

只查询已绑定图片节点并调用官方 `download`，不触发生成、上传或创建。下载到独立新目录，检查单文件图片签名并计算 SHA-256。输出包含本地绝对路径，状态 `downloaded-pending-review`。签名检查不代表图片尺寸、人体细节或美术质量合格，后续必须打开实图验收。

若在创建节点后、提交生成记录前崩溃，`recover` 会按精确节点名只读核对，输出 `reconciliation.json`，报告候选节点及当前是否有输出，保持 `paidSubmission:unverified`。无输出不能证明没有扣点，因此不会自动继续原计划。先核对平台任务与账单，再决定是否另建一个需重新批准的计划；不靠删除本地记录恢复收费调用。

失败类型与处理：

- `ASSET_IMAGE_QUOTE_REQUIRED` / `...TARGET_INVALID`：没有数值报价或目标；补齐具体请求，不能生成。
- `ASSET_IMAGE_PLAN_STALE`：请求与批准计划不同；重新审阅、建计划、批准。
- `ASSET_IMAGE_MODEL_CONTRACT_CHANGED`：当前模型返回的契约变化；重新核价与计划。
- `ASSET_IMAGE_ALREADY_CLAIMED`：该计划已尝试，先查看状态；不要重复执行。
- `ASSET_IMAGE_RECOVERY_BINDING_UNVERIFIED`：创建结果或本地保存不确定；核对目标分组与唯一节点名，不自动创建第二个节点。
- `ASSET_IMAGE_OUTPUT_NOT_READY` / `...DOWNLOAD_UNVERIFIED`：不宣布出图完成。核对官方生成状态后仅回收；需要付费重做则另建计划。

本地测试模拟官方 CLI 的返回，验证批准、并发防重放、读回及下载流程；它们不证明当前账户真实扣点或实际图片质量。首次真实执行也用于核实官方响应契约，遇到未知响应按失败停止。

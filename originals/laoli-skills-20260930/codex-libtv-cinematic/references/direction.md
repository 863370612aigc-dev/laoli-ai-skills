# 导演数据契约

`shot.direction` 为可选的本地源字段。新制作包使用它；历史包可以保持原样，但不具备这里描述的新核验。它不代表图片已存在、模型已接受参考或成片已验收。数字与状态表可以检查，表演好坏和画面是否符合文字仍须看结果。

## 字段

提供 `direction` 时必须同时提供以下三项，不接受 null 或不完整对象。

| 字段 | 内容 | 检查范围 |
|---|---|---|
| timeline | 非空数组，每段有 startSeconds、endSeconds、action | 有限数值；从 0 开始，有序、连续、不重叠，覆盖 durationSeconds，容差 0.000001 秒 |
| acting | 数组，每名角色一项；无角色表演可空 | assetId 必须是当前 assetRefs 中的角色，不重复；下述文字字段均非空 |
| continuity | fromShotId、entry、exit，可选 resetReason | 身份、状态键、同场更早来源、首尾衔接；不解释自然语言含义 |

`acting` 每项有 `assetId`、`intention`（目的）、`obstacle`（阻力）、`tactic`（策略）、`subtext`（未说出口的意图）、`behavior`（可见行为）、`startEmotion`、`endEmotion`、`gazeTarget`。情绪字段是摘要，可见变化要写进 behavior 和 timeline；潜台词不会被加入对白。

`entry` 和 `exit` 都是 `{assetId, values}` 的数组，当前 assetRefs 每项恰好出现一次。values 是非空的字符串键值表，建议固定本场词汇，例如 screenPosition、bodyDirection、gazeTarget、heldBy、lid、breathing。每个资产的 entry/exit 使用相同键集合；位置或物体状态可在本镜内发生变化。不会从任意文字中自动识别或补齐这些键。

`fromShotId: null` 表示没有声明前驱，如新场景或独立镜头；提供 ID 时必须指向 shots 数组内更早、同场景且有 continuity 的镜头。两个镜头共有资产的出口与入口逐键匹配，缺键或异值都会报错。回忆、时间跳跃或有意重新交代状态，先写清非空 resetReason；它会产生警告并进入提示词，不能把普通接切都当成状态重置。新场景另起来源，不用重置理由绕过场景关系校验。

## 示例：4 秒内拿起杯子

以下仅为 `direction` 字段示例，其余 shot 字段仍按现有生产包契约填写。假设当前 assetRefs 为 `char-host` 与 `prop-cup`，两项已在资产表中定义。

```json
{
  "timeline": [
    {"startSeconds":0,"endSeconds":1,"action":"主持人看向桌上的杯子，右手停在杯柄前。"},
    {"startSeconds":1,"endSeconds":3,"action":"右手握住杯柄并提至胸前，杯口始终向上。"},
    {"startSeconds":3,"endSeconds":4,"action":"主持人看向杯沿，轻轻呼气，杯子保持稳定。"}
  ],
  "acting": [{
    "assetId":"char-host",
    "intention":"确认杯中饮品可以入口",
    "obstacle":"杯壁仍然温热",
    "tactic":"先停下观察再谨慎提杯",
    "subtext":"想喝却不愿显得着急",
    "behavior":"伸出的手先停一下，握柄后肩膀逐渐放松",
    "startEmotion":"谨慎",
    "endEmotion":"安心",
    "gazeTarget":"桌上杯柄到胸前杯沿"
  }],
  "continuity": {
    "fromShotId":null,
    "entry":[
      {"assetId":"char-host","values":{"screenPosition":"画面左侧","rightHand":"空手"}},
      {"assetId":"prop-cup","values":{"position":"桌面右侧","heldBy":"无人"}}
    ],
    "exit":[
      {"assetId":"char-host","values":{"screenPosition":"画面左侧","rightHand":"握杯柄"}},
      {"assetId":"prop-cup","values":{"position":"主持人胸前","heldBy":"主持人右手"}}
    ]
  }
}
```

下一镜填写它自己的完整 entry，并把 fromShotId 指向上镜 ID。杯子若无解释地回到桌面，校验会报告当前入口字段的差异。更改用 `revise-shot --field direction` 并传完整 JSON 值，附单次修订理由；不要把旧提示词当作源文件。

## 与旧字段的关系

- 为兼容旧包仍保留 actionTiming；有 direction 时编译使用数值 timeline，旧文字时间表不再作为运动提示词的时间来源。Codex 更新源数据时应同步核对两者，不从旧字符串猜数值。
- performance 仍是总体描述；acting 逐角色补充到 PERFORMANCE 区块。firstFrame、blocking、continuity 原文字仍保留，Codex 必须检查它们与状态表的一致性；当前程序不能自动理解矛盾的两段中文。
- 图片提示词只接收 entry，防止末尾动作提前出现在首帧。视频提示词接收 entry、exit、时间和表演；不会把前驱 ID 或“同上一镜”这种外部依赖作为提示词上下文。
- `validate`、正式/草稿 `review`、`compile` 均经过同一个校验；非法方向数据不能靠草稿模式放行。
- 单镜修订清空该镜派生提示词并退回草稿。改动前驱出口后必须重新校验整个包；后继入口冲突时由负责人选择修后继或撤回改动，不自动改写故事。重新编译改变提示词哈希，旧生成计划不能直接复用。

这里没有自然语言物理模拟、自动对嘴核验、参考文件真实性检查、实际图像连续性检测、角色主档自动注入或 provider 提示词精简器。不要用区间有效或字符串相同替代这些验收。

# LibTV 契约

## 权威性与版本

权威来源是当前机器上的实时 `libtv --help`、`group --help`、`node --help` 和目标模型 schema；本地脱敏 fixture 只记录一次观测结果。当前记录的 CLI 版本为 1.1.3，`group`/`node` help 提供列表、创建、项目/分组范围和更新所需的命令面，包括 `group list`、`group create`、`node list`、`node create`、`-p/--project`、`-g/--group` 和 `-u/--update`。CLI 升级后必须重新运行 fixture contract 并复核字段，不能复用旧假设。

## 允许的无生成面

以下仅限无 `--run` / `-r` 的查询或受范围约束的画布文档同步：

- `account info`：只读账号信息，不读取或输出凭据。
- `project` 查询：读取项目列表或指定项目，不依赖默认项目。
- `group`：`group list -p <project>` 读取分组；需要同步时可用显式项目创建隔离分组，但不带 `--run`。
- `node`：文本用显式项目和分组执行列表、查询、创建或 `-u/--update` 更新；分镜表用同一显式项目、不带分组。所有命令不带 `--run`，且创建必须显式指定类型。
- `model` 查询：读取模型 schema，用于证明计划中的模式、比例、分辨率、时长、数量和参考数量受支持；查询不是生成授权。

禁止的命令或开关包括 `script storyboard`、`image shortcut`、任何 `--run` / `-r`（包括赋值形式）、`upload`、`login` 和 `logout`。这些字符串即使出现在 payload 文本中也不能被当成执行开关；但作为独立参数或开关值时必须拒绝。

## 固定文档和 rows 映射

同步只规划五个节点，顺序和类型固定为：`Project Brief`（text）、`Asset Bible`（text）、`Scene Bible`（text）、`Master Storyboard`（script）、`QA Status`（text）。text 节点使用 `text.content`，其值是字符串数组；script 节点使用 `script.rows`，其值是分镜行数组。

2026-09-08 真实 CLI 1.1.3 拒绝在普通分组内创建脚本/分镜表。因此四份文本位于隔离分组内，唯一分镜表位于同一项目根层，以带生产包前缀的精确名称及持久化 `nodeKey` 识别；不能把五份文档都在普通分组内作为可执行契约。首次同步即使分组尚不存在，也必须检查项目范围的同名分镜表冲突。

每个 storyboard row 的固定映射如下；下表按 `scripts/lib/libtv-sync.mjs::toLibTvRows` 的当前实现描述组合规则，源码表达式中的 `\n` 在运行时成为实际换行：

| 本地镜头信息 | LibTV 字段 |
| --- | --- |
| `shot.shotId` | `id` |
| 数组索引 `index + 1` | `shotNumber` |
| `shot.durationSeconds` | `durationSeconds` |
| `${shot.beat}\n第一帧：${shot.firstFrame}\n摄影结果：${shot.optics}` | `plotDescription` |
| `shot.characterAssetIds` 映射为每项的 `asset.name`、`${asset.descriptor}；状态=${asset.state}` 和 `asset.referenceImageUrl || ""` | `characters` |
| `shot.shotSize` | `shotSize` |
| `shot.blocking` | `characterAction` |
| 仅 `shot.performance` | `emotion` |
| `${location.name}；${location.descriptor}；${scene.landmarks.join("；")}；${scene.screenDirection}；${scene.subjectDistances.join("；")}`，其中 `location` 来自 `scene.locationAssetId` | `sceneTags` |
| `${shot.lighting}；${scene.palette}` | `lightingAndAtmosphere` |
| `shot.audioEffects` | `audioEffects` |
| `shot.dialogue` 按行取说话者资产名、`line.text` 和 `line.delivery`，再用换行连接 | `dialogue` |
| `shot.imageGenerationPrompt` | `imageGenerationPrompt` |
| `shot.videoMotionPrompt` | `videoMotionPrompt` |

当 `shot.referenceFrameImage` 为 truthy 时，额外写入 `videoReference: { referenceFrameImage: shot.referenceFrameImage }`；否则省略该字段。实现没有把 `scene.keyLight`、独立目标/障碍或音乐要求写入这些 row 字段，不能在契约中声称存在这些映射。

文本更新使用 `-u content=<JSON string[]>`；分镜更新使用 `-u rows=<JSON array>`。完整 GEO、引用职责、物理规则、版本和成本仍以本地生产包为准，不强行写入 LibTV 未提供的自定义列。

## 可读内容与创建坐标

资产表、场景表和 QA 使用中文分节纯文本，仍写入 `content: string[]`；Brief 原文和分镜 rows 映射保持不变。旧 JSON 内容基线不被重置：首次格式迁移规划为 update，远端同时修改时仍按原哈希报告冲突。QA 显示目标时长、分镜总时长、差额和校验警告，不表示生成/成片验收，也不随 `SHOTS_VALIDATED` 到 `LIBTV_SYNCED` 的本地阶段变更而改变内容。

CLI 1.1.3 的 `--x/--y` 只用于创建，放在父命令上：`node --x X --y Y create NAME -t TYPE -p PROJECT [-g GROUP] -u FIELD=VALUE`。四文本位置（组内）为 Brief `(20,20)`、Assets `(620,20)`、Scenes `(20,520)`、QA `(620,520)`；分镜表位置（根层）为 `(1240,0)`。此计划只避免本生产包的新建节点使用同一坐标；不证明任意文本尺寸或多生产包之间无重叠。更新及 noop 不发送坐标、不改变已有节点布局。

当前公开 CLI 没有已有节点移动/自动布局接口，`-u` 只写 `data`；禁止把 `-u position` 当成根坐标修改。新建坐标行为尚需在实际新生产包中做视觉验收，原有演示节点的重叠未被修复。

## 身份、范围与读回

分组列表的当前外形包含 `groupNodeKey`、`name`、`childNodeIds`、`childCount`；分组节点列表中的节点以 `id`、`type`、`name` 返回。单节点查询的当前外形包含 `nodeKey`、`data`、`nodeType`、`name`，其中 `data.type`、`data.name` 和 `data.content` 或 `data.rows` 是内容契约。节点身份使用项目绑定的 `nodeKey`；不能因名称相同就收养另一个节点，也不能用全局哈希代替缺失的节点基线。

列表响应必须同时核对范围：`group list` 的 `projectUuid` 必须与请求一致；分组 `node list` 的 `projectUuid`、`groupNodeKey` 必须与请求一致。根层分镜表通过 `node list -p <project>` 在全项目列表中定位；该响应必须为精确 `projectUuid`、`scope: all`，且不能带非空 `groupNodeKey`。全项目列表包含分组内节点，不代表所有条目都位于根层；只把分镜表候选交给对应的节点绑定检查。范围错误分别以 `LIBTV_GROUP_LIST_SCOPE_INVALID` / `LIBTV_NODE_LIST_SCOPE_INVALID` / `LIBTV_ROOT_NODE_LIST_SCOPE_INVALID` 停止，不继续查询对应节点或写入。单节点查询样例没有这两个范围字段，不凭空要求它们存在。

任何平台查询前先确认本地 `project.libtv.nodes` 是对象；缺失、null、数组或其他类型以 `LIBTV_BINDINGS_INVALID` 停止。不要把坏绑定表自动清空后继续创建，否则可能丢失已有节点关系。

模型查询 `model <name>` 不带项目/分组范围。`group list` 使用显式 `-p <project>`；根分组创建只带显式 `-p`，没有可用 `-g`；文本节点操作使用显式 `-p <project>`+`-g <groupNodeKey>`；分镜表节点操作使用显式 `-p <project>`，不带 `-g`。这些规则覆盖节点列表、查询、创建和更新。先 dry-run 规划每份文档的项目/分组位置，再逐次写入并立即保存本地绑定。任何双边修改、节点类型/名称/ID 不符、远端内容哈希不符或写入失败都停止，不能覆盖或自动重放；只读对账明确已完成节点和剩余操作后，才可按仍有效的具体授权处理剩余内容。

`sync-libtv --apply` 完成后必须读回全部五个节点，核对 exact name/type/value hash，并核对 storyboard 行数、`shotNumber`、`imageGenerationPrompt` 和 `videoMotionPrompt` 等核心字段；全部一致后才可提升本地同步状态。只有 CLI 成功而没有读回证据，不算完成。

---
name: codex-libtv-cinematic
description: >-
  将创意 Brief、剧本和参考素材整理为资产表、场景 GEO 和逐镜头提示词，
  安全同步到 LibTV；所有可能收费的媒体生成必须先创建不可变计划并获得明确批准。
---

# Codex 到 LibTV 的电影化编排

这是一个先规划、再校验、最后由用户确认同步的编排 Skill。文档同步路径保持无生成；生产包是本地事实源。另有独立的单张原创人物图入口，须按下文创建具体计划后批准执行。任何可能收费的媒体生成都必须另建不可变计划，绑定 `planId`、提示词哈希、资产范围、尝试次数和已知价格/额度，并取得明确批准。

本文将 `<skill-root>` 定义为本 `SKILL.md` 所在目录，即包含 `scripts/` 与 `references/` 的目录；将 `<production-dir>` 定义为生产包目录。Windows 路径可能包含空格，因此项目路径一律放在双引号中。真实入口是 `node "<skill-root>/scripts/c2l.mjs"`；不存在可直接调用的 `c2l` shell 或 npm 别名。

## 工作顺序

严格按以下顺序推进，每一阶段完成后停在下一道门禁：

1. **读取项目状态。** 读取 `project.json`、Brief、资产、场景、镜头和既有事件；确认生产包路径、当前状态、版本、绑定和未解决阻塞。不读取或保存密码、Cookie、Token、验证码或登录链接。
2. **判断当前阶段。** 根据项目状态和校验结果确定下一步；不得跳过锁定、校验或批准，也不得把旧的 `planId` 当作当前计划。
3. **每次只问一个缺失问题。** 只询问一个会改变作品方向、资产身份、场景连续性或同步范围的问题；得到回答后重新判断，不把一串假设当成确认。
4. **资产锁定。** 建立资产表，记录稳定 `assetId`、描述器、状态、参考职责、权利状态和提供方绑定。只有用户确认且 `locked` 后，资产才可进入镜头编译；不确定的权利或身份保持阻塞。
   参考文件登记在 `assets[].referenceMedia`，用 `shots[].referenceBindings` 指向准确的资产、文件版本和用途；按 [参考素材绑定](references/reference-media.md) 检查缺失、错绑和 SHA-256。本地文件须位于生产包内，不能将 URL 或平台节点名当成本地文件校验结果。已启用绑定的镜头要覆盖每项在镜资产；旧包未启用时保留警告，不自动迁移。
5. **场景 GEO。** 为地点建立地标、左右关系、主体距离、180° 轴线、摄影机允许区域、主光方向、色板和连续性基线。镜头要重述当下位置、朝向和视线，但不得无故改写场景 GEO。
6. **镜头编译。** 为每个镜头封存第一帧、空间调度、景别、摄影机、动作时间、物理、灯光、表演、音频、对白、连续性和防错锁，然后编译图像与视频提示词。新项目按 [导演数据契约](references/direction.md) 填写 `direction`，包含数值时间线、人物意图与可见行为、首尾状态和明确的衔接来源。旧包不自动迁移；缺少这些字段时不能声称已完成跨镜状态核验。编译产物不是静默手工编辑面。
   有对白的角色按 [角色声音主档](references/voice-profiles.md) 建立 `project.voiceProfiles`，角色用 `voiceProfileId` 引用。同人物的不同外观资产可共用一档；语言、声音描述、目标语速和发音规则自动加入视频对白编译。对白原文保持不变，`delivery` 只写本句表演方式；不得将统一声线或语速偷偷改在某句中。文字规范通过不代表声音一致性已验收。
7. **`validate`。** 运行 `node "<skill-root>/scripts/c2l.mjs" validate --project "<production-dir>"`，修复所有硬错误；警告要呈现给负责人。未通过时不得同步或建立可执行生成计划。
8. **`compile`。** 先运行 `node "<skill-root>/scripts/c2l.mjs" compile --project "<production-dir>"` 做预览；确认后必须再运行 `node "<skill-root>/scripts/c2l.mjs" compile --project "<production-dir>" --write` 持久化 `shots.json` 和 `project.json`。未持久化的编译结果不得进入 LibTV dry-run；编译必须可重复，且当前镜头的派生提示词和 QA 状态必须有效。
9. **LibTV dry-run。** 在完成带 `--write` 的持久化编译后，运行 `node "<skill-root>/scripts/c2l.mjs" sync-libtv --project "<production-dir>"`，不带 `--apply`，只读取目标项目/分组、规划五份文档并报告 `create`、`update`、`noop` 或 `conflict`。发现双边修改、身份不符或契约不确定时停止。
10. **用户确认。** 展示画布、隔离分组、节点名称、每个节点的位置、操作摘要、哈希和冲突结果；四份文本在隔离分组内，分镜表在同一画布根层。只有用户对这次具体无生成同步作出明确动作级确认，才可继续。规格批准或“以后同步”不替代本次确认。
11. **`sync-libtv --apply`。** 仅在 dry-run 无冲突且收到确认后运行 `node "<skill-root>/scripts/c2l.mjs" sync-libtv --project "<production-dir>" --apply`。首次根分组创建使用显式 `-p`；文本节点列表/查询/创建/更新使用显式 `-p` 和 `-g`；分镜表使用显式 `-p`，不带 `-g`。平台禁止在普通分组内创建脚本/分镜表。根层候选列表必须返回 `scope: all`，不得继承目录默认分组。成功后保存本地绑定；任何写入或保存失败都停止并报告人工对账，不自动重放。
12. **读回验证。** 运行 `node "<skill-root>/scripts/c2l.mjs" verify-libtv --project "<production-dir>"`，逐项读回五份文档，核对节点身份、类型、值哈希、分镜行数和核心字段。只有全部读回一致，才把本地状态提升为已同步；命令成功本身不是验收证据。

## 方法调用

本 Skill 的制作方法依据用户指定资料中的 **HELL GRIND 制作 Brief、LIRA、ACTING、CINEDANCE V4**；官方 Higgsfield CLI Skills 是另一个工具来源，不计入这四项。具体来源及版本边界见 [来源记录](references/method-sources.json)。采用的是适合当前项目的方法，不代表已复刻电影、安装上游插件或验收成片。

写新片或修订镜头前读取 [制作方法](references/creative-methods.md)，按实际任务使用图像、表演、镜头或后期条目；不要每次加载上游全部原文。导演字段、编译和检查的精确边界见 [导演数据契约](references/direction.md)。向用户报告检查结果和缺口；资料中的“隐藏质检”“只输出英文”不能覆盖用户的语言、审阅或解释要求。

## 脚本完整性与可读审阅

接收用户脚本后，在 `brief.md` 中保留原稿，并列出关键情节/对白与镜头 ID 的覆盖关系；未覆盖的段落、主动删改和创作假设必须明确说明。不得为了通过校验而缩短原稿或把未确认的人物设定标为用户已确认。该覆盖关系由 Codex 审阅，当前没有语义完整性自动评分器。

在第 8 步完成持久化编译后、第 9 步远端 dry-run 前，先运行 `node "<skill-root>/scripts/c2l.mjs" review --project "<production-dir>" --write`，向用户展示返回的 `review.html`。这是离线、无脚本的中文审阅页，包含资产、场景、逐镜分镜及可展开的图像/视频提示词。无 `--write` 只预览摘要；不会联网或改写生产包源文件。脚本修订后重新生成，旧 HTML 不会自动更新。

用户尚未确认 Brief、资产或场景时，先建立分镜草案，运行 `node "<skill-root>/scripts/c2l.mjs" review --project "<production-dir>" --draft --write`，展示 `review-draft.html`。仅暂时允许 Brief 未批准、资产/场景未锁定及商业素材权利未知这四类待确认项；真实字段与引用错误仍须修复。草案提示词只在内存中预览，不改写生产源文件，不代表持久化编译通过。不得为展示草稿而伪造批准或锁定；用户确认后仍需正常校验、编译与同步门禁。

审阅页列出参考文件、精确版本、用途、使用镜头和声音主档。CLI 的 `validate`、`compile`、`review` 每次只读核验本地文件和哈希，缺失、内容变化、越界路径或绑定错误均阻塞；纯内存函数仅做结构校验。文件哈希不是媒体解码、身份识别、素材权利或声音听感验证。修改文件须登记新版本及新哈希，再通过 `revise-shot --field referenceBindings` 更新镜头关联并重新编译；修改声音主档也须重新编译，旧计划和旧提示词会失效。`revise-shot` 可修复引用已缺失文件的绑定，本身不宣称文件核验通过。

常规编译中的本地参考清单只供审阅。需要准备具体模型输入时，按 [模型提交准备](references/submission.md) 运行 `node "<skill-root>/scripts/c2l.mjs" prepare-submission`，显式提供当前镜头、模型快照、参数、选中/排除的参考及可选平台节点声明。当前适配 `lib-image-2.5-s` 的图片参考，以及 `star-video2` 的单图、多图和混合参考；具体模式与参数边界见 [提交契约](references/submission-contract.md)。

该路径去掉自动附加的本地路径/哈希清单，保留完整创作文字，并生成模型参数、稳定附件槽位及声明节点的映射。缺少句柄时明确待处理，有句柄也只标记未验证；不能把文字、文件哈希或节点声明当作平台已接收媒体。`--write` 只保存本地 JSON、HTML 和纯文本审阅稿。用 `verify-submission` 重新核验准备包新鲜度；任何源数据、声音主档、参数、模型契约或节点声明改变都需重新准备。

准备包始终不可执行，不替代生成计划或批准；当前报价/预算、素材内容、平台节点读回及真实声音小样仍需单独处理。此入口不联网、不上传、不创建节点、不触发自动素材校验或收费生成，不放开原 runner。

核对目标时长和所有镜头时长之和、未覆盖情节、角色参考图及连续性。时长差额和参考图缺失属于待确认事项，不能把结构校验通过表述为完整作品或成片质量已通过。已有演示仅 1 镜、4 秒，不能当作完整 30 秒短片。

资产、场景和 QA 同步为中文分节文本，本地 JSON 继续作为事实源。QA 的内容不依赖同步前后阶段变更，因此重复同步仍可为 noop；远端读回结果单独报告。

新建文本节点按分组内 2×2 坐标排列，新建分镜表使用根层坐标。预览中的 `creationPosition` **仅用于 create**，不代表已有节点的新位置。当前 CLI 没有公开的已有节点移动接口；原画布的重叠、跨生产包排布和新建坐标的真实视觉效果须单独验收，不能使用 `-u position` 或删除重建来冒充修复。可先用本地审阅页阅读全部内容。

## 镜头修订与迭代

镜头提示词、摄影机描述或其他源字段发生变化时，必须调用 `node "<skill-root>/scripts/c2l.mjs" revise-shot`，一次只改一个已允许的源字段，并提供理由。不得直接编辑已编译的提示词或静默改写 `shots.json`。命令返回的 iteration 事件必须展示并保存；它记录变更字段、前后哈希、版本和被失效的 `planId`（如有）。修订后重新执行 `validate`、`compile` 和后续门禁。

## 错误诊断

失败命令保持非零退出码、stdout 为空、stderr 首行为错误码。校验、同步冲突或读回失败若有具体问题，stderr 第二行为一个 JSON，包含 `issues`（错误类别、字段或文档路径、说明）、`omittedIssueCount` 和 `nextAction`。先按这些位置修复；不要因为 stdout 为空就重复执行写入。诊断最多展示 100 项，不包含完整文档、提示词或远端原始响应。修复后重新校验和预览；编译成功仅证明数据通过本地门禁，不证明镜头或成片的视觉质量。

## Higgsfield 路由

需要 Higgsfield 时，先运行只读的 `node "<skill-root>/scripts/c2l.mjs" higgsfield-preflight`，仅使用当前可用/已安装的官方插件 ID，或经过校验的官方 Skills manifest。精确官方插件优先；不能把 README 数量或名称相似的插件当成身份凭证。结果为 `ready` 才能进入本地 `plan-generation` 和 `prepare-higgsfield-handoff`。

结果为 `install-required` 时，只报告准确路由、来源、版本/哈希或插件 ID、安装动作和登录检查点，然后停在用户授权点；不得自行安装插件、登录、加入共享项目、读取凭据或调用生成服务。本阶段也不证明账号已登录、项目有权限或插件可执行。

## 生成与费用边界

`c2l.mjs` **没有生成执行命令**。`node "<skill-root>/scripts/c2l.mjs" plan-generation` 只创建镜头计划，`approve-plan` 只记录该计划批准，`prepare-higgsfield-handoff` 只产生 `mode: prepare-only` 的本地 JSON。价格未知或批准缺失时保持准备态；不得先执行再补计划。

旧无生成 runner 继续禁止 `script storyboard`、`image shortcut`、任何带 `--run` 或 `-r` 的命令（含赋值形式）、`upload`、`login` 和 `logout`。不得放开 runner 或绕过计划直接运行收费命令。无生成查询、分组和节点读写契约见 [LibTV 契约](references/libtv-contract.md)；编排方法见 [方法摘要](references/methodology.md)。

## 首张原创人物图

独立入口为 `node "<skill-root>/scripts/asset-image.mjs"`，限定明确选择的 Lib Image 或 Lib Image 2.5 Pro、零参考输入、3:4、2K、high、1 张、1 次尝试、0 自动重试。不能把这两个型号或 Fast 版混用，也不能自动升级画质为 xhigh/max。用途是建立尚不存在的原创成年虚构角色参考，不要求预先锁定这张图；这个例外不放宽镜头编译、整片生成或商业权利门禁。不能用于产品改图、真人换脸或批量视频。操作细节及请求字段见 [单张人物图执行](references/asset-image.md)。

先核实当前账户对上述精确参数的数值报价、预算及目标画布/普通分组。CLI 模型 schema 不含账户报价；不能把官网会员最低价或测试假报价当成实际价格。展示完整提示词、目标、新节点名和本次费用后，依次执行 `plan`、收到 `批准人物图 ASSET-...`、`approve`、`execute`。不要代用户填写批准短语。计划文件对内容、目标、报价、模型契约做哈希绑定；任何变化都须重新建立并批准计划。

`execute` 是唯一新收费入口；内部通过官方 CLI 创建独立图片节点，存下绑定，提交一次生成并等待 CLI 终态，再读回和下载。执行前持久化占用记录；任何中断都不自动重放。`recover` 仅查询和下载已绑定结果；绑定缺失须人工对账，不能清空执行目录重试。回收产物是 `downloaded-pending-review`，不能自动改为角色已接受、素材权利已确认或成片验收通过。实际运行前仍须核对账户报价，本地 `budgetCap` 不是供应商端扣费上限。

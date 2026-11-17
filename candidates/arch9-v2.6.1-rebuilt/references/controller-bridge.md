# v2.6.0 单项控制器与宿主桥接

这是可执行的任务管理器，不是生图引擎、后台服务或自动三维工具。它不会直接调用任何图像API，也不会保证宿主执行本文件。该版本尚未通过新生成的完整九图验收。

## 1. 开始前，检查真实能力

执行者不是用户，完成以下工作：读取当次建筑；填写现有source-analysis.json；核实生图、参考绑定、单项作用域、读图、Python后处理五种能力。capabilities.example.json默认未验证；不得批量改为verified。证据必须来自当前工具契约和实际可用入口。

`request_contract`分explicit_prompt、isolated_context、context_inferred。只使用真实支持的参数。若工具规定prompt为null/弃用，不能通过改写该字段、另造API、假装subagent等方式绕过；本地brief也不会自动进入它的输入。context_inferred须记录实际单项校准证据；若连续结果仍服从旧的整组拼图上下文，停止该路线，不进行第3次同类尝试。可用另一真正支持隔离的执行环境时再迁移，而不是给用户九次人工任务。校准图若合格可复用，但须核验并登记，不能重复计数。

没有条件就明确“当前路线未通过能力检查”，不把未执行的九图流程描述成已启动。只更新规则时不生图。

## 2. 初始化与唯一活动任务

在技能目录执行，示例路径须替换为本轮实际路径。所有临时、失败、记录与子图在work/qa；final只放成品。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run init \
  --reference /mnt/data/current-reference.png \
  --analysis /mnt/data/source-analysis.json \
  --capabilities /mnt/data/capabilities.json --width 1600 --height 900
python scripts/workflow_controller.py --run /mnt/data/arch9-run next
```

`next`发放唯一token以及当前一项的brief，不包含其他八张要求。先完成原图可见性最强的方向，其他白底随后。存在可运行的白底任务时不能跳到场景。已完成任务不能再次领取。以同一个运行目录继续，不重新初始化来重置尝试次数。

01–07均是单张完整画面；08a–08d是施工单图；09a–09i是独立细部；08/09本身是本地合成任务。总计22个内部条目，但用户最终只有9个成品文件，不代表必须生图22次，细节可用原生裁切。

## 3. 宿主调用一次、接收一次、实际观察一次

拿到single_asset任务后，执行者使用**当前真实可用**的图像工具只生成一张。禁止把整个技能或九图总清单塞回生成请求。新任务必须清除上个任务的白底/夜景/格图要求；只保留当前身份约束。参考必须是本轮输入或已核验派生图，不能用错误总拼图作新身份依据。

工具成功返回后，使用准确存在的路径；控制器立即把它复制到唯一编号文件中，避免下次imagegen.png覆盖。路径不存在就记录missing_reference/tool_error，不猜文件名，也不拿旧图片替代。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run submit --token TOKEN --image /actual/returned/image.png
python scripts/workflow_controller.py --run /mnt/data/arch9-run review --token TOKEN --observation /actual/review.json
```

observation.example.json只是空模板。先看图，再填写实际类别、实际版式、实际方向、视面与构件证据。不能从文件名得出观察结果。控制器检查记录与预期相符；它本身不识别画面语义，不能发现审核者撒谎或误判。

01–07出现多格直接退回；要求户外却收到白底直接退回；左右看错直接退回。单项总预算2次。两次作用域/类别/引用失控会暂停整轮，不再进行连串同类调用。几何失败只冻结受影响分支，其他已核验方向仍可进行。

接受观察记录不等于最终发布。白底还必须排版、复查；场景还有配对和整组审阅。

## 4. 必须真的运行后处理

白底候选在几何、关灯、明亮、完整主体等检查通过后才进入layout_pending。测量完整建筑边界，包括固定附属物；不能以关闭图层或裁掉雕塑凑留白。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run layout --token TOKEN
# 打开返回的实际图片，检查轮廓、材质及最终尺寸；不能直接自动填pass。
python scripts/workflow_controller.py --run /mnt/data/arch9-run approve-layout --token TOKEN --observation /actual/after-layout-review.json
```

复用既有数值排版：1920×1080对应270/540/270；1600×900对应225/450/225。只有主体范围可靠、几何完整时才有意义。超宽建筑为保持完整允许更多纵向留白，明确记录；绝不变形。此步骤不会关闭灯光或修补几何。

日景/夜景若原生尺寸只是近似16:9，可在审阅前用normalize统一缩小并作不超过约1%比例差的中心裁切。超过该范围应重新选择安全构图方案，不能拉伸。每次normalize之后的像素都需重新看图。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run normalize --token TOKEN
```

09只允许从当前登记主图或已接受图截取足够清楚的局部；crop-detail检查范围、像素与重复裁切，不代表裁切内容语义正确。不得把此前九联画裁开充当01–07。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run crop-detail --token TOKEN --source /actual/approved.png --box X0 Y0 X1 Y1
```

## 5. 四格、九格本地合成

四个施工阶段分别制作、核验，方向默认site/right/left/front；场地准备阶段有材料、师傅和小卡车，无竖立主体。建筑施工阶段均无运营设备或商品。构件与体量关系跟已核验主图一致。

九个细节主题按建筑实际存在部件适配，不硬造24H/IP/收银台。与原图和主图保持一致，冲孔等高风险纹理安排近景。

领取到08或09时，不调用图像模型；运行compose对已接受子图等比排入2×2或3×3，不裁掉子图内容、不插值放大。合成后还需审阅最后一张实际拼图。需要阶段名时用简洁中文后加，不能让模型重新设计整张；施工图不再默认强制标明“AI施工阶段示意”，仅按当次要求添加，不编日期或技术尺寸。添加文字后用processed登记本地排版修订并重新审阅，不能沿用旧摘要；processed只允许真实的排字、色彩转换或编码修订，新生图必须消耗新尝试，不能借此绕过预算。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run compose --token TOKEN
# 实际完成本地文字排版后：
python scripts/workflow_controller.py --run /mnt/data/arch9-run processed --token TOKEN --image /actual/labelled.png --base-pixel-sha256 CURRENT_HASH --method typesetting
```

## 6. 失败、恢复与交付

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run fail --token TOKEN --code wrong_view --evidence '实际观察到左面而非右面，近角与屋顶退线不符合右前机位'
python scripts/workflow_controller.py --run /mnt/data/arch9-run status
```

中断也占本次尝试，记录interrupted；不能把“调用已开始”计为已完成。恢复时读取已有状态，不重跑通过项。旧候选保留在work，错误候选绝不变成参考。检查图片被改动或依赖失效时，相关已接受图片转stale，并从final移到quarantine。retry-stale不重置预算；超过预算或作用域停机需要新的、可验证的方案，不能简单改token继续。

质量字段仍沿用run-manifest.example.json，由执行者按真实观察填写；不能复制测试夹具到生产。先单张、同侧配对、夜景景别，再整组和最终尺寸复查。

```sh
python scripts/workflow_controller.py --run /mnt/data/arch9-run release --quality-manifest /actual/current-quality-manifest.json
```

这个入口同时检查任务状态，并调用既有validate_release。缺一项、未后处理、引用过期、质量记录不全，都不生成完整交付包。通过后生成九文件zip和具有实际路径的delivery-index.json，展示时使用有效附件/图片/链接，不打印裸/mnt/data路径；宿主禁止生成后附文字时遵守宿主规则，不能借此宣称不存在的文件已交付。

## 7. 测试与承诺边界

`--offline-replay`只回放历史/人工候选，不需要假称有生成能力；该模式永远拒绝生产发布。程序测试和人工标注回放验证的是错误处理，不是自动识别图片，也不是新九图成功率。正式声称“稳定”前必须实际生成完整九图并核验，不能再用版本号或测试数取代结果。所有修改仍只发生在文件包，不代表已安装到用户账号。

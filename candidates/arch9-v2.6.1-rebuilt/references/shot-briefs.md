# 朋友圈9图skill｜逐图生成简报（2.3.0）

> v2.5.0 总执行与正式发布以 `production-control.md` 为准；本文件是专项参考。历史版本注记不覆盖本次原图和现行主规则。
> 当前执行及记录绑定以 `reliability-control.md`（v2.4.0）为准；编号不是固定生成顺序，历史审计不作为本次建筑事实。
> 2.3.0补充必读：`presentation-control.md`。生成前固定白底画布计划，之后实际测量/抗混叠排版；全新关灯白底与整洁有轻微使用痕迹的现场分离；同侧白底/场景机位必须有可见差异；规则圆孔在最终尺度单独核验。

> 2.2.0执行补充：先读 `strict-control.md`；源图分析和实际左右观察必须留存，白底通过程序等比排版而非只靠提示词，最后运行总交付记录检查。缺步骤不得宣称合格。


这是制作简报，不是固定API参数。先读取SKILL.md及geometry-and-scale.md。每张成品固定16:9；01–07分别是七张独立完整图片，只有08与09是内部拼格图。不要把九项任务合并成九联画。使用当前工具允许的输入方式，不把占位符原样送给工具，不硬编码模型、版本、额度或接口。

只选当前输出的一个简报交给生成器。九图列表只供调度使用，不能作为单次整张画面的版式指令。施工08使用四个独立子任务，合成前逐格检查；语义验收必须看实际结果，不可只读提示词。

## 通用身份约束

Create ONE output image of the SAME fixed building defined by the current valid user reference and the approved facade registry. Final canvas: landscape 16:9. Preserve the massing, width/depth/height relationships, roof geometry, front/left/right facade assignments, openings, corner joints, signs, intrinsic colors, integral attachments and mascot position. ONE coherent camera projection per scene. Do not flatten, stretch, shear, mirror or reassemble facades. Do not transfer a feature from one physical side to another. Unsupported geometry is a conservative, explicitly inferred assumption locked consistently across the set, never a verified as-built claim. Historical bundled images are examples only and never override the new subject. No generic cafe branding on a new building.

## 白底共同样式（WHITE_STYLE_ONLY）

This shared block specifies STYLE ONLY, never a camera direction: one independent 16:9 image; pure white seamless background and ground; clean new materials; physical lamps retained but OFF with no emissive glow; bright neutral environmental fill inside; restrained contact shadow; the whole building including roof sculpture and base occupies exactly 50% of the image height after deterministic layout with roughly one quarter of white space above and below. No people or unrelated surroundings. Preserve the actual building geometry. Camera direction is set exclusively by the individual shot below.

### WHITE_STYLE_ONLY additional non-negotiable checks

Turn OFF emission from every built-in luminaire, sign, backlit logo, 24H sign, strip, lightbox and cabinet light; keep their physical carriers readable under neutral broad studio fill. The interior is bright without visibly energized fixtures. No people, grime or wear. Do not transfer night-time bloom or a used-surface prompt into the white set. A generated candidate must still pass numeric post-layout, not claim exact margins from the prompt alone.

### REPEATED_SURFACE_CHECK (all applicable shots)

Preserve the source-supported perforation pattern as physical regularly spaced round holes with smooth rims and plate thickness, not random dots. Oblique views naturally project circles into ellipses; rows follow the panel perspective. Curved panels require curved-surface mapping. No fused holes, noise speckles, torn rims or moire. Assess at final output size; use a separate high-resolution close-up when holes become subpixel instead of enlarging physical hole diameters.

## 01｜白底严格正面

ONE independent photograph, NOT a grid. Strict head-on frontal elevation of the main entrance facade; camera centered on and perpendicular to that facade, level verticals. NEITHER the left nor the right side wall is visible. Do not relocate side-wall features onto the front. Preserve genuine asymmetry. Long-distance telephoto / near-orthographic appearance, no exaggerated perspective. Seamless pure white background and floor, only restrained contact shadow. New clean matte materials, no artificial weathering. Lamps remain physically present but emit no glow; neutral broad environmental fill keeps the interior bright and readable. Entire building, roof sculpture, eaves and base fit comfortably. Approximately the upper quarter and lower quarter of the image remain white; total subject height about one half. Do not stretch the building to fill the width.

## 02｜白底左前侧

Apply WHITE_STYLE_ONLY, NOT the head-on camera requirement of 01. Move the camera to the FRONT-LEFT of the SAME static building, roughly 20–30° from the front normal, showing the front plus the physical LEFT side. Geometry belongs to the approved L facade. Keep one valid roof/wall/corner projection, not half-frontal half-side pasted planes. No mirroring. Preserve complete silhouette and generous top/bottom white space. Use this approved L geometry as the source for 05, not a fresh redesign.

## 03｜白底右前侧

Apply WHITE_STYLE_ONLY, NOT the head-on camera requirement of 01. Move the camera to the FRONT-RIGHT, showing the front plus the physical RIGHT side, roughly 20–30°. This is a genuine different camera position, not a flipped left image, not the same left view renamed. Never duplicate the left window, side gable or decoration to the right without evidence. Maintain one coherent camera model, correct corners, shared roof structure and consistent depth. Reject forced warping or a mixture of frontal and lateral readings. Use the approved R geometry as the source for 06.

## 04｜户外严格正面

ONE independent 16:9 outdoor architectural photograph. Strict frontal view perpendicular to the entrance facade, no visible left/right side walls. Must match 01 structurally. Soft overcast daylight, natural restrained color and contrast, no sunset replacement. Dry matte pavement with real joints and slight texture; no rain, wet patches, puddles, glossy floor or oily reflections. Materials may show subtle clean-use scuffs, never dirt, rust or fake grain. Plausible same-site placement: connected entrance/path, grounded foundation, consistent landscape and lighting. Tasteful near-foreground framing from existing branches, shrubs or curb edges with controlled depth of field, without obscuring architecture. One near-foreground walking real-looking person may have slight motion blur; zero or one farther stationary person stays sharp. No crowd, no game-character look. People scale correctly relative to same-depth doors and ground plane. Change distance/framing, not facade geometry, to differentiate from the white shot.

Record a visible camera/framing change from 01, plus foreground depth and a clean used-surface state. Background and lighting changes alone are insufficient; keep the exact 0-degree frontal azimuth.

## 05｜户外左前侧

ONE independent 16:9 image at the same plausible site and overcast daylight. Front-LEFT camera, matching the L structure approved in 02. Camera distance, focal length and small azimuth offset can differ from 02, while still unambiguously showing the left side. Reconstruct natural background parallax; do not rotate a cutout building against an incompatible background. Preserve openings, roof, side depth and material allocation. Thoughtful foreground, muted natural vegetation with irregular leaf texture and no waxy sheen. Dry rough/matte pavement. Subtle wear but clean overall. Zero to two realistic people if useful, not mandatory blur in every scene. No invented building size or ant-sized people.

Plan a small SAME-SIDE azimuth or capture-distance/framing change relative to 02, and verify it in the result. Default example: white left 20 degrees, scene left 25–30 degrees, without changing structure. Use 1–3 subtle material-appropriate wear locations, never dirty/weathered decay.

## 06｜户外右前侧

ONE independent 16:9 image at the same site. Front-RIGHT camera, preserving the exact R facade and corner topology approved in 03. Genuine opposite-side viewpoint, not another left angle. Slightly varied framing, distance and foreground are welcome; architecture must not deform or change. Never transplant left-side windows or gables. Correct roof and wall projection, dry matte ground, subdued realistic greenery, clean restrained wear, real-looking humans at plausible scale. Do not arbitrarily swap a shoreline, road or major site feature between sides.

Plan and verify a SAME-SIDE viewpoint/framing difference from 03, not a reused cutout. All material wear is restrained, clean and causal; retain all original openings and repeated-surface geometry.

## 07｜明显拉远的自然深夜环境远景

ONE independent 16:9 deep-night ENVIRONMENTAL LONG SHOT of the approved front/site configuration. The camera MUST be noticeably FARTHER BACK than in approved image 04_outdoor_front, not the same framing converted to night. Keep the default strict front-on azimuth, level verticals, no visible side walls, and the same physical building geometry and world scale. As a composition guide, make the complete building's normalized image-width occupancy about 65–80% of its occupancy in 04 (roughly 20–35% smaller on the same canvas); the building must remain clear and recognizable, not a tiny distant object. This is a visual framing target, not a measured real-world camera distance. Move the viewpoint back while keeping restrained telephoto perspective; do NOT zoom back in to restore the daytime subject occupancy. No digitally shrunken cutout, black padding, geometry scaling or perspective warping to fake the distance. Reveal more believable dry foreground walkway, restrained nearby planting, lateral site context and natural night sky, with layered foreground/midground/background and no obscured logo or entrance. Preserve site anchors and physically plausible scale for people at each depth. Compare the actual result side-by-side with 04 and record the visible framing difference before acceptance; re-review this pair after either image changes. NO moon; naturally very dark navy/charcoal sky with restrained tonal/cloud variation, not pure-black pasted background, not blue-hour daylight, no dramatic starfield. Functional lights have plausible falloff and restrained bloom. Preserve materials and geometry; no global orange glaze. Dry matte ground, NO rain/puddles/wet mirror reflections. One or two real-looking adults may pass in the near foreground with modest slow-shutter blur, with zero or one farther stationary person sharp. No universal blur across all people, no crowd, no miniature people. Architecture stays sharp. Same building and context as the daylight images.

## 08｜多角度施工四宫格

The FINAL file is ONE 16:9 image containing a balanced 2×2 grid with thin consistent gutters. Default execution uses four separately generated and checked panels; do not send this entire panel list to a single-image call when independent panel tasks are available. It is a synthetic construction-stage illustration, NOT verified historical photography. All panels show one fixed building/site/world scale, but use different credible camera orientations. Plan and check each panel independently before combination; at least three clearly different camera directions across the four. Do not use projective warping of one photo to pretend it was shot from multiple directions.

Upper left: bare prepared plot, tidy stacked relevant construction materials, workers preparing/surveying, and one realistically sized delivery truck arriving/unloading via a credible access route. NO erected structural frame yet. Wider environmental view; correct worker/truck/material scale.

Upper right: main structural frame, from the approved FRONT-RIGHT direction or another clearly planned direction. Roof support, column layout and openings remain consistent with the final model. Workers and scaffolding in believable scale and positions.

Lower left: enclosure, cladding and glazing installation, from FRONT-LEFT or a clearly different direction than upper right. Show real construction activity and modest protective film/tools. Do not blend front and side planes. Avoid the previous left-cell deformation failure.

Lower right: near architectural completion from STRICT FRONT by default; interior bright but unfurnished for business operations. Built-in architectural finishes and minimal construction supplies only. No merchandise, stocked retail shelves, refrigerators, coffee machines, pastry cases or other operating equipment in ANY panel.

Appropriate work clothes and PPE, plausible ladders/scaffolding, no ant-sized workers against a gigantic shop. Dry ground and coherent site. Optional small labels only: 01 场地准备·材料进场 / 02 主体与框架 / 03 围护与饰面安装 / 04 接近完工·设备待进场. No invented dates, contractors, inspection certificates or claims of real progress. Do not add an AI-stage label by default. If explicitly requested, keep it understated.

## 09｜细节九宫格

ONE final 16:9 image containing a regular 3×3 grid of nine distinct details, thin consistent gutters. Same fixed building, material palette and coherent photographic finish throughout. Show authentic relevant details: (1) primary material/corner joint; (2) original logo; (3) primary signage or roof mascot; (4) original advertisement/wayfinding; (5) another distinctive architectural detail or a restrained identity overview; (6) interior spatial arrangement; (7) actual supported equipment; (8) glazing/door/hardware or another functional detail; (9) wood/metal/finishing and installation detail. No unrelated equipment, duplicate views or unsupported branding. Nonexistent logo/ad/equipment slots are replaced with real supported architectural details. No excessive text or giant report headers. Geometry must remain the same as the approved parent views.

## 单张修订

仅改比例：只调整安全边/画布到16:9，不拉伸建筑，不重绘其他内容。
仅修右侧：相机换到真实右前方，采用同一R面，禁止复制L面花窗/山墙，不能沿用已被指出扭曲的旧图作几何母版。
仅修正面：严格0°正视，不露两侧墙面；保留原有不对称设计，不靠压缩侧面假装正面。
仅修施工：逐格分别修机位/阶段/尺度，再合成16:9；首格为空地备料与卡车，全部格内部无运营设备。
仅更新Skill或核查更新状态：不出图，实际修改文件并重新打包，说明文件更新与技能库保存的区别。

# V3 导演台与动作片段

场景读取返回 `editor=director-desk-v3` 时使用本说明；旧世界引擎仍按原主题操作。写入前读取 `snapshotHash`、`directorCapabilities` 和 `directorTimeline`，不要把旧投影里的 `motions` 当作 V3 动作轨道。

## 角色卡身份

`object_add kind=actor` 或演员的 `object_update` 可同时给 `characterAssetId`、`characterVersionId`、`referenceNodeId`，三项必须与当前画布真实角色卡一致，`characterName` 可选。普通图片不是角色卡；道具、群演及机位不能绑定。身份保存在原生演员来源并参与后续保存，属性面板可查看角色卡名称与引用。绑定不改变模型外观、动作或骨骼映射；旧骨骼迁移仍未完成。

## 空间标记与参考轨迹

当前戏段的空间参考在 `directorTimeline.blocking`，也投影到 `scene.markers/paths`。标记保留 ID、标签及米制坐标；参考线保留 ID、标签、途经点与高度。它们仅显示在导演视角，不进入成片或控制通道，不因绘制而自动移动对象。

- `director_marker_add/update/remove` 使用标记 ID；新增给 `name`（标签，最多8字）、`position=[x,y,z]`，更新省略字段保持原值。最多64个标记。
- `director_sketch_add/update/remove` 使用参考线 ID；新增给 `name`（最多16字）和 `pathPoints`（2至64个三维点），更新可改标签或整条点集。最多32条参考线。
- ID 与实体及其他参考均不得重复，同类标签不区分大小写且必须唯一。修改只影响当前戏段，删除参考不删除对象或已应用的运动。
- `object_motion_path_set pathId=<参考线ID或标签>` 将参考线复制为对象位置轨道，保留高度；可给 `duration/startDelay/pathSpeed/easing/height` 重新安排节奏。实体 ID 优先解析为原生运动路径复制，保留曲线及节奏的既有规则继续有效。后续编辑参考线不会改写对象轨道，走路等动作仍需另加片段。

人工在视口「调度」入口点击放标记或按住左键画线；调度属性可改名、改坐标、编辑途经点、应用为对象运动及删除。松开后一次提交，Esc 取消笔画，失焦不提交；绘制期间后台封面延后，Agent 预演需先结束绘制后再请求。旧工程的标记和参考线首次迁入各戏段独立主数据。

## 全景背景

`directorTimeline.panorama` 是当前戏段的正式图片身份及设置，不含签名地址。新增或更换图片在导演台「环境 → 全景背景」从素材库选择，建议 2:1 等距柱状图片；图片最大 32MB、16384×8192。背景替代天气天空，地表、降水和人工灯光保留；用作环境照明需显式开启。

`director_panorama_update id=<场景ID>` 可改 `rotation=[0,yaw,0]`（弧度，±2π）、`intensity`（背景亮度 0.0625–16，对应曝光 -4–4 EV）、`environmentIntensity`（贴图照明强度 0–20）、`useAsLighting`。省略字段保留原值，操作只影响当前戏段；它的 environmentIntensity 不修改场景环境光。`director_panorama_remove id=<场景ID>` 移除全景并恢复天气天空，不删除正式图片。新增图片引用不接受任意 URL，不能把普通临时图片地址写入工程。旧透明混合尚未迁移，会保留原工程并明确拒绝。

## 作用域与读取

- 工具只读写当前活动戏段。切换其他镜头后先在导演台保存，再重新读取。
- `directorTimeline.entities` 提供对象 ID、锁定状态、片段 ID、动作、开始／结束、播放倍率及分割采样偏移；可用 `objectIds` 定向读取。
- 参数化道具的已保存尺寸与材质在 `scene.objects[].params`（`paramsBasis=stored`）读取，空间精读也返回相同字段；未保存字段不补造默认值，目录默认值另见 `catalog.params`。`paramsStatus=invalid_saved_params` 表示需先修复已存参数。
- 灯光明细在 `scene.lights` 和 `scene.spatialLayout.lights`，可用同一 `objectIds` 定向读取灯光 ID。V3 从原生主数据读取颜色、位置、类型、强度、阴影、可见与锁定状态；`basis=authored-or-first-key` 是静态编排值或强度首关键帧，`intensityAnimated/colorAnimated/temperatureAnimated/flicker` 提醒存在动态效果，不代表整段实际采样。色温、颜色轨道与闪烁的最终观感仍须预演。
- 其他戏段、正式资源和未指定的轨道保持不变。锁定对象不能编辑。已有位置路径在 `directorTimeline.entities[].path` 中读取，它是原生带时间的位置点，不能当成旧 `motionPath`。
- `includeTransforms=true` 时，已保存几何范围的模型在 `scene.spatialLayout.objects[].modelSummary` 提供 `localBounds/localSize` 和 `worldBounds/worldSize`（米）。局部范围已包含单位、方向、人物高度及节点精修；世界范围再应用对象旋转、缩放和摆位，`worldBoundsBasis=transformed-local-aabb` 表示局部包围盒变换后的保守范围。`basis=static-rest-pose` 表示静态默认姿态，不代表动画中途范围；缺少摘要时先在导演台加载保存模型，不猜尺寸。读取不会返回模型文件或素材地址。

## 动作编排

### 世界人偶与正式文件骨骼

旧特殊位移可迁入独立 `worldActor.travels`，读取最多32段，每段有稳定 `id/style/start/duration` 及可选局部米制 `height`。走路、跑步、冲刺、连跳、飞行、御剑、悬浮和闪现保留原姿态；时间按原生位置路径的源时钟求值，分割与变速后继续随路径播放。人工在动作页编辑位移姿态，位置独立在走位页修改；闪现的位置瞬移由路径的保持缓动表达，不能只设置姿态名称。

`director_travel_add/update/remove` 接手原生位移姿态。`id` 是世界人偶ID，`keyframeId` 是位移段ID；新增可省略身份自动生成，更新和删除必须使用读取到的身份。新增必给 `travelStyle/time/duration`，可给 `travelHeight=0..1000`（局部米，随演员比例缩放）；更新只给要修改的字段，省略参数保持原值。`time/duration` 是路径**源**秒，范围取 `path.points` 的源时间，不是 `path.sections` 变速后的播放秒；无路径时用场景时间。新增或移动区间不能与已有位移重叠或越过源范围。改变方式不会重设已保存高度，修改和删除均保留位置、朝向、比例、动作及骨骼；过期快照、锁定和无效批次拒绝写入。

例如，修改已读取位移段的高度：`{"type":"director_travel_update","id":"actor-1","keyframeId":"travel-1","travelHeight":6}`。这只改变姿态高度，不创建A→B位置路径。人工可从时间线位移轨道选中、拖动和裁剪两端，显示的是实际播放区间，编辑会按路径倍率换算到共享源段；重复路径的各次出现同步变化，停留以虚线保持段显示。Delete只删所选姿态，Esc取消当前拖动，撤销可恢复。`actor_travel` 可为世界人偶同时写入A→B位置及对应姿态：`time/duration`为路径源秒，端点用`fromMarker/toMarker`或`pathPoints`，未给起点时从该源时刻采样。沿用`height=0..50`米，不能用`travelHeight`替代。工具替换源区间内的位置点及与区间重叠的姿态，区间外源点、路径分割、变速、比例和骨骼保持。重复播放同一源段会一起变化；已有独立朝向或注视目标时须明确`orientToPath=false`。新增出段按直线及方式缓动求值，即使整条路径是连贯曲线也可精确闪现；人工走位页可修改该段缓动，或点「恢复此段路径曲线」清除单段覆盖；切换整条路径为连贯运动也清除直线覆盖，均支持撤销。简化白模与文件演员仍不适用，不要用动作片段冒充完整飞行。

`directorTimeline.entities[].worldActor` 表示保留原始蒙皮与19根规范骨架的世界人偶，返回 `archetype/profile/pose/boneCount`。`world_actor_update id=<演员ID>` 可改 `archetype`、`pose`，以及 `params={height,headRatio,shoulderWidth,torsoRatio,accessory}` 的部分字段；省略保持原值，修改 archetype 会先恢复该体型默认比例，再应用 params。height 是身高比例0.4–1.6，headRatio为0.6–1.8，shoulderWidth为0.5–1.8，torsoRatio为0.6–1.5，accessory为none/cane/horns/crown。米制站立身高由比例及配件派生，不能用普通对象height覆盖。

人工在基本页调整体型，在姿态页选原始姿势并编辑规范骨骼。世界人偶也使用下面的骨骼工具，但 bone 必须来自返回的19个规范轨道；没有文件增量。姿势低于骨骼覆盖和关键帧，改预设不会清除已编排骨骼。

原始人偶的21种程序动作保存在 `worldActor.motions`，每段有稳定 `id/motion/start/duration` 和可选 `intensity`，按列表顺序混合上半身与全身层，允许重叠，不按开始时间重排。`actor_motion_add` 使用 `motion/time/duration/intensity/keyframeId`，新增范围须在当前戏段内，时长0.2–60秒、幅度0.2–2，最多32段；`actor_motion_remove` 只删除keyframeId指定动作。人工在动作页选择已编排动作、改起止与幅度或删除，也可在时间线上拖动和调整时长；独立骨骼覆盖仍优先。director_clip的互斥片段不适用于原动作，不能把同名片段当成等价表演。

世界人偶的普通位置走位已接入原生 `path`，旧展开帧保留身份、时间和缓动；朝向与比例变化分别进入独立旋转／缩放轨道，不保留第二份旧变换关键帧。步态按实际水平路程自动驱动，路径分割与重定时参与步频，不需要再加原地walk/run动作。人工可在走位页与关键帧页继续编辑；`object_motion_path_set/clear` 可接手，保留原动作与骨骼。已有独立旋转时必须明确 `orientToPath=false`，避免叠加第二份路径转向；可先在导演台冻结旋转再使用自动转向。原生路径Y为世界位置；飞行等位移姿态由worldActor.travels独立持有，actor_travel同时编排位置与姿态，director_travel_*只编辑姿态。

旧lift离地关键帧进入独立 `worldActor.lift`：`value` 是无帧时的高度，`keys` 每帧包含稳定 `id/time/value/easing`，按场景时间与起点缓动求值，最多4096帧，读取最多128帧并标明 `keyCount/truncated`。`actor_lift_keyframe_upsert` 用目标人偶 `id`、播放秒 `time`、米制 `lift=0..1000` 和可选 `keyframeId/easing` 写入；`actor_lift_keyframe_remove` 按 `keyframeId` 删除，删除末帧保留该高度。其他轨道不改，冲突／锁定时整批失败。人工在关键帧页录入、改时间与曲线、删除、冻结，或从时间线拖动；离地会抑制地面步态并叠加悬空姿态，不能用修改位置Y或体型身高替代。

`directorTimeline.entities[].skeletalAnimation.tracks` 是当前戏段模型的源骨骼轨道。每条 `id` 用于工具 `bone`；`name` 是绑定到正式文件的实际节点名，不能改写或从目录顺序猜测。`delta` 为姿势相对静置的增量，只在没有文件动作时叠加；`override` 与 `keys[].rotation` 是局部绝对单位四元数，关键帧优先于覆盖和文件动作。读取为白名单，总共最多4096帧，检查 `keyCount/truncated`，不能把截断摘要覆盖回工程。

- `director_bone_keyframe_upsert id=<模型ID> bone=<轨道ID> time=<播放秒> rotation=[x,y,z]`：工具输入是局部 XYZ 弧度，服务端转成四元数。`keyframeId` 指定稳定身份；省略则复用该时刻帧或生成新身份。`easing=step|linear|smooth|ease_in|ease_out` 属于起点，省略保留已有曲线。
- `director_bone_keyframe_remove` 以 `bone/keyframeId` 删除该帧，保留其他帧、覆盖与文件动作。
- `director_bone_override` 以 `bone/rotation` 设置无关键帧通道的静态覆盖；有帧拒绝，不能宣称改到了生效姿态。`director_bone_override_remove` 只清除覆盖，保留帧。

人工在模型「姿态」页按源骨骼编辑、录帧、选帧、改时间／速度曲线、删除及冻结；已有帧时直接改角度会在播放头录帧。时间线可拖动整轨／单帧，点帧进入对应骨骼。冻结把当前实际姿态变成静态覆盖并移除该骨骼帧，清除覆盖不删帧，所有修改可撤销。操作只影响当前戏段与指定骨骼，重新读取后再接手；文件模型使用源节点名，世界人偶使用规范骨架，不能互换绑定。

正式模型迁入的文件动画标记为 `action=native`；`directorTimeline.entities[].clips[].native` 返回真实名称 `name` 或索引 `index`、`loop`，以及可选的 `delay/loopDuration/completion/includeEnd/motion`。`delay` 和 `loopDuration` 均为源动画秒；片段的剩余等待为 `max(0,(delay-offset)/speed)`。`completion=reset` 表示非循环播完复位，省略表示保持末姿态。已有片段可用下表工具移动、变速、分割和删除，分割保留源相位，变速保留剩余等待秒数。工具不提供任意改写来源或虚构文件动画的接口；人工在模型「动作」页改循环、等待与结束行为。此能力不代表旧演员骨骼已完成迁移。

| 操作 | 必要参数与行为 |
| --- | --- |
| `director_clip_add` | `id` 是人物 ID，`action` 从返回的 `actions` 选择；`keyframeId` 可指定新片段 ID，省略自动创建；`time` 默认 0，`duration` 默认到戏段结束 |
| `director_clip_update` | `id` 与 `keyframeId` 定位已有片段；`time` 移动开始位置，省略 `duration` 保留时长；可修改 `speed`、`blendIn`、`name` |
| `director_clip_split` | `time` 是分割播放头，按当前 fps 对齐；两侧至少一帧；`newKeyframeId` 可指定右片段 ID，省略自动创建 |
| `director_clip_remove` | 只删除 `keyframeId` 指定的片段，保留人物、路径和其他片段；重复删除返回不存在 |

新建程序动作仅适用于 `actionAssets` 中的白模。其他资产已有的原生／适配动画可移动、变速、分割或删除，动画来源保持不变。单个对象达到 32 个片段时工具不再新增／分割，已有片段仍可编辑；同一对象的动作不能重叠，范围必须在当前戏段内。先在导演台延长戏段，再安排超出原范围的动作。

`speed` 与人工控件一致，为 0.1–5；`blendIn` 为 0–2 秒。分割保留源采样偏移、动作进度和转身累计，右片段不会从第一帧重播。移动片段会整体移动其时间范围；这不等同于裁去动作前半段。

旧 `actor_motion_add` 仅按 `motionAliases` 做明确映射，强度省略或为 1；不支持的动作或强度不能猜成别的动作。`actor_motion_remove` 使用原生片段 ID 删除人物动作。新增完整 V3 动作优先用 `director_clip_add`。

## 示例

将已读取的人物 `actor-a` 安排为 0–2 秒挥手，再在 1 秒处分割、把右段移到 1.5 秒并调整速度：

```json
[
  {"type":"director_clip_add","id":"actor-a","action":"wave","keyframeId":"wave-a","time":0,"duration":2,"speed":1.2},
  {"type":"director_clip_split","id":"actor-a","keyframeId":"wave-a","time":1,"newKeyframeId":"wave-b"},
  {"type":"director_clip_update","id":"actor-a","keyframeId":"wave-b","time":1.5,"duration":1,"speed":0.8,"blendIn":0.2}
]
```

执行后重新读取，核对真实 ID、范围与结果。人工仍可继续拖动、裁剪、分割和撤销。

## 位置路径

旧道具、参数化布景及正式模型的位置关键帧／已展开路径可首次迁入原生 `path`，保留帧身份、等待、缓动与高度。旋转变化迁入独立 `rotationAnimation` 短弧轨道，缩放变化迁入 `scaleAnimation` 绝对三轴比例轨道；固定旋转和缩放沿用首帧求值。迁入后旧 `keyframes/motionPath` 不再作为运动主数据。Agent 使用 `object_motion_path_set/clear` 接手位置路径；演员骨骼、位移表演及缺少展开帧的旧路径继续逐类适配，不能强行静态迁入。

`directorTimeline.entities[].scaleAnimation.keys` 返回稳定 `id/time/scale/easing`，1至4096帧，`scale` 是三个有限正比例，起点缓动。`object_keyframe_upsert/remove` 支持 `keyframeChannel=scale`，单独给 `scale` 时自动选缩放通道；新增帧省略比例则采样，已有帧省略比例保留。`transform` 写入保持原先位置／旋转行为，同时给 `scale` 才编辑缩放；`transform` 删除会处理同名的三个通道，独立删帧应明确指定通道。组合写入先计算缩放，再补偿旋转轴心的世界位移；失败时三个通道整批不保存。删除末缩放帧冻结其比例，静态 `object_update scale` 拒绝覆盖动画。人工可在关键帧页改三轴比例、缓动、录入、删除及冻结，并在时间线拖动整轨或单帧；属性页与缩放手柄按播放头整体调整曲线，保留时间与帧身份。人物、灯光、群演和手持绑定不使用此轨道。

`directorTimeline.entities[].rotationAnimation` 返回道具旋转白名单：`interpolation=quaternion` 表示四元数短弧，`euler` 表示原生逐轴多圈旋转；`degrees` 为度、`pivot` 为局部米、`easing` 属于起点。短弧最多4096帧并有稳定 `id`，更大的逐轴轨道有界返回并标明 `keyCount/truncated`。`object_update rotation` 不能把静态值当作短弧动画覆盖。人工可在「关键帧」编辑角度／缓动、录入、删除或冻结；属性页的旋转基础偏移会作用于所有帧。冻结保留当前朝向与轴心位移，位置路径节奏不变；直接选中旋转时间线后连续 Delete 不会回退为删除实体。

独立道具、布景和正式模型可用 `object_keyframe_upsert/remove` 编辑原生位置与短弧旋转，身份、通道选择、播放时间映射、容量及原子失败规则与下述机位工具相同。工具 `position` 为最终世界坐标（米），`rotation` 为完整 XYZ 朝向（弧度），不是读取摘要里的相对角度（度）；服务端换算基座偏移并保留原有轴心。新增帧省略值则采样原轨道，已有帧省略值保留。`easing=linear|smooth|step` 属于起点，step 对应原生 hold。删除最后位置帧冻结坐标；删除最后旋转帧冻结完整朝向，同时把轴心位移平移进基础位置及整条位置路径，不改路径帧身份和节奏。单独位置编辑保留任何旋转轨道；逐轴多圈旋转禁止通过此工具改成短弧，人物、群演、灯光和手持绑定仍使用导演台对应轨道。

旧机位的位置关键帧和已展开路径可首次迁为原生位置轨道，保留时间、等待、缓动与高度；迁入后从 `directorTimeline` 读取并按原生路径工具修改，不再编辑旧 `camera.keyframes/motionPath`。俯仰／滚转迁为独立 `camera.upRotation`，在 `directorTimeline.entities[].upRotation` 读取，保留关键帧身份、时间与弧度角度，按四元数短弧插值。人工可在机位属性编辑、添加、删除及冻结当前取景旋转，Agent 使用下述原生关键帧工具。焦点重合和正俯仰复用旧取景退化规则；缺少展开数据或间隔小于1毫秒的旧位置关键帧仍需先修复。

`camera_keyframe_upsert` 使用机位 `id`、播放秒数 `time` 和可选 `keyframeId`，`keyframeChannel=position|rotation|transform` 指定位置、取景旋转或两者。省略通道时，单独给位置或旋转只改对应通道，同时给出或均省略则修改两者。位置为米，旋转为 XYZ 弧度，是看向目标时的上方向控制；旋转帧仅用于自由机位且 `aim=target`。跟随机位须先人工切换为自由机位。

传 `keyframeId` 按稳定身份更新或新增；省略则按当前通道时间匹配，否则生成新身份。新增帧未给坐标／角度时采样当前原生轨道，已有帧省略值则保留。`easing=linear|smooth|step` 属于起点，只影响所选通道；连贯路径拒绝非线性分段缓动。分割路径的 `time` 使用播放时间，服务端映射至源曲线；片段外拒绝新增，交界按右段。读取返回的位置点 `id` 可直接用于后续编辑，不从数组序号猜测身份。

`camera_keyframe_remove` 必须给 `keyframeId`，建议明确 `keyframeChannel`，避免误删另一个同名通道。删除最后位置帧冻结该点坐标，删除最后生效取景帧冻结其旋转；保留机位和其他通道。每通道最多新增至4096帧，时间冲突、片段边界损坏或任一操作失败时整批不保存。执行后重新读取最新快照，人工可继续编辑及撤销。

`directorTimeline.entities[].cameraControls` 标明 `mode/aim/upRotationActive`。自由机位看向目标且没有生效的取景帧时，`camera_update rotation` 会启用静态取景上方向，俯仰／滚转实际参与渲染；手动朝向修改静态旋转，保留停用的取景轨道。跟随或生效中的取景帧不能被静态覆盖。人工明确选择取景帧后 Delete 只删该帧；连续按键及跨戏段失效选区不会降级删除整台机位或其他对象。

`object_motion_path_set` 用 `id` 和 2–64 个 `pathPoints` 整条替换人物、道具或自由机位的位置路径，保留动作片段、旋转动画和其他戏段。每个点为 `[x,y,z]`，单位米；人物的 Y 是离地高度，支持悬空。`height` 设置整条路径统一高度。

`startDelay` 是起步秒数，之前停在首点；`duration` 是移动用时（0.1–60 秒），省略按 `pathSpeed=slow|walk|run` 计算。路径超出戏段时，按旧工具合同压缩到剩余时间；剩余不足以移动会报错。`easing` 可选 `linear|ease_in|ease_out|smooth`。人物默认沿路径朝向，`orientToPath=false` 保持基础朝向；道具和机位保留原有朝向，不接受 true。

此操作不会添加走路表演，需要走路时另用 `director_clip_add`。群演、灯光、手持道具及跟随机位应在导演台编辑。特殊位移仍未接入工具；原生预演需按 manual=output 请求浏览器执行并等待正式交付，不能把路径编辑成功当成完整导演流程已执行。

### 复制与清除

`object_motion_path_set` 可改用 `pathId` 指向当前戏段中已有路径的实体 ID。复制保留原生曲线、途经点停留、分割片段和节奏，两条路径独立编辑；不能同时传 `pathPoints`。`startDelay` 设置复制路径整体开始时刻，`duration` 等比调整整条路径的时间跨度，原有起步等待和片段间停留也按比例调整。省略则保持原时间，超出戏段时压缩到剩余时间；复制时不能给 `pathSpeed/easing`，需要重新指定步速或缓动时用显式 `pathPoints`。

人物复制路径默认贴地并沿路径朝向，`height` 可设置统一高度；道具和机位保留来源高度。`orientToPath=false` 保持人物基础朝向。保留来源 heading 时会换算基础旋转，避免目标人物二次旋转。

`object_motion_path_clear` 必须传 `time`（当前戏段内的秒数），按该播放头的原生曲线位置冻结对象后移除路径，与人工清除行为一致；保留表演、基础朝向和其他轨道。支持平滑、连续曲线、分割重定时和自定义贝塞尔缓动。重复清除报告路径已不存在，不删除对象。

## 世界运镜

`camera_move` 与 `camera_move_remove` 已接入 V3 原生 `camera.worldMoves`。手法、参数与组合配方沿用 `catalog.cameraMoves/cameraRecipes`；时间用 `time/duration`，`keyframeId` 指定或更新段 ID，`subjectId` 指当前戏段人物或道具。片段可从 `directorTimeline.entities[].worldMoves` 或机位读取摘要获取。

世界运镜叠加在原生机位、路径、视线及焦距求值之后；手持和震动最后叠加，跳播与导出使用同一确定性求值。跟拍／环绕主体按 V3 路径、朝向与离地高度采样，群演和手持绑定主体尚未适配。每台机位最多 24 段，单段最多 60 秒；长戏段未给时长时按不超过 60 秒安排。组合配方至少 1 秒。

`camera_move_remove` 给 `keyframeId` 删除一段，省略清空世界运镜，保留原生路径和表演。带主体的运镜未删除前，不能直接删除主体。人工可在运镜面板的「世界手法与配方」搜索手法、调整时间和参数、添加组合或删除片段；应用原生预设／导入摄影机路径会替换原有世界运镜，冻结机位也会移除已烘入最终画面的段，防止重复运动。

旧工程的 `camera.moves` 语义段首次打开可迁入原生 `camera.worldMoves`，保留段 ID、参数和时间，保存后人工与 Agent 编辑同一轨道。段必须符合原生主体及每个戏段的时间范围校验，超界会拒绝迁移，不会静默裁剪。镜头级 `cameraMove` 只是设计／生成标签，不驱动旧视口运动：十种合法值可保存在戏段来源中，不能把标签当成已有的轨道，也不应据此再生成一份重复运动。有真实运镜时，生成侧优先从其读取主运镜标签。特殊位移与外部演员等仍需适配，本条不代表完整旧工程可直接切换。

人工输出已接入成片、白模、固定米制深度、相机空间法线与真实关节骨架，入口和控制素材使用规则见 `manual=output`。浏览器宿主的 `export_video_start` 命令支持 `renderMode`、`depthNear`、`depthFar`。`previs_preview` 请求当前画布浏览器按真实原生节目时间线编码白模，回执只代表待执行，须等正式保存；工具范围、帧率、取消和来源校验见 `manual=output`，不能把结构校验或请求回执当成画面验收。

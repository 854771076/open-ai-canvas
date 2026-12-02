package app

import (
	"math"
	"reflect"
	"strings"
)

// 原生工程按能力逐项适配；没有映射的字段必须拒绝，不能落入旧投影后伪报成功。
var cloudAgentDirectorPatchFields = map[string]string{
	"world_actor_update":            "archetype pose params",
	"director_bone_keyframe_upsert": "bone keyframeId time rotation easing",
	"director_bone_keyframe_remove": "bone keyframeId",
	"director_bone_override":        "bone rotation",
	"director_bone_override_remove": "bone",
	"scene_update":                  "title background environmentIntensity",
	"world_update":                  "timeOfDay weather ground groundSize horizon worldEnabled",
	"object_update":                 "name color visible position rotation scale params variant layoutTemplate seed size density crowd sculpt mesh characterAssetId characterVersionId referenceNodeId characterName",
	"object_add":                    "kind primitive archetype pose name color position rotation scale propId variant params layoutTemplate seed size density crowd sculpt mesh characterAssetId characterVersionId referenceNodeId characterName",
	"object_remove":                 "",
	"object_keyframe_upsert":        "keyframeId keyframeChannel time position rotation scale easing",
	"object_keyframe_remove":        "keyframeId keyframeChannel",
	"camera_update":                 "name position rotation scale target focalLength",
	"camera_add":                    "name position rotation scale target focalLength",
	"camera_remove":                 "cameraId",
	"camera_keyframe_upsert":        "keyframeId keyframeChannel time position rotation easing",
	"camera_keyframe_remove":        "keyframeId keyframeChannel",
	"light_update":                  "name color position rotation scale lightType intensity angle penumbra castShadow",
	"light_add":                     "name color position rotation scale lightType intensity angle penumbra castShadow",
	"light_remove":                  "",
	"actor_motion_add":              "motion keyframeId time duration intensity",
	"actor_motion_remove":           "keyframeId",
	"actor_lift_keyframe_upsert":    "keyframeId time lift easing",
	"actor_lift_keyframe_remove":    "keyframeId",
	"director_travel_add":           "keyframeId time duration travelStyle travelHeight",
	"director_travel_update":        "keyframeId time duration travelStyle travelHeight",
	"director_travel_remove":        "keyframeId",
	"actor_travel":                  "time duration travelStyle height fromMarker toMarker pathPoints orientToPath",
	"director_clip_add":             "action name keyframeId time duration speed blendIn",
	"director_clip_update":          "keyframeId name time duration speed blendIn",
	"director_clip_remove":          "keyframeId",
	"director_clip_split":           "keyframeId time newKeyframeId",
	"object_motion_path_set":        "pathPoints pathId pathSpeed duration startDelay easing height orientToPath",
	"object_motion_path_clear":      "time",
	"camera_move":                   "technique recipe subjectId params keyframeId time duration easing",
	"camera_move_remove":            "keyframeId",
	"director_panorama_update":      "rotation intensity environmentIntensity useAsLighting",
	"director_panorama_remove":      "",
	"director_marker_add":           "name position",
	"director_marker_update":        "name position",
	"director_marker_remove":        "",
	"director_sketch_add":           "name pathPoints",
	"director_sketch_update":        "name pathPoints",
	"director_sketch_remove":        "",
}

func cloudAgentPrevisDirectorCapabilities() map[string]any {
	return map[string]any{
		"worldActorTravel":  "worldActor.travels最多32段，读取id/style/start/duration及可选height；八种方式为walk/run/dash/jump/fly/sword_fly/float/teleport。director_travel_add/update/remove仅编辑姿态，keyframeId为位移id，time/duration为路径源秒，travelStyle为方式，travelHeight为0..1000局部米；新增必给time/duration/travelStyle，更新省略保持，删除必给keyframeId。拒绝新增重叠和越源区间；位置、朝向及比例保持，姿态随path源时钟播放。人工动作页可续改；actor_travel支持世界人偶A到B：time/duration为路径源秒，fromMarker/toMarker或pathPoints指定端点；height为0..50米。替换源区间的位置点与重叠姿态，保留分割与变速。已有独立朝向或注视时必须orientToPath=false；简化白模及文件演员仍不适用。",
		"worldActor":        "旧标准人偶保留原始规范骨架，directorTimeline.entities[].worldActor返回archetype/profile/pose/motions，skeletalAnimation是19个规范骨骼。world_actor_update可改archetype、pose及params中的height/headRatio/shoulderWidth/torsoRatio/accessory；改archetype重置对应体型后应用params。骨骼用director_bone_*；actor_motion_add/remove保留21种原动作的顺序、重叠层和幅度，keyframeId是motions的id。object_motion_path_set/clear编辑位置走位并按路程驱动原步态；已有独立旋转时需orientToPath=false。离地使用actor_lift_keyframe_*，八种特殊位移用director_travel_*或actor_travel，不能套director_clip。",
		"worldActorLift":    "worldActor.lift有value和独立keys，每帧id/time/value/easing，摘要最多128帧并返回keyCount/truncated；时间为场景播放秒，value为离地米数。actor_lift_keyframe_upsert用id、time、lift=0..1000及可选keyframeId/easing写入；remove按keyframeId删除，末帧删除冻结高度。保留位置、朝向、比例、动作和骨骼；离地驱动悬空姿态，不等同位置Y或体型height。人工在关键帧页和时间线续改，详见manual=director。",
		"skeletalAnimation": "正式文件模型的骨骼轨道从directorTimeline.entities[].skeletalAnimation读取，bone使用轨道id。director_bone_keyframe_upsert/remove编辑稳定帧，time为播放秒数，rotation为局部绝对XYZ弧度；director_bone_override设置无关键帧通道的静态覆盖，director_bone_override_remove清除覆盖但保留帧。文件绑定名称不能改写；标准人偶骨骼仍需对应表演轨道。",
		"scope":             "当前 activeShotId 对应的 V3 戏段；其他戏段及未指定的轨道保持不变",
		"blocking":          "directorTimeline.blocking 及 scene.markers/paths 是当前戏段空间参考。director_marker_add/update/remove 使用 id/name/position，director_sketch_add/update/remove 使用 id/name/pathPoints；标记最多64个、标签8字，轨迹最多32条、2..64点、标签16字，同类标签和所有参考ID唯一。参考线不移动对象，object_motion_path_set 的 pathId 可引用参考轨迹 ID 或标签（保留高度）；实体路径复制仍用实体 ID。参考不进入成片。",
		"characterBinding":  "object_add/update 可给演员绑定当前画布角色卡，characterAssetId、characterVersionId、referenceNodeId 必须完整且匹配；characterName 可选。绑定是身份引用，不改变外观或骨骼。",
		"panorama":          "directorTimeline.panorama 返回正式图片身份及原生设置。director_panorama_update 用场景 id 修改 rotation=[0,yaw,0]（弧度，±2π）、intensity=0.0625..16（背景亮度）、environmentIntensity=0..20（贴图照明强度）、useAsLighting；director_panorama_remove 移除当前戏段全景。新增／更换图片先在导演台环境面板选择正式素材，不接受任意 URL。",
		"patchFields":       cloudAgentDirectorPatchFields,
		"objectScale":       "directorTimeline.entities[].scaleAnimation 返回独立道具／布景／模型的三轴比例轨道，keys 含稳定 id/time/scale/easing，按起点缓动采样，1至4096帧。object_keyframe_upsert/remove 支持 keyframeChannel=scale，scale 为三个有限正比例；单独给 scale 时自动选缩放通道，transform 同时给 scale 才写入缩放，transform 删除覆盖同名三通道。其他通道保持；删除末缩放帧冻结比例。静态 object_update scale 不能覆盖缩放动画，详见 manual=director。",
		"removal":           "删除被切镜引用的机位需 cameraId 指定当前戏段的替代机位；锁定及跟随／朝向／手持绑定需先在导演台解除，详见 manual=edit",
		"actions":           cloudAgentDirectorActionIDs,
		"actionAssets":      []string{"person", "woman"},
		"motionAliases":     cloudAgentDirectorMotionAliases,
		"clipEditing":       "先读 directorTimeline 的片段 ID。director_clip_update 的 time 移动片段，省略 duration 保留时长；split 按当前 fps 对齐且两侧至少一帧；remove 只删片段。speed=0.1..5，blendIn=0..2。新增程序动作仅适用于 actionAssets；其他资产的已有动画可编辑，不改来源。",
		"pathEditing":       "object_motion_path_set 用 pathPoints 或 pathId 替换人物、道具或自由机位的位置路径。pathId 可指当前戏段参考轨迹 ID／标签，按点重新安排节奏并保留高度；实体 ID 则复制原生曲线、分割和节奏，实体复制时不接受 pathSpeed/easing，可用 duration/startDelay 重定时、height 改高度。object_motion_path_clear 必须给 time，冻结该播放头位置并清除路径，保留表演。群演、灯光和手持绑定尚未适配，详见 manual=director。",
		"cameraMoves":       "camera_move/ camera_move_remove 读写 camera.worldMoves，手法与配方见 catalog.cameraMoves；叠加在原生机位、路径和焦距之后，人工可在运镜面板编辑。主体实时读取原生路径；群演与手持绑定尚未适配。",
		"objectRotation":    "directorTimeline.entities[].rotationAnimation 返回道具旋转摘要，degrees 为度，pivot 为局部米，interpolation=quaternion 表示四元数短弧，euler 表示逐轴角度；keyCount/truncated 说明返回范围。独立道具、布景和模型可用 object_keyframe_upsert/remove 按稳定 keyframeId 编辑位置及短弧旋转；keyframeChannel=position|rotation|transform，工具 position 为最终世界米制坐标、rotation 为完整 XYZ 弧度朝向，time 为播放秒数，内部保留基座与轴心。删除末旋转帧冻结朝向及轴心位移；逐轴多圈旋转、人物及绑定请在导演台编辑。静态 object_update rotation 不能覆盖短弧动画，位置编辑保留旋转，详见 manual=director。",
		"cameraUpRotation":  "directorTimeline.entities[].upRotation 返回取景上方向轨道，保留 ID、time、rotation（弧度）和起点 easing（linear/smooth/step），按四元数短弧插值；cameraControls 返回 mode、aim、upRotationActive。自由机位看向目标时，静态 camera_update rotation 会启用该通道；生效中的取景帧或跟随不能被静态覆盖，手动朝向可编辑且保留停用轨道。camera_keyframe_upsert/remove 按稳定 keyframeId 编辑，keyframeChannel=position|rotation|transform 选择通道，time 为播放秒数；分割路径映射到源曲线，位置点读取返回稳定 ID。取景帧写入须自由机位看向目标，未指定通道保留，删除末帧冻结值，详见 manual=director。",
		"preview":           "previs_preview 请求浏览器按当前戏段的原生节目时间线编码白模 WebM，640长边；duration 从0秒起且不能超出戏段或60秒，fps 支持24/25/30/50/59/60。回执 status=requested 不代表产物已完成；保持当前画布打开，浏览器核对工程指纹后录制并正式保存，可取消。工程、镜头或账号变化会拒绝旧请求，失败后重新读取再请求；其他戏段先在导演台切换并保存。",
	}
}

func cloudAgentPrevisDirectorContext(scene map[string]any) (map[string]any, map[string]any, error) {
	document, ok := scene["directorDocument"].(map[string]any)
	if !ok || document["format"] != "director-desk" || numberValue(document["version"], 0) != 3 || stringValue(previsMapSafe(document["previs"])["id"]) != stringValue(scene["id"]) {
		return nil, nil, cloudAgentFieldError("sceneId", "invalid_native_document", "V3 原生文档结构或画布归属无效，请在导演台修复工程")
	}
	activeID := stringValue(document["activeSceneId"])
	for _, entry := range creationMaps(document["scenes"]) {
		if stringValue(entry["id"]) == activeID && activeID == stringValue(scene["activeShotId"]) {
			state, ok := entry["state"].(map[string]any)
			if ok {
				if _, ok := state["entities"].([]any); ok {
					return document, state, nil
				}
			}
		}
	}
	return nil, nil, cloudAgentFieldError("sceneId", "invalid_native_document", "V3 当前戏段与画布投影不一致，请重新打开导演台")
}

// V3 每个戏段有独立机位列表；旧语义校验只看当前戏段，不能把其他戏段的机位当成悬空引用。
func cloudAgentPrevisDirectorActiveProjection(scene map[string]any) map[string]any {
	view := make(map[string]any, len(scene))
	for key, value := range scene {
		view[key] = value
	}
	shots := make([]map[string]any, 0, 1)
	for _, shot := range creationMaps(scene["shots"]) {
		if stringValue(shot["id"]) == stringValue(scene["activeShotId"]) {
			shots = append(shots, shot)
		}
	}
	view["shots"] = shots
	return view
}

func cloudAgentPrevisApplyDirectorPatch(scene map[string]any, operation cloudAgentPrevisPatchOperation, index int) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	fields, supported := cloudAgentDirectorPatchFields[operation.Type]
	if !supported {
		return empty, cloudAgentFieldError("operations", "native_operation_unsupported", "V3 原生文档暂不支持此操作，请读取 directorCapabilities 并使用导演台编排时间线")
	}
	allowed := " type id " + fields + " "
	value := reflect.ValueOf(operation)
	for i := 0; i < value.NumField(); i++ {
		key := value.Type().Field(i).Tag.Get("json")
		if !value.Field(i).IsZero() && !strings.Contains(allowed, " "+key+" ") {
			return empty, cloudAgentFieldError(key, "native_field_unsupported", "此字段尚未适配 V3 原生文档，本次未写入")
		}
	}
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		return empty, err
	}
	if operation.Type == "world_actor_update" {
		return cloudAgentDirectorWorldActorPatch(scene, state, operation)
	}
	if strings.HasPrefix(operation.Type, "actor_lift_keyframe_") {
		return cloudAgentDirectorLiftPatch(state, operation)
	}
	if strings.HasPrefix(operation.Type, "director_travel_") {
		return cloudAgentDirectorTravelPosePatch(state, operation)
	}
	if operation.Type == "actor_travel" {
		return cloudAgentDirectorActorTravel(state, operation)
	}
	if target := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID); target != nil && target["worldActor"] != nil {
		if strings.HasPrefix(operation.Type, "actor_motion_") {
			return cloudAgentDirectorWorldMotionPatch(state, operation)
		}
		if strings.HasPrefix(operation.Type, "director_clip_") {
			return empty, cloudAgentFieldError("id", "native_world_actor_performance", "世界人偶动作使用actor_motion_add/remove，不能套简化白模互斥片段")
		}
	}
	if operation.Type == "camera_keyframe_upsert" || operation.Type == "camera_keyframe_remove" {
		return cloudAgentDirectorCameraKeyframePatch(scene, state, operation)
	}
	if strings.HasPrefix(operation.Type, "director_bone_") {
		return cloudAgentDirectorSkeletalPatch(state, operation)
	}
	if operation.Type == "object_keyframe_upsert" || operation.Type == "object_keyframe_remove" {
		return cloudAgentDirectorObjectKeyframePatch(scene, state, operation)
	}
	if strings.HasPrefix(operation.Type, "director_clip_") || strings.HasPrefix(operation.Type, "actor_motion_") {
		return cloudAgentPrevisDirectorClipPatch(state, operation)
	}
	if operation.Type == "director_panorama_update" || operation.Type == "director_panorama_remove" {
		return cloudAgentDirectorPanoramaPatch(scene, state, operation)
	}
	if strings.HasPrefix(operation.Type, "director_marker_") || strings.HasPrefix(operation.Type, "director_sketch_") {
		return cloudAgentDirectorBlockingPatch(scene, state, operation)
	}
	if operation.Type == "object_motion_path_set" {
		return cloudAgentPrevisDirectorSetPath(state, operation)
	}
	if operation.Type == "object_motion_path_clear" {
		return cloudAgentPrevisDirectorClearPath(scene, state, operation)
	}
	if operation.Type == "camera_move" || operation.Type == "camera_move_remove" {
		return cloudAgentPrevisDirectorCameraMove(scene, state, operation)
	}
	adding := operation.Type == "object_add" || operation.Type == "camera_add" || operation.Type == "light_add"
	if adding {
		blocking := previsMapSafe(state["blocking"])
		if cloudAgentPrevisFindByID(creationMaps(blocking["markers"]), operation.ID) != nil || cloudAgentPrevisFindByID(creationMaps(blocking["paths"]), operation.ID) != nil {
			return empty, cloudAgentFieldError("id", "duplicate_native_entity", "此 ID 已用于当前戏段的空间标记或参考轨迹")
		}
		if cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID) != nil {
			return empty, cloudAgentFieldError("id", "duplicate_native_entity", "该 ID 已被当前戏段的对象、机位或灯光使用")
		}
		if operation.Type == "object_add" {
			if operation.PropID != "" && operation.Kind != "prop" || (operation.Params != nil || operation.Variant != nil) && operation.Kind != "prop" || (operation.LayoutTemplate != "" || operation.Seed != nil || operation.Size != nil || operation.Density != nil || operation.Crowd != nil) && operation.Kind != "layout" {
				return empty, cloudAgentFieldError("kind", "native_field_unsupported", "道具目录和布景配方字段必须与新增对象 kind 对应")
			}
			if operation.Primitive != "" && operation.Kind != "primitive" && operation.Kind != "actor" || operation.Kind == "actor" && operation.Primitive != "" && operation.Primitive != "character" {
				return empty, cloudAgentFieldError("primitive", "native_field_unsupported", "primitive 仅用于基础形状；人物应省略或使用 character")
			}
			if operation.Kind == "primitive" && operation.Primitive == "character" {
				return empty, cloudAgentFieldError("kind", "native_field_unsupported", "V3 新增人物请使用 kind=actor")
			}
			if operation.Archetype != "" && (operation.Kind != "actor" || !strings.Contains(" adult man woman ", " "+operation.Archetype+" ")) {
				return empty, cloudAgentFieldError("archetype", "native_field_unsupported", "当前 V3 语义新增仅支持 adult/man/woman 人物；其他体型请从导演台资产库添加")
			}
			if operation.Pose != "" && (operation.Kind != "actor" || operation.Pose != "stand" && operation.Pose != "neutral") {
				return empty, cloudAgentFieldError("pose", "native_field_unsupported", "V3 新增人物只支持默认站立；其他姿态请在原生表演轨道设置")
			}
		}
		if operation.Type == "light_add" && (operation.Angle != nil || operation.Penumbra != nil) && (operation.LightType == nil || *operation.LightType != "spot") {
			return empty, cloudAgentFieldError("angle", "native_field_unsupported", "角度与半影只适用于 V3 聚光灯")
		}
	}
	var entity map[string]any
	if !adding && operation.Type != "world_update" && operation.Type != "scene_update" {
		entity = cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
		if entity == nil || boolValue(entity["locked"], false) {
			return empty, cloudAgentFieldError("id", "native_entity_unavailable", "原生对象不存在或已锁定，请重新读取或在导演台解锁")
		}
		camera, light := entity["camera"] != nil, entity["light"] != nil
		if strings.HasPrefix(operation.Type, "camera_") && !camera || strings.HasPrefix(operation.Type, "light_") && !light || strings.HasPrefix(operation.Type, "object_") && (camera || light) {
			return empty, cloudAgentFieldError("id", "native_entity_type", "原生对象类型与操作不符")
		}
		config := previsMapSafe(entity["camera"])
		if operation.Scale != nil && entity["scaleAnimation"] != nil {
			return empty, cloudAgentFieldError("scale", "native_field_animated", "此对象使用缩放关键帧，请编辑或冻结原生缩放轨道，不能用静态比例覆盖")
		}
		if operation.Rotation != nil && previsMapSafe(entity["rotationAnimation"])["interpolation"] == "quaternion" {
			return empty, cloudAgentFieldError("rotation", "native_field_animated", "此对象使用短弧旋转关键帧，请在导演台编辑或冻结该轨道，不能把静态旋转当作完整朝向覆盖")
		}
		if operation.Rotation != nil && camera && (config["mode"] != "free" || config["aim"] == "target" && len(creationMaps(previsMapSafe(config["upRotation"])["keys"])) > 0) {
			return empty, cloudAgentFieldError("rotation", "native_field_animated", "此机位使用跟随或取景旋转关键帧，请在导演台修改对应轨道，不能只改静态旋转")
		}
		if operation.Target != nil && (config["aim"] != "target" || config["mode"] != "free" || stringValue(config["targetId"]) != "" || config["targetPath"] != nil) || operation.FocalLength != nil && len(creationMaps(config["focalKeys"])) > 0 {
			return empty, cloudAgentFieldError("id", "native_camera_animated", "此机位使用跟随、路径或焦距动画，请在导演台修改对应控制轨道")
		}
		if operation.Position != nil && entity["path"] != nil {
			return empty, cloudAgentFieldError("position", "native_field_animated", "此对象使用位置路径，请在导演台修改路径，不能只改不参与求值的静态位置")
		}
		lightConfig := previsMapSafe(entity["light"])
		_, animatedIntensity := lightConfig["intensity"].(map[string]any)
		if operation.Intensity != nil && animatedIntensity || operation.Color != nil && len(creationMaps(lightConfig["colorKeys"])) > 0 {
			return empty, cloudAgentFieldError("id", "native_field_animated", "此灯光使用强度或颜色动画，请在导演台修改对应轨道")
		}
		if operation.Params != nil || operation.Variant != nil || operation.LayoutTemplate != "" || operation.Seed != nil || operation.Size != nil || operation.Density != nil || operation.Crowd != nil || operation.Sculpt != nil || operation.Mesh != nil {
			if entity["worldAsset"] == nil {
				return empty, cloudAgentFieldError("params", "native_field_unsupported", "此对象使用 V3 原生资产参数，请在导演台修改，不能套用旧世界资产配方")
			}
		}
		if operation.Type == "light_update" && (operation.Angle != nil || operation.Penumbra != nil) && !(operation.LightType != nil && *operation.LightType == "spot" || operation.LightType == nil && entity["asset"] == "light-spot") {
			return empty, cloudAgentFieldError("angle", "native_field_unsupported", "角度与半影只适用于 V3 聚光灯")
		}
	}
	removing := operation.Type == "object_remove" || operation.Type == "camera_remove" || operation.Type == "light_remove"
	if operation.CharacterAssetID != nil || operation.CharacterVersionID != nil || operation.ReferenceNodeID != nil {
		if adding && operation.Kind != "actor" || !adding && entity["kind"] != "actor" {
			return empty, cloudAgentFieldError("characterAssetId", "native_entity_type", "角色卡只能绑定 V3 演员，不能绑定道具、群演或机位")
		}
	}
	if removing {
		if err := cloudAgentPrevisDirectorPrepareRemoval(scene, state, operation); err != nil {
			return empty, err
		}
	}
	if operation.EnvironmentIntensity != nil && *operation.EnvironmentIntensity > 20 {
		return empty, cloudAgentFieldError("environmentIntensity", "out_of_range", "V3 环境亮度范围为 0 到 20")
	}
	if operation.EnvironmentIntensity != nil {
		if _, animated := previsMapSafe(state["lighting"])["ambient"].(map[string]any); animated {
			return empty, cloudAgentFieldError("environmentIntensity", "native_field_animated", "环境亮度含动画，请在导演台修改对应轨道")
		}
	}
	if operation.FocalLength != nil && *operation.FocalLength < 8 {
		return empty, cloudAgentFieldError("focalLength", "out_of_range", "V3 摄影机焦距范围为 8 到 300")
	}
	if operation.Angle != nil && (*operation.Angle < math.Pi/180 || *operation.Angle > 89*math.Pi/180) {
		return empty, cloudAgentFieldError("angle", "out_of_range", "V3 聚光灯半角需为 1 到 89 度，参数单位仍为弧度")
	}
	for _, color := range []*string{operation.Color, operation.Background} {
		if color != nil && (len(*color) != 7 || !cloudAgentPrevisIsHexColor(*color)) {
			return empty, cloudAgentFieldError("color", "invalid_color", "V3 使用 #RRGGBB 颜色")
		}
	}
	if operation.Scale != nil {
		for _, scale := range *operation.Scale {
			if scale <= 0 {
				return empty, cloudAgentFieldError("scale", "out_of_range", "V3 对象缩放必须为正数")
			}
		}
	}
	view := cloudAgentPrevisDirectorActiveProjection(scene)
	item, err := cloudAgentPrevisApplyPatchOperation(view, operation, index)
	if err != nil {
		return empty, err
	}
	for key, value := range view {
		if key != "shots" {
			scene[key] = value
		}
	}
	if _, exists := view["world"]; !exists {
		delete(scene, "world")
	}
	if removing {
		entities := make([]any, 0, len(creationMaps(state["entities"]))-1)
		for _, candidate := range creationMaps(state["entities"]) {
			if stringValue(candidate["id"]) != operation.ID {
				entities = append(entities, candidate)
			}
		}
		state["entities"] = entities
		return item, nil
	}
	if adding {
		collection := map[string]string{"object_add": "objects", "camera_add": "cameras", "light_add": "lights"}[operation.Type]
		projected := cloudAgentPrevisFindByID(creationMaps(scene[collection]), operation.ID)
		created, err := cloudAgentPrevisNewDirectorEntity(projected, collection)
		if err != nil {
			return empty, err
		}
		state["entities"] = append(state["entities"].([]any), created)
		return item, nil
	}
	if operation.Type == "world_update" {
		if scene["world"] == nil {
			delete(state, "world")
		} else {
			state["world"] = scene["world"]
		}
		return item, nil
	}
	if operation.Type == "scene_update" {
		if operation.Title != nil {
			document["name"] = scene["title"]
		}
		lighting, ok := state["lighting"].(map[string]any)
		if !ok && (operation.Background != nil || operation.EnvironmentIntensity != nil) {
			lighting = map[string]any{"defaultLights": true, "ambient": 2.5, "exposure": 1.05, "background": "#0b0d10", "groundColor": "#88847e", "quality": "medium"}
			state["lighting"] = lighting
		}
		if operation.Background != nil {
			lighting["background"] = scene["background"]
		}
		if operation.EnvironmentIntensity != nil {
			lighting["ambient"] = scene["environmentIntensity"]
		}
		return item, nil
	}
	collection := "objects"
	if operation.Type == "camera_update" {
		collection = "cameras"
	} else if operation.Type == "light_update" {
		collection = "lights"
	}
	projected := cloudAgentPrevisFindByID(creationMaps(scene[collection]), operation.ID)
	for _, field := range []struct {
		key string
		set bool
	}{{"name", operation.Name != nil}, {"color", operation.Color != nil}, {"visible", operation.Visible != nil}} {
		if field.set {
			entity[field.key] = projected[field.key]
		}
	}
	transform := previsMapSafe(projected["transform"])
	for key, set := range map[string]bool{"position": operation.Position != nil, "rotation": operation.Rotation != nil, "scale": operation.Scale != nil} {
		if set {
			entity[key] = transform[key]
		}
	}
	if collection == "objects" {
		if operation.CharacterAssetID != nil || operation.CharacterVersionID != nil || operation.ReferenceNodeID != nil {
			// 身份只写入原生演员来源；后续人工保存从此处生成画布读取视图。
			source, ok := entity["previs"].(map[string]any)
			if !ok {
				source = map[string]any{"type": "object", "extra": map[string]any{"kind": "actor", "keyframes": []any{}}}
				entity["previs"] = source
			}
			extra, ok := source["extra"].(map[string]any)
			if !ok {
				extra = map[string]any{}
				source["extra"] = extra
			}
			extra["characterBinding"], extra["sourceNodeId"] = projected["characterBinding"], projected["sourceNodeId"]
		}
		world := previsMapSafe(entity["worldAsset"])
		switch world["type"] {
		case "prop":
			if operation.Params != nil {
				world["params"] = projected["params"]
			}
			if operation.Variant != nil {
				world["variant"] = projected["variant"]
			}
		case "layout":
			world["layout"] = projected["layout"]
		case "sculpt":
			world["recipe"] = projected["sculpt"]
		case "mesh":
			world["mesh"] = projected["mesh"]
		}
		if operation.Sculpt != nil || operation.Mesh != nil {
			if source, ok := entity["previs"].(map[string]any); ok {
				extra := previsMapSafe(source["extra"])
				if bounds, exists := projected["modelBounds"]; exists {
					extra["modelBounds"] = bounds
				} else {
					delete(extra, "modelBounds")
				}
			}
		}
	} else if collection == "cameras" {
		config := previsMapSafe(entity["camera"])
		if operation.Rotation != nil && config["aim"] == "target" && config["upRotation"] == nil {
			// 目标取景的旋转控制 up 向量；仅写静态实体旋转而不启用该通道会在渲染中被 lookAt 忽略。
			config["upRotation"] = map[string]any{"keys": []any{}}
		}
		if operation.Target != nil {
			config["target"] = projected["target"]
		}
		if operation.FocalLength != nil {
			config["focal"] = projected["focalLength"]
			if source, ok := entity["previs"].(map[string]any); ok {
				delete(source, "importedFocal")
			}
		}
	} else {
		config := previsMapSafe(entity["light"])
		for key, set := range map[string]bool{"intensity": operation.Intensity != nil, "penumbra": operation.Penumbra != nil} {
			if set {
				config[key] = projected[key]
			}
		}
		if operation.CastShadow != nil {
			if entity["asset"] == "light-area" && *operation.CastShadow && operation.LightType == nil {
				return empty, cloudAgentFieldError("castShadow", "native_field_unsupported", "V3 面光源不支持投影，请改用聚光灯")
			}
			config["shadows"] = projected["castShadow"]
		}
		if operation.Angle != nil {
			config["angle"] = *operation.Angle * 180 / math.Pi
		}
		if operation.LightType != nil {
			entity["asset"] = map[string]string{"directional": "light-sun", "point": "light-point", "spot": "light-spot", "ambient": "light-ambient"}[*operation.LightType]
		}
		// 切换为聚光灯后，旧投影也要补上原生默认半角和半影，避免下一次人工保存改变快照。
		if entity["asset"] == "light-spot" {
			projected["angle"] = numberValue(config["angle"], 40) * math.Pi / 180
			projected["penumbra"] = config["penumbra"]
		}
	}
	return item, nil
}

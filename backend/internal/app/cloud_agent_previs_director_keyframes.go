package app

import (
	"fmt"
	"math"
	"sort"
)

// 机位与对象共用帧身份、碰撞和容量规则；调用方只在完整通道校验通过后提交这些副本。
func cloudAgentDirectorFindFrame(keys []map[string]any, id string, time float64) map[string]any {
	if id != "" {
		return cloudAgentPrevisFindByID(keys, id)
	}
	for _, key := range keys {
		if math.Abs(numberValue(key["time"], -1)-time) < 1e-7 {
			return key
		}
	}
	return nil
}

func cloudAgentDirectorUnusedFrameID(entityID string, tracks ...[]map[string]any) string {
	for index := 1; ; index++ {
		id := fmt.Sprintf("%s-kf-%d", truncateRunes(entityID, 80), index)
		used := false
		for _, keys := range tracks {
			used = used || cloudAgentPrevisFindByID(keys, id) != nil
		}
		if !used {
			return id
		}
	}
}

func cloudAgentDirectorEditFrame(keys []map[string]any, key map[string]any, id string, time float64, field string, value []float64) ([]map[string]any, map[string]any, error) {
	for _, other := range keys {
		if (key == nil || stringValue(other["id"]) != stringValue(key["id"])) && math.Abs(numberValue(other["time"], -1)-time) < 1e-7 {
			return nil, nil, cloudAgentFieldError("time", "native_keyframe_collision", "该通道此时间已有另一关键帧，不会改名或覆盖其身份")
		}
	}
	if key == nil {
		if len(keys) >= 4096 {
			return nil, nil, BadAuthRequest("关键帧超出4096帧限制")
		}
		key = map[string]any{"id": id}
		keys = append(keys, key)
	}
	key["time"] = time
	if value != nil {
		key[field] = cloudAgentPrevisVec3(value)
	}
	sort.SliceStable(keys, func(i, j int) bool { return numberValue(keys[i]["time"], 0) < numberValue(keys[j]["time"], 0) })
	return keys, key, nil
}

func cloudAgentDirectorRemoveFrame(keys []map[string]any, id string) ([]map[string]any, bool) {
	next := []map[string]any{}
	for _, key := range keys {
		if stringValue(key["id"]) != id {
			next = append(next, key)
		}
	}
	return next, len(next) != len(keys)
}

func cloudAgentDirectorOutgoingEase(keys []map[string]any, key map[string]any, easing string) {
	if easing == "step" {
		easing = "hold"
	}
	if key["segmentEasing"] != nil {
		key["segmentEasing"] = easing
	} else {
		key["outgoingEasing"] = easing
	}
	for index, point := range keys {
		if stringValue(point["id"]) == stringValue(key["id"]) && index+1 < len(keys) {
			delete(keys[index+1], "easing")
		}
	}
}

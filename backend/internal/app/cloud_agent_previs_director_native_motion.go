package app

import (
	"math"
	"regexp"
	"unicode/utf8"
)

var directorNativeMotionNode = regexp.MustCompile(`^\d+(/\d+)*$`)

// 文件动画只返回来源与时钟，不透传源模型正文或未知字段。
func cloudAgentDirectorNativeMotionSummary(value any) (map[string]any, error) {
	data := previsMapSafe(value)
	result := map[string]any{}
	index, indexed := data["index"]
	name, named := data["name"]
	if indexed == named {
		return nil, BadAuthRequest("原生文件动画必须按索引或名称唯一定位")
	}
	if indexed {
		number := numberValue(index, math.NaN())
		if !cloudAgentPrevisFinite(number) || number < 0 || number > 9007199254740991 || number != math.Trunc(number) {
			return nil, BadAuthRequest("原生动画索引无效")
		}
		result["index"] = number
	} else {
		text, ok := name.(string)
		if !ok || utf8.RuneCountInString(text) > 200 {
			return nil, BadAuthRequest("原生动画来源名称无效")
		}
		result["name"] = text
	}
	loop, ok := data["loop"].(bool)
	if !ok {
		return nil, BadAuthRequest("原生动画循环设置无效")
	}
	result["loop"] = loop
	for _, field := range []string{"delay", "loopDuration"} {
		if value, exists := data[field]; exists {
			number := numberValue(value, math.NaN())
			if !cloudAgentPrevisFinite(number) || number < 0 || field == "loopDuration" && (number == 0 || !loop) {
				return nil, BadAuthRequest("原生动画时钟无效")
			}
			result[field] = number
		}
	}
	if value, exists := data["completion"]; exists {
		if value != "reset" {
			return nil, BadAuthRequest("原生动画结束行为无效")
		}
		result["completion"] = "reset"
	}
	if value, exists := data["includeEnd"]; exists {
		if value != true {
			return nil, BadAuthRequest("原生动画终点设置无效")
		}
		result["includeEnd"] = true
	}
	if data["motion"] != nil {
		motion := previsMapSafe(data["motion"])
		node := stringValue(motion["node"])
		if motion["mode"] != "inPlace" || len(node) > 10000 || !directorNativeMotionNode.MatchString(node) {
			return nil, BadAuthRequest("原生动画走位节点无效")
		}
		result["motion"] = map[string]any{"mode": "inPlace", "node": node}
	}
	return result, nil
}

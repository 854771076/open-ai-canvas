package app

import (
	"cmp"
	"math"
	"slices"
	"strings"

	"yingce/backend/internal/assets"
)

func createCloudAgentCut(doc map[string]any, a cloudAgentCutEditArgs) error {
	nodes := creationMaps(doc["nodes"])
	if cloudAgentNodeByID(nodes, a.NodeID) != nil {
		return cloudAgentFieldError("nodeId", "duplicate", "节点已存在")
	}
	x := 0.0
	for _, n := range nodes {
		p, _ := n["position"].(map[string]any)
		x = max(x, numberValue(p["x"], 0)+numberValue(n["width"], 320)+80)
	}
	cut := map[string]any{"version": float64(1), "ratio": "16:9", "sources": []any{}, "audioConnectionsSynced": true, "cut": map[string]any{"clips": []any{}, "music": nil}}
	if len(a.SourceIDs) > 0 {
		if err := importCloudAgentCutSources(doc, cut, a); err != nil {
			return err
		}
	}
	node := map[string]any{"id": a.NodeID, "type": "cut", "title": "剪辑预览", "width": 920, "height": 184, "position": map[string]any{"x": x, "y": 0}, "metadata": map[string]any{"cut": cut}}
	doc["nodes"] = mapsAsAny(append(nodes, node))
	return nil
}

// 只接受画布中已保存的节点，不能由模型指定资源地址或写入任意素材快照。
func importCloudAgentCutSources(doc, cut map[string]any, a cloudAgentCutEditArgs) error {
	if len(a.SourceIDs) < 1 || len(a.SourceIDs) > 32 {
		return cloudAgentFieldError("sourceIds", "invalid_value", "请选择 1-32 个媒体节点")
	}
	body, err := cloudAgentCutBody(cut)
	if err != nil {
		return err
	}
	sources := creationMaps(cut["sources"])
	edges := creationMaps(doc["connections"])
	synced, _ := cut["autoClipConnectionIds"].([]any)
	for _, id := range a.SourceIDs {
		node := cloudAgentNodeByID(creationMaps(doc["nodes"]), id)
		kind := stringValue(node["type"])
		meta, _ := node["metadata"].(map[string]any)
		resource := assets.ResourceID(stringValue(meta["storageKey"]))
		if resource == "" {
			resource = assets.ResourceID(stringValue(meta["content"]))
		}
		duration := numberValue(meta["durationMs"], 0)
		if kind == "image" {
			duration = 3000
		}
		output, _ := cut["output"].(map[string]any)
		if !slices.Contains([]string{"video", "audio", "image"}, kind) || resource == "" || duration <= 0 || output["nodeId"] == id {
			return cloudAgentFieldError("sourceIds", "invalid_value", "需要当前画布已保存且时长有效的媒体节点")
		}
		key := "canvas:" + id
		if cloudAgentNodeByID(sources, key) != nil {
			return cloudAgentFieldError("sourceIds", "duplicate", "素材已经存在")
		}
		asset := map[string]any{"id": key, "origin": "canvas", "nodeId": id, "resourceId": resource, "storageKey": "resource:" + resource, "kind": kind, "name": stringValue(node["title"]), "durationMs": duration}
		sources = append(sources, asset)
		edgeID := "cut-" + creationHash([]string{a.NodeID, id})[:24]
		for _, edge := range edges {
			if edge["fromNodeId"] == id && edge["toNodeId"] == a.NodeID {
				edgeID = stringValue(edge["id"])
				break
			}
		}
		if cloudAgentNodeByID(edges, edgeID) == nil {
			edges = append(edges, map[string]any{"id": edgeID, "fromNodeId": id, "toNodeId": a.NodeID})
		}
		synced = append(synced, edgeID)
		if kind == "audio" {
			cut["audioConnectionsSynced"] = true
			layers := creationMaps(body["audioLayers"])
			start := 0.0
			for _, layer := range layers {
				if layer["role"] != "voice" {
					continue
				}
				src, _ := layer["asset"].(map[string]any)
				start = max(start, numberValue(layer["startMs"], 0)+numberValue(layer["outMs"], numberValue(src["durationMs"], 0))-numberValue(layer["inMs"], 0))
			}
			body["audioLayers"] = mapsAsAny(append(layers, map[string]any{"id": "audio-" + edgeID, "asset": asset, "role": "voice", "startMs": start, "volume": 1, "autoPlaced": true}))
		} else {
			body["clips"] = mapsAsAny(append(creationMaps(body["clips"]), map[string]any{"id": "clip-" + edgeID, "asset": asset, "inMs": 0, "outMs": duration, "volume": 1, "caption": ""}))
		}
	}
	doc["connections"], cut["sources"], cut["autoClipConnectionIds"] = mapsAsAny(edges), mapsAsAny(sources), synced
	return nil
}

func cloudClipDuration(c map[string]any) float64 {
	speed := numberValue(c["speed"], 1)
	if speed <= 0 {
		speed = 1
	}
	return math.Round(numberValue(c["outMs"], 0)/speed) - math.Round(numberValue(c["inMs"], 0)/speed)
}

// 与前端一致，拆分或移位后失去相邻关系的转场不能再占用时间。
func cloudCutTransitions(cut map[string]any, clips []map[string]any) []map[string]any {
	rows := creationMaps(cut["transitions"])
	if len(rows) == 0 {
		return nil
	}
	indices := map[string]int{}
	for i, c := range clips {
		if c["startMs"] != nil || numberValue(c["track"], 0) != 0 {
			return nil
		}
		indices[stringValue(c["id"])] = i
	}
	var valid []map[string]any
	for _, tr := range rows {
		i := indices[stringValue(tr["afterClipId"])]
		if i < 1 || clips[i-1]["id"] != tr["beforeClipId"] || numberValue(clips[i]["gapBeforeMs"], 0) > 0 || !slices.Contains([]string{"dissolve", "fadeblack", "fadewhite", "push", "wipeleft", "wiperight"}, stringValue(tr["kind"])) {
			continue
		}
		d := min(numberValue(tr["durationMs"], 0), math.Floor(min(cloudClipDuration(clips[i-1]), cloudClipDuration(clips[i]))/2))
		if d >= 100 {
			row := cloneCutMap(tr)
			row["durationMs"] = d
			valid = append(valid, row)
		}
	}
	return valid
}

// 与前端按入出点分别取整，避免变速后跨片段累积毫秒偏差。
func cloudCutLayout(cut map[string]any, clips []map[string]any) [][2]float64 {
	spans := make([][2]float64, len(clips))
	overlaps := map[string]float64{}
	for _, tr := range cloudCutTransitions(cut, clips) {
		overlaps[stringValue(tr["afterClipId"])] = numberValue(tr["durationMs"], 0)
	}
	cursor := 0.0
	for i, c := range clips {
		start := numberValue(c["startMs"], cursor+numberValue(c["gapBeforeMs"], 0)-overlaps[stringValue(c["id"])])
		cursor = start + cloudClipDuration(c)
		spans[i] = [2]float64{start, cursor}
	}
	return spans
}

func shiftCloudCutTracks(cut, body map[string]any, clipID string, boundary, oldOverlap, delta float64) error {
	if delta == 0 {
		return nil
	}
	music, _ := body["music"].(map[string]any)
	overlay, _ := body["overlay"].(map[string]any)
	leftEnd := boundary + oldOverlap
	for _, rows := range [][]map[string]any{{music, overlay}, creationMaps(body["audioLayers"]), creationMaps(body["overlays"]), creationMaps(cut["texts"]), creationMaps(body["captions"])} {
		for _, row := range rows {
			if row == nil {
				continue
			}
			start := numberValue(row["startMs"], 0)
			anchor, _ := row["transitionAnchor"].(map[string]any)
			anchored := anchor["clipId"] == clipID && numberValue(anchor["leftMs"], -1) == leftEnd-start
			left := anchored || start < boundary
			if !left {
				row["startMs"] = max(0, start-delta)
			}
			trim := 0.0
			if end := numberValue(row["endMs"], 0); end > 0 {
				if !left {
					end -= delta
				} else if row["styleId"] == nil {
					// 只有起止点均未被手动改动时，才还原上次转场压缩的区间。
					overlap := delta
					if anchored && end-leftEnd == numberValue(anchor["endOffset"], math.NaN()) {
						end += numberValue(anchor["trimMs"], 0)
						overlap += oldOverlap
					}
					if end > leftEnd {
						end -= overlap
						trim = overlap
					}
				}
				row["endMs"] = max(0, end)
			}
			if anchor["clipId"] == clipID {
				delete(row, "transitionAnchor")
			}
			if left && oldOverlap+delta > 0 && (start >= boundary-delta || trim > 0) {
				row["transitionAnchor"] = map[string]any{"clipId": clipID, "leftMs": leftEnd - start, "trimMs": trim, "endOffset": numberValue(row["endMs"], 0) - leftEnd}
			}
		}
	}
	// 转场可能跨过两条字幕间的空隙，不允许挤掉一整条字幕。
	cues := creationMaps(body["captions"])
	fps := numberValue(cut["fps"], 30)
	for i, cue := range cues {
		start, end := numberValue(cue["startMs"], 0), numberValue(cue["endMs"], 0)
		if i+1 < len(cues) {
			next := numberValue(cues[i+1]["startMs"], 0)
			anchor, _ := cue["transitionAnchor"].(map[string]any)
			if end > next && (start < boundary || anchor["clipId"] == clipID) && oldOverlap+delta > 0 {
				trim := end - next
				if anchor["clipId"] == clipID {
					trim += numberValue(anchor["trimMs"], 0)
				}
				cue["transitionAnchor"] = map[string]any{"clipId": clipID, "leftMs": leftEnd - start, "trimMs": trim, "endOffset": next - leftEnd}
			}
			end = min(end, next)
		}
		if math.Ceil(start*fps/1000) >= math.Ceil(end*fps/1000) {
			return cloudAgentFieldError("durationMs", "invalid_value", "转场会覆盖字幕，请缩短转场或先调整字幕")
		}
		cue["endMs"] = end
	}
	return nil
}

func editCloudAgentCutLayers(cut, body map[string]any, clips []map[string]any, a cloudAgentCutEditArgs) error {
	invalid := func(field string) error {
		return cloudAgentFieldError(field, "invalid_value", "请检查剪辑参数 "+field)
	}
	fieldByAction := map[string]string{"voice": "audioLayers", "ambience": "audioLayers", "overlay": "overlays", "cue": "captions", "text": "texts", "annotation": "annotations"}
	scope := body
	if a.Action == "text" || a.Action == "annotation" {
		scope = cut
	}
	previous := cloudAgentNodeByID(creationMaps(scope[fieldByAction[a.Action]]), a.NewID)
	if a.Action == "music" {
		previous, _ = body["music"].(map[string]any)
	}
	start := int64(numberValue(previous["startMs"], numberValue(previous["timeMs"], 0)))
	if a.StartMs != nil {
		start = *a.StartMs
	}
	if start < 0 || start > 86400000 || a.DurationMs < 0 || a.DurationMs > 86400000 {
		return invalid("startMs,durationMs")
	}
	item := map[string]any{"id": a.NewID, "startMs": start}
	target, field := body, ""
	switch a.Action {
	case "lut":
		lut, _ := cut["lut"].(map[string]any)
		if stringValue(lut["resourceId"]) == "" || a.Intensity == nil || *a.Intensity < 0 || *a.Intensity > 1 {
			return invalid("intensity")
		}
		lut["intensity"] = *a.Intensity
		return nil
	case "framing", "framingKey", "sourceAudio":
		clip := cloudAgentNodeByID(clips, a.ClipID)
		if clip == nil {
			return invalid("clipId")
		}
		if a.Action == "sourceAudio" {
			if a.MatchLoudness == nil && a.SoftenJoin == nil {
				return invalid("matchLoudness,softenJoin")
			}
			if a.MatchLoudness != nil {
				clip["matchLoudness"] = *a.MatchLoudness
			}
			if a.SoftenJoin != nil {
				clip["softenJoin"] = *a.SoftenJoin
			}
			return nil
		}
		keys := creationMaps(clip["framingKeys"])
		old, _ := clip["framing"].(map[string]any)
		var at float64
		if a.Action == "framingKey" {
			if a.SourceMs == nil {
				return invalid("sourceMs")
			}
			at = float64(*a.SourceMs)
			if at < numberValue(clip["inMs"], 0) || at > numberValue(clip["outMs"], 0) {
				return invalid("sourceMs")
			}
			tolerance := 500 * numberValue(clip["speed"], 1) / max(1, numberValue(cut["fps"], 30))
			index := slices.IndexFunc(keys, func(k map[string]any) bool { return math.Abs(numberValue(k["sourceMs"], 0)-at) <= tolerance })
			if index >= 0 {
				old, _ = keys[index]["framing"].(map[string]any)
				at = numberValue(keys[index]["sourceMs"], at)
				keys = slices.Delete(keys, index, index+1)
			}
			if a.Preset == "none" {
				if index < 0 {
					return invalid("sourceMs")
				}
				if len(keys) == 0 {
					clip["framing"] = old
				}
				clip["framingKeys"] = mapsAsAny(keys)
				return nil
			}
		}
		if a.Scale == nil && a.PanX == nil && a.PanY == nil {
			return invalid("scale,panX,panY")
		}
		frame := map[string]any{}
		for name, value := range map[string]*float64{"scale": a.Scale, "panX": a.PanX, "panY": a.PanY} {
			low, high, base := -1.0, 1.0, 0.0
			if name == "scale" {
				low, high, base = 1, 2, 1
			}
			v := numberValue(old[name], base)
			if value != nil {
				v = *value
			}
			if v < low || v > high {
				return invalid(name)
			}
			frame[name] = v
		}
		if a.Action == "framing" {
			clip["framing"] = frame
			return nil
		}
		keys = append(keys, map[string]any{"sourceMs": at, "framing": frame})
		slices.SortFunc(keys, func(l, r map[string]any) int {
			return cmp.Compare(numberValue(l["sourceMs"], 0), numberValue(r["sourceMs"], 0))
		})
		clip["framingKeys"] = mapsAsAny(keys)
		return nil
	case "music", "voice", "ambience", "overlay":
		if len(a.SourceIDs) != 1 {
			return invalid("sourceIds")
		}
		asset := cloudAgentNodeByID(creationMaps(cut["sources"]), a.SourceIDs[0])
		limit := int64(numberValue(asset["durationMs"], 0))
		oldAsset, _ := previous["asset"].(map[string]any)
		same := oldAsset["id"] == a.SourceIDs[0]
		in, out := int64(0), limit
		if same {
			in = int64(numberValue(previous["inMs"], 0))
			out = int64(numberValue(previous["outMs"], float64(limit)))
		}
		if a.InMs != nil {
			in = *a.InMs
		}
		if a.OutMs != nil {
			out = *a.OutMs
		}
		if in < 0 || out > limit || out <= in || out-in < 100 {
			return invalid("inMs,outMs")
		}
		item["asset"], item["inMs"] = asset, in
		if a.Action == "overlay" {
			if a.Preset == "" {
				a.Preset = stringValue(previous["corner"])
				if a.Preset == "" {
					a.Preset = "tr"
				}
			}
			if a.DurationMs == 0 {
				a.DurationMs = out - in
				if same && a.OutMs == nil {
					a.DurationMs = int64(numberValue(previous["durationMs"], float64(a.DurationMs)))
				}
			}
			scale := numberValue(previous["scale"], 0.35)
			if a.Scale != nil {
				scale = *a.Scale
			}
			if asset["kind"] != "video" || a.DurationMs > out-in || a.DurationMs < 100 || !slices.Contains([]string{"tl", "tr", "bl", "br"}, a.Preset) || scale < 0.1 || scale > 1 {
				return invalid("overlay")
			}
			field = "overlays"
			item["corner"], item["scale"], item["durationMs"] = a.Preset, scale, a.DurationMs
			break
		}
		volume := numberValue(previous["volume"], 1)
		if a.Volume != nil {
			volume = *a.Volume
		}
		if asset["kind"] != "audio" || volume < 0 || volume > 1 {
			return invalid("sourceIds,volume")
		}
		item["outMs"], item["volume"] = out, volume
		layers := creationMaps(body["audioLayers"])
		layers = slices.DeleteFunc(layers, func(layer map[string]any) bool {
			src, _ := layer["asset"].(map[string]any)
			return layer["autoPlaced"] == true && src["id"] == a.SourceIDs[0] && (a.Action == "music" || layer["id"] != a.NewID)
		})
		body["audioLayers"] = mapsAsAny(layers)
		if a.Action == "music" {
			delete(item, "id")
			for _, key := range []string{"track", "duckVoice", "fadeMs"} {
				if previous[key] != nil {
					item[key] = previous[key]
				}
			}
			if numberValue(item["fadeMs"], 0) > float64(out-in)/2 {
				item["fadeMs"] = (out - in) / 2
			}
			if a.FadeMs != nil {
				if *a.FadeMs < 0 || *a.FadeMs > (out-in)/2 {
					return invalid("fadeMs")
				}
				item["fadeMs"] = *a.FadeMs
			}
			if a.DuckVoice != nil {
				item["duckVoice"] = *a.DuckVoice
			}
			body["music"] = item
			return nil
		}
		field = "audioLayers"
		item["autoPlaced"] = same && a.Action == "voice" && previous["autoPlaced"] == true && float64(start) == numberValue(previous["startMs"], 0)
		item["role"] = a.Action
	case "cue", "text", "annotation":
		if a.Text == nil || strings.TrimSpace(*a.Text) == "" || len(*a.Text) > 12000 || len(a.Translation) > 12000 {
			return invalid("text")
		}
		item["text"] = *a.Text
		if a.Action == "annotation" {
			target, field = cut, "annotations"
			delete(item, "startMs")
			item["timeMs"] = start
			break
		}
		if a.DurationMs < 100 {
			return invalid("durationMs")
		}
		item["endMs"] = start + a.DurationMs
		if a.Action == "text" {
			target, field = cut, "texts"
			if a.Preset == "" {
				a.Preset = stringValue(previous["styleId"])
				if a.Preset == "" {
					a.Preset = "text-default"
				}
			}
			if !slices.Contains([]string{"text-default", "text-highlight", "text-product", "text-movie", "text-ancient", "text-chapter", "text-timeplace", "text-handwriting"}, a.Preset) {
				return invalid("preset")
			}
			item["styleId"] = a.Preset
		} else {
			field = "captions"
			if body[field] == nil {
				spans := cloudCutLayout(cut, clips)
				var cues []map[string]any
				for i, c := range clips {
					if text := stringValue(c["caption"]); strings.TrimSpace(text) != "" {
						end := spans[i][1]
						if i+1 < len(spans) && clips[i+1]["startMs"] == nil {
							end = min(end, spans[i+1][0])
						}
						cues = append(cues, map[string]any{"id": "caption-" + stringValue(c["id"]), "text": text, "startMs": spans[i][0], "endMs": end})
					}
				}
				body[field] = mapsAsAny(cues)
			}
			if a.Translation != "" {
				item["translation"] = a.Translation
			}
		}
	case "deleteItem":
		field = a.Preset
		switch field {
		case "music":
			body["music"] = nil
			return nil
		case "texts", "annotations":
			target = cut
		case "captions", "audioLayers", "overlays":
		default:
			return invalid("preset")
		}
	case "transition":
		index := -1
		for i, c := range clips {
			if c["startMs"] != nil || numberValue(c["track"], 0) != 0 {
				return invalid("clipId")
			}
			if c["id"] == a.ClipID {
				index = i
			}
		}
		if index < 1 || numberValue(clips[index]["gapBeforeMs"], 0) > 0 {
			return invalid("clipId")
		}
		layout := cloudCutLayout(cut, clips)
		rows := slices.DeleteFunc(cloudCutTransitions(cut, clips), func(t map[string]any) bool { return t["afterClipId"] == a.ClipID })
		if a.Preset != "none" {
			if !slices.Contains([]string{"dissolve", "fadeblack", "fadewhite", "push", "wipeleft", "wiperight"}, a.Preset) || a.DurationMs < 100 {
				return invalid("preset,durationMs")
			}
			for _, c := range clips[index-1 : index+1] {
				if float64(a.DurationMs*2) > cloudClipDuration(c) {
					return invalid("durationMs")
				}
			}
			rows = append(rows, map[string]any{"beforeClipId": clips[index-1]["id"], "afterClipId": a.ClipID, "kind": a.Preset, "durationMs": a.DurationMs})
		}
		boundary := layout[index][0]
		cut["transitions"] = mapsAsAny(rows)
		return shiftCloudCutTracks(cut, body, a.ClipID, boundary, layout[index-1][1]-boundary, boundary-cloudCutLayout(cut, clips)[index][0])
	case "settings":
		if !slices.Contains([]int{0, 24, 30, 60}, a.FPS) || !slices.Contains([]string{"", "720p", "1080p"}, a.Resolution) || !slices.Contains([]string{"", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}, a.Ratio) || !slices.Contains([]string{"", "default", "highlight", "ecommerce", "seeding", "movie", "title", "ancient", "chapter", "timeplace", "handwriting"}, a.Preset) {
			return invalid("settings")
		}
		if a.FPS != 0 {
			cut["fps"] = a.FPS
		}
		if a.Bilingual != nil {
			cut["bilingualSubtitles"] = *a.Bilingual
		}
		for k, v := range map[string]string{"resolution": a.Resolution, "ratio": a.Ratio, "captionStyle": a.Preset} {
			if v != "" {
				cut[k] = v
			}
		}
		return nil
	case "grade":
		if a.ClipID != "" {
			target = cloudAgentNodeByID(clips, a.ClipID)
		} else {
			target = cut
		}
		if target == nil {
			return invalid("clipId")
		}
		if a.Preset == "none" {
			delete(target, "grade")
			return nil
		}
		old, _ := target["grade"].(map[string]any)
		grade := map[string]any{"brightness": 100, "contrast": 100, "saturate": 100, "hueRotate": 0}
		for k, v := range map[string]*float64{"brightness": a.Brightness, "contrast": a.Contrast, "saturate": a.Saturate, "hueRotate": a.HueRotate} {
			if old[k] != nil {
				grade[k] = old[k]
			}
			if v == nil {
				continue
			}
			if (k == "hueRotate" && (*v < -180 || *v > 180)) || (k != "hueRotate" && (*v < 0 || *v > 200)) {
				return invalid(k)
			}
			grade[k] = *v
		}
		target["grade"] = grade
		return nil
	case "request":
		if !slices.Contains([]string{"transcribe", "separate", "exportVideo", "exportAudio", "smartSplit", "roughCut", "mix"}, a.Preset) {
			return invalid("preset")
		}
		request := map[string]any{"operation": a.Preset, "id": creationHash([]string{a.NodeSnapshotHash, a.Preset, a.ClipID})[:24]}
		if slices.Contains([]string{"separate", "smartSplit", "roughCut"}, a.Preset) {
			clip := cloudAgentNodeByID(clips, a.ClipID)
			asset, _ := clip["asset"].(map[string]any)
			if clip == nil || asset["kind"] == "image" || stringValue(asset["id"]) == "" {
				return invalid("clipId")
			}
			request["clipId"], request["assetId"], request["resourceId"] = a.ClipID, asset["id"], stringValue(asset["resourceId"])
			request["inMs"], request["outMs"], request["speed"] = clip["inMs"], clip["outMs"], numberValue(clip["speed"], 1)
		}
		if cut["agentRequest"] == nil {
			cut["agentRequest"] = request
		} else {
			queue := creationMaps(cut["agentQueue"])
			if len(queue) >= 15 {
				return invalid("agentQueue")
			}
			cut["agentQueue"] = mapsAsAny(append(queue, request))
		}
		return nil
	default:
		return invalid("action")
	}
	if err := validateCloudAgentID(a.NewID, "轨道项 ID", 128); err != nil {
		return err
	}
	rows := creationMaps(target[field])
	if field == "overlays" && target[field] == nil {
		if old, ok := body["overlay"].(map[string]any); ok {
			rows = append(rows, old)
		}
	}
	index := slices.IndexFunc(rows, func(row map[string]any) bool { return row["id"] == a.NewID })
	if a.Action == "deleteItem" {
		if index < 0 {
			return invalid("newId")
		}
		rows = slices.Delete(rows, index, index+1)
	} else if index < 0 {
		rows = append(rows, item)
	} else {
		for k, v := range item {
			rows[index][k] = v
		}
	}
	if field == "captions" {
		slices.SortStableFunc(rows, func(l, r map[string]any) int {
			return cmp.Compare(numberValue(l["startMs"], 0), numberValue(r["startMs"], 0))
		})
		for i := 1; i < len(rows); i++ {
			if numberValue(rows[i]["startMs"], 0) < numberValue(rows[i-1]["endMs"], 0) {
				return invalid("字幕时间重叠")
			}
		}
	}
	target[field] = mapsAsAny(rows)
	if field == "overlays" {
		delete(body, "overlay")
	}
	return nil
}

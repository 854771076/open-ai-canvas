package app

import "testing"

func TestCloudAgentCutTransitionRoundTrip(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	body := cut["cut"].(map[string]any)
	cue := map[string]any{"startMs": 800.0, "endMs": 900.0}
	body["captions"] = []any{cue}
	for _, preset := range []string{"push", "none", "push"} {
		if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "transition", ClipID: "clip-2", Preset: preset, DurationMs: 300}); err != nil {
			t.Fatal(err)
		}
		if cue["startMs"] != 800.0 || cue["endMs"] != 900.0 {
			t.Fatal(cue)
		}
	}
}

func TestCloudAgentCutTransitionAcrossBoundary(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	cue := map[string]any{"startMs": 0.0, "endMs": 1100.0}
	cut["cut"].(map[string]any)["captions"] = []any{cue}
	for _, preset := range []string{"push", "none"} {
		if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "transition", ClipID: "clip-2", Preset: preset, DurationMs: 300}); err != nil {
			t.Fatal(err)
		}
	}
	if cue["endMs"] != 1100.0 {
		t.Fatal(cue)
	}
}

func TestCloudAgentCutTransitionAfterEdit(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	speed := 2.0
	offset := int64(500)
	for i, a := range []cloudAgentCutEditArgs{{Action: "transition", ClipID: "clip-2", Preset: "push", DurationMs: 300}, {Action: "speed", ClipID: "clip-1", Speed: &speed}, {Action: "split", ClipID: "clip-1", NewID: "right", OffsetMs: &offset}} {
		if err := applyCloudAgentCutAction(cut, a); err != nil {
			t.Fatal(err)
		}
		spans := cloudCutLayout(cut, cloudAgentCutTestClips(cut))
		if spans[len(spans)-1][0] != []float64{700, 250, 500}[i] {
			t.Error(spans)
		}
	}
	if len(creationMaps(cut["transitions"])) != 0 {
		t.Fatal(cut)
	}
}

func TestCloudAgentCutVolumeKeepsPlacement(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	asset := map[string]any{"id": "a", "kind": "audio", "durationMs": 2000.0}
	cut["sources"] = []any{asset}
	layer := map[string]any{"id": "voice1", "role": "voice", "autoPlaced": true, "asset": asset, "startMs": 0.0}
	cut["cut"].(map[string]any)["audioLayers"] = []any{layer}
	v := 0.5
	if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "voice", NewID: "voice1", SourceIDs: []string{"a"}, Volume: &v}); err != nil {
		t.Fatal(err)
	}
	if layer["autoPlaced"] != true {
		t.Fatal(layer)
	}
}

func TestCloudAgentCutSplitPosition(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	c := cloudAgentCutTestClips(cut)[0]
	c["startMs"], c["speed"], c["track"] = 3000.0, 2.0, 1.0
	c["fadeInMs"], c["fadeOutMs"], c["softenJoin"] = 100.0, 100.0, true
	offset := int64(400)
	if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "split", ClipID: "clip-1", NewID: "right", OffsetMs: &offset}); err != nil {
		t.Fatal(err)
	}
	r := cloudAgentCutTestClip(t, cut, "right")
	if r["startMs"] != 3200.0 || r["track"] != 1.0 || r["softenJoin"] == true || numberValue(r["fadeInMs"], 0) != 0 || numberValue(c["fadeOutMs"], 0) != 0 || r["fadeOutAnchorMs"] != 1000.0 {
		t.Fatal(c, r)
	}
}

func TestCloudAgentCutRequestSource(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	cloudAgentCutTestClips(cut)[0]["asset"].(map[string]any)["resourceId"] = "r"
	if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "request", Preset: "smartSplit", ClipID: "clip-1"}); err != nil {
		t.Fatal(err)
	}
	req := cut["agentRequest"].(map[string]any)
	if req["assetId"] != "video-1" || req["resourceId"] != "r" || req["inMs"] != 0.0 || req["outMs"] != 1000.0 || req["speed"] != 1.0 {
		t.Fatal(req)
	}
}

func TestCloudAgentCutTransitionCaptionGap(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	body := cut["cut"].(map[string]any)
	body["captions"] = []any{map[string]any{"startMs": 0.0, "endMs": 900.0}, map[string]any{"startMs": 1000.0, "endMs": 1500.0}}
	if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "transition", ClipID: "clip-2", Preset: "push", DurationMs: 300}); err != nil {
		t.Fatal(err)
	}
	rows := creationMaps(body["captions"])
	if rows[0]["endMs"] != 700.0 || rows[1]["startMs"] != 700.0 {
		t.Fatal(rows)
	}
}

func TestCloudAgentCutAudioSync(t *testing.T) {
	doc := map[string]any{"nodes": []any{map[string]any{"id": "a", "type": "audio", "metadata": map[string]any{"storageKey": "resource:a", "durationMs": 3000.0}}}}
	if err := createCloudAgentCut(doc, cloudAgentCutEditArgs{NodeID: "desk", SourceIDs: []string{"a"}}); err != nil {
		t.Fatal(err)
	}
	cut := creationMaps(doc["nodes"])[1]["metadata"].(map[string]any)["cut"].(map[string]any)
	if cut["audioConnectionsSynced"] != true {
		t.Fatal(cut)
	}
}

func TestCloudAgentCutFramingAndEffects(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	cut["lut"] = map[string]any{"resourceId": "saved", "intensity": 1.0}
	for _, raw := range []string{
		`{"action":"framing","clipId":"clip-1","scale":1.4,"panX":0.3}`,
		`{"action":"framingKey","clipId":"clip-1","sourceMs":900,"scale":1.5}`,
		`{"action":"framingKey","clipId":"clip-1","sourceMs":200,"scale":1.1}`,
		`{"action":"sourceAudio","clipId":"clip-1","matchLoudness":false,"softenJoin":true}`,
		`{"action":"lut","intensity":0.5}`,
	} {
		var a cloudAgentCutEditArgs
		if err := decodeCloudAgentJSONObject(raw, &a); err != nil {
			t.Fatal(err)
		}
		if err := applyCloudAgentCutAction(cut, a); err != nil {
			t.Fatal(raw, err)
		}
	}
	clip := cloudAgentCutTestClips(cut)[0]
	keys := creationMaps(clip["framingKeys"])
	if len(keys) != 2 || numberValue(keys[0]["sourceMs"], 0) != 200 || clip["softenJoin"] != true || cut["lut"].(map[string]any)["intensity"] != 0.5 {
		t.Fatal(cut)
	}
}

func TestCloudAgentCutPreserveEdits(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	body := cut["cut"].(map[string]any)
	cloudAgentCutTestClips(cut)[0]["caption"] = "原字幕"
	for _, raw := range []string{
		`{"action":"cue","newId":"sub","startMs":1000,"durationMs":500,"text":"新字幕"}`,
		`{"action":"overlay","sourceIds":["video-1"],"newId":"pip","preset":"bl","startMs":1000,"inMs":300,"durationMs":700,"scale":0.5}`,
		`{"action":"overlay","sourceIds":["video-1"],"newId":"pip","scale":0.4}`,
		`{"action":"transition","clipId":"clip-2","preset":"push","durationMs":300}`,
		`{"action":"request","preset":"mix"}`,
		`{"action":"request","preset":"exportAudio"}`,
	} {
		var a cloudAgentCutEditArgs
		if err := decodeCloudAgentJSONObject(raw, &a); err != nil {
			t.Fatal(err)
		}
		if err := applyCloudAgentCutAction(cut, a); err != nil {
			t.Fatal(err)
		}
	}
	cues := creationMaps(body["captions"])
	if len(cues) != 2 || cues[0]["text"] != "原字幕" || numberValue(cues[0]["endMs"], 0) != 700 || numberValue(cues[1]["startMs"], 0) != 700 {
		t.Error(cues)
	}
	pip := creationMaps(body["overlays"])[0]
	if pip["corner"] != "bl" || numberValue(pip["startMs"], 0) != 700 || numberValue(pip["inMs"], 0) != 300 || numberValue(pip["durationMs"], 0) != 700 {
		t.Error(pip)
	}
	if cut["agentRequest"].(map[string]any)["operation"] != "mix" || len(creationMaps(cut["agentQueue"])) != 1 {
		t.Error("待执行操作被覆盖")
	}
}

func TestCloudAgentCutSaveAndRead(t *testing.T) {
	s, _ := layoutFixture(t, []map[string]any{layoutNode("n", "text", 0, 0)})
	policy := mustRuntimePolicy(t, s)
	call := arrangeCall(t, map[string]any{"nodeId": "desk", "nodeSnapshotHash": currentCanvasHash(t, s), "action": "create"})
	call.Function.Name = "canvas_cut_edit"
	if _, err := cloudAgentPreviewCutEdit(s.repo, "user", "layout-canvas", call); err != nil {
		t.Fatal(err)
	}
	if _, err := applyCloudAgentCutEdit(s.repo, "user", "layout-canvas", call, policy); err != nil {
		t.Fatal(err)
	}
	state := &cloudAgentRuntime{}
	state.Request.CanvasID = "layout-canvas"
	read := arrangeCall(t, map[string]any{"nodeId": "desk"})
	read.Function.Name = "canvas_cut_read"
	result, err := cloudAgentHandleCanvasCutRead(s.repo, "user", state, read)
	if err != nil {
		t.Fatal(err)
	}
	call = arrangeCall(t, map[string]any{"nodeId": "desk", "nodeSnapshotHash": result.(map[string]any)["nodeSnapshotHash"], "action": "settings", "fps": 24})
	call.Function.Name = "canvas_cut_edit"
	if _, err = applyCloudAgentCutEdit(s.repo, "other", "layout-canvas", call, policy); err == nil {
		t.Fatal("跨账号写入")
	}
	if _, err = applyCloudAgentCutEdit(s.repo, "user", "layout-canvas", call, policy); err != nil {
		t.Fatal(err)
	}
	if _, err = applyCloudAgentCutEdit(s.repo, "user", "layout-canvas", call, policy); err == nil {
		t.Fatal("过期快照未被拒绝")
	}
	result, err = cloudAgentHandleCanvasCutRead(s.repo, "user", state, read)
	if err != nil || result.(map[string]any)["cut"].(map[string]any)["fps"] != float64(24) {
		t.Fatal(result, err)
	}
}

func TestCloudAgentCutCreateImport(t *testing.T) {
	doc := map[string]any{"nodes": []any{map[string]any{"id": "photo", "type": "image", "metadata": map[string]any{"storageKey": "resource:p"}}}}
	args := cloudAgentCutEditArgs{NodeID: "desk", Action: "create", SourceIDs: []string{"photo"}, NodeSnapshotHash: cloudAgentCanvasHash(doc)}
	if err := createCloudAgentCut(doc, args); err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(doc["connections"])) != 1 {
		t.Fatal(doc)
	}
	if createCloudAgentCut(doc, args) == nil {
		t.Fatal("不能覆盖已有节点")
	}
}

func TestCloudAgentCutLayersAndHandoff(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	for _, raw := range []string{
		`{"action":"cue","newId":"sub","startMs":0,"durationMs":500,"text":"字幕","translation":"line"}`,
		`{"action":"text","newId":"title","startMs":0,"durationMs":500,"text":"片头"}`,
		`{"action":"annotation","newId":"note","startMs":100,"text":"检查"}`,
		`{"action":"transition","clipId":"clip-2","preset":"dissolve","durationMs":300}`,
		`{"action":"overlay","newId":"pip","sourceIds":["video-1"],"durationMs":500}`,
		`{"action":"grade","brightness":110}`,
		`{"action":"settings","fps":24,"resolution":"720p","bilingual":true}`,
		`{"action":"request","preset":"separate","clipId":"clip-2"}`,
		`{"action":"deleteItem","preset":"texts","newId":"title"}`,
	} {
		var args cloudAgentCutEditArgs
		if err := decodeCloudAgentJSONObject(raw, &args); err != nil {
			t.Fatal(err)
		}
		if err := applyCloudAgentCutAction(cut, args); err != nil {
			t.Fatal(raw, err)
		}
	}
	if len(creationMaps(cut["texts"])) != 0 || len(creationMaps(cut["transitions"])) != 1 || cut["agentRequest"] == nil || cut["bilingualSubtitles"] != true {
		t.Fatal(cut)
	}
	for _, raw := range []string{`{"action":"grade","brightness":999}`, `{"action":"request","preset":"unknown"}`, `{"action":"deleteItem","preset":"sources","newId":"video-1"}`, `{"action":"transition","clipId":"clip-1","durationMs":100,"preset":"push"}`} {
		var args cloudAgentCutEditArgs
		if err := decodeCloudAgentJSONObject(raw, &args); err != nil {
			t.Fatal(err)
		}
		if applyCloudAgentCutAction(cut, args) == nil {
			t.Fatal(raw)
		}
	}
}

func TestCloudAgentCutTracks(t *testing.T) {
	cut := cloudAgentCutTestDocument()
	cut["sources"] = append(cut["sources"].([]any), map[string]any{"id": "a", "kind": "audio", "durationMs": float64(3000)})
	body := cut["cut"].(map[string]any)
	for _, action := range []string{"music", "voice", "ambience"} {
		if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: action, SourceIDs: []string{"a"}, NewID: action}); err != nil {
			t.Fatal(err)
		}
	}
	if len(creationMaps(body["audioLayers"])) != 2 || body["music"].(map[string]any)["volume"] != float64(1) {
		t.Fatal(body)
	}
	if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "music", SourceIDs: []string{"video-1"}}); err == nil {
		t.Fatal("不能将视频当配乐")
	}
	body["captions"] = []any{map[string]any{"id": "old"}}
	if err := composeCloudAgentCut(cut, []string{"video-1"}); err != nil || len(creationMaps(body["captions"])) != 0 {
		t.Fatal(body)
	}
}

func TestComposeCloudAgentCutUsesSourceOrder(t *testing.T) {
	cut := map[string]any{
		"version": float64(1),
		"sources": []any{
			map[string]any{"id": "video-1", "durationMs": float64(3000), "contentDurationMs": float64(2500), "kind": "video"},
			map[string]any{"id": "video-2", "durationMs": float64(1800), "kind": "video"},
		},
		"cut": map[string]any{"clips": []any{}},
	}
	if err := composeCloudAgentCut(cut, []string{"video-2", "video-1"}); err != nil {
		t.Fatal(err)
	}
	clips := creationMaps(cut["cut"].(map[string]any)["clips"])
	if len(clips) != 2 || clips[0]["asset"].(map[string]any)["id"] != "video-2" || clips[1]["asset"].(map[string]any)["id"] != "video-1" {
		t.Fatalf("source order was not preserved: %#v", clips)
	}
	if clips[1]["outMs"] != float64(2500) {
		t.Fatalf("content duration was not used: %#v", clips[1])
	}
}

func TestApplyCloudAgentCutActionRejectsUnknownSource(t *testing.T) {
	cut := map[string]any{"version": float64(1), "sources": []any{}, "cut": map[string]any{"clips": []any{}}}
	if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "compose", SourceIDs: []string{"missing"}}); err == nil {
		t.Fatal("unknown source should fail")
	}
}

func cloudAgentCutTestDocument() map[string]any {
	asset := map[string]any{"id": "video-1", "kind": "video", "durationMs": float64(6000)}
	return map[string]any{
		"version": float64(1),
		"sources": []any{asset},
		"cut": map[string]any{"clips": []any{
			map[string]any{"id": "clip-1", "asset": asset, "inMs": float64(0), "outMs": float64(1000), "volume": float64(1)},
			map[string]any{"id": "clip-2", "asset": asset, "inMs": float64(1000), "outMs": float64(2500), "volume": float64(1)},
		}},
	}
}

func cloudAgentCutTestClips(cut map[string]any) []map[string]any {
	return creationMaps(cut["cut"].(map[string]any)["clips"])
}

func cloudAgentCutTestClip(t *testing.T, cut map[string]any, id string) map[string]any {
	t.Helper()
	for _, clip := range cloudAgentCutTestClips(cut) {
		if stringValue(clip["id"]) == id {
			return clip
		}
	}
	t.Fatalf("clip %s not found", id)
	return nil
}

func cloudAgentCutTestIDs(cut map[string]any) []string {
	ids := []string{}
	for _, clip := range cloudAgentCutTestClips(cut) {
		ids = append(ids, stringValue(clip["id"]))
	}
	return ids
}

func TestApplyCloudAgentCutActionEdits(t *testing.T) {
	int64p := func(value int64) *int64 { return &value }
	intp := func(value int) *int { return &value }
	floatp := func(value float64) *float64 { return &value }
	stringp := func(value string) *string { return &value }
	assertIDs := func(t *testing.T, cut map[string]any, want ...string) {
		t.Helper()
		got := cloudAgentCutTestIDs(cut)
		if len(got) != len(want) {
			t.Fatalf("clip ids = %v, want %v", got, want)
		}
		for index := range want {
			if got[index] != want[index] {
				t.Fatalf("clip ids = %v, want %v", got, want)
			}
		}
	}
	cases := []struct {
		name    string
		args    cloudAgentCutEditArgs
		wantErr bool
		check   func(t *testing.T, cut map[string]any)
	}{
		{
			name: "trim 成功写入入出点",
			args: cloudAgentCutEditArgs{Action: "trim", ClipID: "clip-1", InMs: int64p(200), OutMs: int64p(800)},
			check: func(t *testing.T, cut map[string]any) {
				clip := cloudAgentCutTestClip(t, cut, "clip-1")
				if clip["inMs"] != float64(200) || clip["outMs"] != float64(800) {
					t.Fatalf("trim 未写入: %#v", clip)
				}
			},
		},
		{name: "trim 拒绝负入点", args: cloudAgentCutEditArgs{Action: "trim", ClipID: "clip-1", InMs: int64p(-1), OutMs: int64p(800)}, wantErr: true},
		{name: "trim 拒绝过短时长", args: cloudAgentCutEditArgs{Action: "trim", ClipID: "clip-1", InMs: int64p(200), OutMs: int64p(299)}, wantErr: true},
		{name: "trim 拒绝超过素材时长", args: cloudAgentCutEditArgs{Action: "trim", ClipID: "clip-1", InMs: int64p(0), OutMs: int64p(6001)}, wantErr: true},
		{
			name: "split 成功拆成两段",
			args: cloudAgentCutEditArgs{Action: "split", ClipID: "clip-2", OffsetMs: int64p(500), NewID: "clip-3"},
			check: func(t *testing.T, cut map[string]any) {
				assertIDs(t, cut, "clip-1", "clip-2", "clip-3")
				left := cloudAgentCutTestClip(t, cut, "clip-2")
				right := cloudAgentCutTestClip(t, cut, "clip-3")
				if left["inMs"] != float64(1000) || left["outMs"] != float64(1500) {
					t.Fatalf("split 左侧范围错误: %#v", left)
				}
				if right["inMs"] != float64(1500) || right["outMs"] != float64(2500) {
					t.Fatalf("split 右侧范围错误: %#v", right)
				}
			},
		},
		{name: "split 拒绝左侧不足最小帧", args: cloudAgentCutEditArgs{Action: "split", ClipID: "clip-2", OffsetMs: int64p(50), NewID: "clip-3"}, wantErr: true},
		{name: "split 拒绝右侧不足最小帧", args: cloudAgentCutEditArgs{Action: "split", ClipID: "clip-2", OffsetMs: int64p(1450), NewID: "clip-3"}, wantErr: true},
		{name: "split 拒绝重复 newId", args: cloudAgentCutEditArgs{Action: "split", ClipID: "clip-2", OffsetMs: int64p(500), NewID: "clip-1"}, wantErr: true},
		{
			name: "move 首片段移到末尾",
			args: cloudAgentCutEditArgs{Action: "move", ClipID: "clip-1", ToIndex: intp(1)},
			check: func(t *testing.T, cut map[string]any) {
				assertIDs(t, cut, "clip-2", "clip-1")
			},
		},
		{
			name: "move 尾片段移到开头",
			args: cloudAgentCutEditArgs{Action: "move", ClipID: "clip-2", ToIndex: intp(0)},
			check: func(t *testing.T, cut map[string]any) {
				assertIDs(t, cut, "clip-2", "clip-1")
			},
		},
		{name: "move 拒绝越界序号", args: cloudAgentCutEditArgs{Action: "move", ClipID: "clip-1", ToIndex: intp(2)}, wantErr: true},
		{
			name: "remove 成功删除片段",
			args: cloudAgentCutEditArgs{Action: "remove", ClipID: "clip-1"},
			check: func(t *testing.T, cut map[string]any) {
				assertIDs(t, cut, "clip-2")
			},
		},
		{name: "remove 拒绝未知片段", args: cloudAgentCutEditArgs{Action: "remove", ClipID: "missing"}, wantErr: true},
		{
			name: "speed 成功写入倍速",
			args: cloudAgentCutEditArgs{Action: "speed", ClipID: "clip-1", Speed: floatp(1.5)},
			check: func(t *testing.T, cut map[string]any) {
				if clip := cloudAgentCutTestClip(t, cut, "clip-1"); clip["speed"] != float64(1.5) {
					t.Fatalf("speed 未写入: %#v", clip)
				}
			},
		},
		{name: "speed 拒绝不支持的档位", args: cloudAgentCutEditArgs{Action: "speed", ClipID: "clip-1", Speed: floatp(1.3)}, wantErr: true},
		{
			name: "volume 成功写入音量",
			args: cloudAgentCutEditArgs{Action: "volume", ClipID: "clip-1", Volume: floatp(0.4)},
			check: func(t *testing.T, cut map[string]any) {
				if clip := cloudAgentCutTestClip(t, cut, "clip-1"); clip["volume"] != float64(0.4) {
					t.Fatalf("volume 未写入: %#v", clip)
				}
			},
		},
		{name: "volume 拒绝越界", args: cloudAgentCutEditArgs{Action: "volume", ClipID: "clip-1", Volume: floatp(1.5)}, wantErr: true},
		{
			name: "caption 成功写入字幕",
			args: cloudAgentCutEditArgs{Action: "caption", ClipID: "clip-1", Text: stringp("新字幕")},
			check: func(t *testing.T, cut map[string]any) {
				if clip := cloudAgentCutTestClip(t, cut, "clip-1"); clip["caption"] != "新字幕" {
					t.Fatalf("caption 未写入: %#v", clip)
				}
			},
		},
		{name: "caption 拒绝缺失 text", args: cloudAgentCutEditArgs{Action: "caption", ClipID: "clip-1"}, wantErr: true},
		{name: "缺少 clipId 被拒绝", args: cloudAgentCutEditArgs{Action: "remove"}, wantErr: true},
		{name: "未知动作被拒绝", args: cloudAgentCutEditArgs{Action: "unknown", ClipID: "clip-1"}, wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cut := cloudAgentCutTestDocument()
			err := applyCloudAgentCutAction(cut, tc.args)
			if tc.wantErr {
				if err == nil {
					t.Fatal("expected an error")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if tc.check != nil {
				tc.check(t, cut)
			}
		})
	}
}

func TestCloudAgentCutBodyRejectsInvalidStructure(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(cut map[string]any)
	}{
		{"缺少版本", func(cut map[string]any) { delete(cut, "version") }},
		{"版本错误", func(cut map[string]any) { cut["version"] = float64(2) }},
		{"缺少素材列表", func(cut map[string]any) { delete(cut, "sources") }},
		{"素材列表不是数组", func(cut map[string]any) { cut["sources"] = "bad" }},
		{"素材列表包含非对象", func(cut map[string]any) { cut["sources"] = []any{"bad"} }},
		{"嵌套时间线不是对象", func(cut map[string]any) { cut["cut"] = "bad" }},
		{"片段列表不是数组", func(cut map[string]any) { cut["cut"].(map[string]any)["clips"] = "bad" }},
		{"片段列表包含非对象", func(cut map[string]any) { cut["cut"].(map[string]any)["clips"] = []any{"bad"} }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cut := cloudAgentCutTestDocument()
			tc.mutate(cut)
			if _, err := cloudAgentCutBody(cut); err == nil {
				t.Fatal("invalid cut document was accepted")
			}
			if err := applyCloudAgentCutAction(cut, cloudAgentCutEditArgs{Action: "remove", ClipID: "clip-1"}); err == nil {
				t.Fatal("invalid cut document reached an action")
			}
		})
	}
}

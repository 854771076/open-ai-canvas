package app

import "testing"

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

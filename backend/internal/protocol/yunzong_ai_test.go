package protocol

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func yunzongAdapter(t *testing.T, id string) Adapter {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "custom-plugins", "yunzong-ai.yingce-plugin"))
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := ParsePluginPackage(data)
	if err != nil {
		t.Fatal(err)
	}
	if pkg.Manifest.Metadata.ID != "yunzong-ai" || len(pkg.Manifest.Contributes.Providers) != 6 {
		t.Fatal("unexpected plugin identity")
	}
	for index, provider := range pkg.Manifest.Contributes.Providers {
		if provider.ID == id {
			adapter, err := loadDeclarativeManifestProvider(pkg.Manifest, index)
			if err != nil {
				t.Fatal(err)
			}
			return adapter
		}
	}
	t.Fatalf("provider %s missing", id)
	return nil
}

func TestYunzongAIRequestContracts(t *testing.T) {
	for _, tc := range []struct{ id, model, capability, path string }{
		{"text", "deepseek-v4-flash", "text", "/v1/chat/completions"},
		{"image", "gpt-image-2", "image", "/apimart/v1/images/generations"},
		{"seedance", "seedance-2.5", "video", "/apimart/v1/videos/generations"},
		{"h3", "minimax-h3-reference-to-video", "video", "/v1/videos"},
		{"krea2", "krea2-normal-v1", "image", "/v1/images/generations"},
		{"suno", "suno", "audio", "/apimart/v1/music/generations"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			adapter := yunzongAdapter(t, "yunzong-ai-"+tc.id)
			req := GenerationRequest{Capability: Capability(tc.capability), Model: tc.model, Prompt: "test", Duration: 5, AspectRatio: "16:9", Resolution: "720p", ImageCount: 1,
				Messages: []Message{{Role: "user", Content: "test"}},
				Images:   []MediaReference{{ID: "reference", URL: "https://cdn.example/ref.png", Role: "reference_image"}},
			}
			if tc.id == "image" {
				req.Resolution = "1k"
			}
			if tc.id == "h3" {
				req.Resolution = "1K"
			}
			if tc.id == "krea2" {
				req.Resolution = "2K"
				req.ImageParameters = map[string]any{"size": "16:9", "imageResolution": "2K", "count": 1}
			}
			created, err := adapter.BuildCreate(context.Background(), RequestContext{Request: req})
			if err != nil {
				t.Fatal(err)
			}
			if created.Method != "POST" || created.Path != tc.path {
				t.Fatalf("create=%+v", created)
			}
			if tc.id != "text" && !created.OriginPath {
				t.Fatal("native media paths must resolve from the gateway origin")
			}
			if tc.id == "text" && bodyValue(t, created, "stream") != false {
				t.Fatal("nonstreaming requests must explicitly disable upstream SSE")
			}
			if tc.capability == "video" {
				rule := adapter.Metadata().VideoReferences
				if rule == nil {
					t.Fatal("video reference mapping missing")
				}
				bound, err := rule.Bind(req, &created)
				if err != nil || bound.Tokens["reference"] != "参考图1" {
					t.Fatalf("reference binding=%v err=%v", bound.Tokens, err)
				}
			}
			body := manifestTestBody(t, created)
			if body["model"] != tc.model {
				t.Fatalf("model=%v", body["model"])
			}
			encoded, _ := json.Marshal(body)
			t.Logf("%s request: %s", tc.id, encoded)
			if tc.id == "seedance" {
				images := body["image_urls"].([]any)
				if images[0] != "https://cdn.example/ref.png" {
					t.Fatal("reference URL lost")
				}
			}
			if tc.id == "suno" && body["version"] != "v6" {
				t.Fatal("Suno version lost")
			}
			if tc.id == "h3" && (created.ContentType != "multipart/form-data" || len(created.Files) != 1 || created.Files[0].Reference.ID != "reference") {
				t.Fatal("RunningHub H3 reference must be uploaded as a file")
			}
			if tc.id == "krea2" && body["images"].([]any)[0] != "https://cdn.example/ref.png" {
				t.Fatal("Krea2 image URL lost")
			}
			if tc.id == "krea2" && body["size"] != nil {
				t.Fatal("Krea2 must use aspect_ratio and resolution without an implicit pixel size")
			}
		})
	}
}

func bodyValue(t *testing.T, spec RequestSpec, key string) any {
	return manifestTestBody(t, spec)[key]
}

func TestYunzongAILegacySeedanceFields(t *testing.T) {
	adapter := yunzongAdapter(t, "yunzong-ai-seedance")
	for _, model := range []string{"seedance-1-0-pro-fast", "seedance-1-0-pro-quality"} {
		spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Capability: CapabilityVideo, Model: model, Prompt: "test", AspectRatio: "16:9", Resolution: "1080p", Duration: 5}})
		if err != nil {
			t.Fatal(err)
		}
		body := manifestTestBody(t, spec)
		if body["aspect_ratio"] != "16:9" {
			t.Fatalf("legacy ratio lost: %v", body)
		}
		for _, key := range []string{"size", "generate_audio", "watermark"} {
			if _, ok := body[key]; ok {
				t.Fatalf("legacy request contains unsupported %s", key)
			}
		}
	}
}

func TestYunzongAIImageExtendedOptions(t *testing.T) {
	adapter := yunzongAdapter(t, "yunzong-ai-image")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Capability: CapabilityImage, Model: "gpt-image-2.6-flare", Prompt: "test", AspectRatio: "21:9", Resolution: "4k", Quality: "xhigh", ImageCount: 4, ImageParameters: map[string]any{"size": "21:9", "imageResolution": "4k", "quality": "xhigh", "count": 4}}})
	if err != nil {
		t.Fatal(err)
	}
	body := manifestTestBody(t, spec)
	if body["size"] != "21:9" || body["resolution"] != "4k" || body["quality"] != "xhigh" || body["n"] != float64(4) {
		t.Fatalf("extended image options lost: %v", body)
	}
}

func TestYunzongAIImageQualitySupport(t *testing.T) {
	adapter := yunzongAdapter(t, "yunzong-ai-image")
	for _, model := range []string{"gpt-image-2", "gpt-image-2-ext", "gpt-image-2.5-ext", "gpt-image-2-official", "gpt-image-2.6-flare"} {
		spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Capability: CapabilityImage, Model: model, Prompt: "test", Quality: "medium"}})
		if err != nil {
			t.Fatal(err)
		}
		body := manifestTestBody(t, spec)
		_, present := body["quality"]
		want := model == "gpt-image-2-official" || model == "gpt-image-2.6-flare"
		if present != want {
			t.Fatalf("%s quality present=%v want=%v", model, present, want)
		}
	}
}

func TestYunzongAIKreaSynchronousResult(t *testing.T) {
	adapter := yunzongAdapter(t, "yunzong-ai-krea2")
	if _, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Capability: CapabilityImage, Model: "krea2-normal-v1", Prompt: "test"}}); err != nil {
		t.Fatal(err)
	}
	result, err := adapter.ParseCreate(context.Background(), []byte(`{"created":123,"data":[{"url":"https://cdn.example/krea.png"}]}`))
	if err != nil || result.Status != StatusSucceeded || result.Result == nil || len(result.Result.Images) != 1 || result.Result.Images[0].URL != "https://cdn.example/krea.png" {
		t.Fatalf("synchronous Krea2 result=%+v err=%v", result, err)
	}
}

func TestYunzongAITaskLifecycle(t *testing.T) {
	for _, tc := range []struct{ id, kind, resultField string }{
		{"image", "image", "images"}, {"krea2", "image", "images"}, {"seedance", "video", "videos"}, {"h3", "video", "videos"}, {"suno", "audio", "audios"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			adapter := yunzongAdapter(t, "yunzong-ai-"+tc.id)
			for _, envelope := range []string{`{"code":200,"data":[{"status":"submitted","task_id":"task_public"}]}`, `{"code":200,"data":{"id":"task_public","status":"pending"}}`, `{"id":"task_public","status":"queued"}`} {
				created, err := adapter.ParseCreate(context.Background(), []byte(envelope))
				if err != nil || created.TaskID != "task_public" {
					t.Fatalf("create=%+v err=%v", created, err)
				}
			}
			poll := PollContext{TaskID: "task_public"}
			spec, err := adapter.BuildPoll(context.Background(), poll)
			if err != nil || spec.Path != "/v1/tasks/task_public" {
				t.Fatalf("poll=%+v err=%v", spec, err)
			}
			failed, err := adapter.ParsePoll(context.Background(), poll, []byte(`{"status":"FAILURE","fail_reason":"vendor failed"}`))
			if err != nil || failed.Status != StatusFailed || failed.Message != "vendor failed" {
				t.Fatalf("failed=%+v err=%v", failed, err)
			}
			response := `{"status":"SUCCESS","artifacts":[{"type":"` + tc.kind + `","content_url":"https://cdn.example/output","mime_type":"application/octet-stream"},{"type":"image","content_url":"https://cdn.example/cover"}]}`
			if tc.kind == "image" {
				response = `{"status":"SUCCESS","artifacts":[{"type":"image","content_url":"https://cdn.example/output"}]}`
			}
			result, err := adapter.ParsePoll(context.Background(), poll, []byte(response))
			if err != nil || result.Status != StatusSucceeded || result.Result == nil {
				t.Fatalf("result=%+v err=%v", result, err)
			}
			var media []MediaReference
			switch tc.kind {
			case "image":
				media = result.Result.Images
			case "video":
				media = result.Result.Videos
			case "audio":
				media = result.Result.Audios
			}
			if len(media) != 1 || media[0].URL != "https://cdn.example/output" || !media[0].Ephemeral {
				t.Fatalf("media=%+v", media)
			}
		})
	}
}

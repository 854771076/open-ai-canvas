package app

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/platform"
)

func TestYunzongAIKreaAdminCall(t *testing.T) {
	allowLoopbackProviderTest(t)
	t.Setenv("REDIS_URL", "")
	service, db := newMediaRecoveryTestService(t)
	var err error
	service.coordinator, err = platform.NewCoordinator("sqlite")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", filepath.Join("..", "..", "..", "custom-plugins"))
	service.pluginRuntime, err = newPluginRuntime(service.dataDir)
	if err != nil {
		t.Fatal(err)
	}
	var upstream *httptest.Server
	upstream = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/output.png" {
			w.Header().Set("Content-Type", "image/png")
			data, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1UAAAAASUVORK5CYII=")
			_, _ = w.Write(data)
			return
		}
		if r.URL.Path != "/v1/images/generations" {
			t.Errorf("path=%s", r.URL.Path)
		}
		var req map[string]any
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": []any{map[string]any{"url": upstream.URL + "/output.png"}}})
	}))
	defer upstream.Close()
	channel := model.ModelChannel{ID: "yunzong-test", Scope: model.ChannelScopeSystem, Enabled: true, BaseURL: upstream.URL, APIKey: "fixture"}
	if err := db.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	req := ChannelModelRequest{ModelKey: "krea2-normal-v1", ProviderModelKey: "krea2-normal-v1", Protocol: "yunzong-ai-krea2", Capability: "image"}
	req.CapabilityConfig = DefaultModelCapabilityConfigForModel(req.Protocol, req.ModelKey)
	if _, err := service.TestAdminChannelModel(t.Context(), &model.User{ID: "admin", Role: model.UserRoleAdmin}, channel.ID, req); err != nil {
		for cause := err; cause != nil; cause = errors.Unwrap(cause) {
			t.Logf("cause: %T %v", cause, cause)
		}
		t.Fatal(err)
	}
}

func TestYunzongAIKreaCapabilities(t *testing.T) {
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", filepath.Join("..", "..", "..", "custom-plugins"))
	runtime, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	registry := runtime.registry
	var cfg ModelCapabilityConfig
	if err := json.Unmarshal([]byte(`{"version":1,"image":{"parameters":[{"name":"size","type":"string","binding":"aspectRatio","encoding":"ratio","values":["1:1","16:9","9:16","4:3","3:4","3:2","2:3"],"default":"1:1"},{"name":"imageResolution","type":"string","binding":"resolution","values":["1K","2K"],"default":"2K"},{"name":"count","type":"integer","binding":"imageCount","min":1,"max":1,"default":1}],"references":{"maxImages":3,"maxImageBytes":20971520,"promptMaxChars":4000},"size":{"parameter":"size","values":["1:1","16:9","9:16","4:3","3:4","3:2","2:3"],"default":"1:1"},"resolution":{"supported":true,"values":["1K","2K"],"default":"2K"},"quality":{"supported":false},"maxOutputs":1}}`), &cfg); err != nil {
		t.Fatal(err)
	}
	profile, err := NormalizeModelCapabilityConfigForModel("image", "yunzong-ai-krea2", "krea2-normal-v1", &cfg, registry)
	if err != nil {
		t.Fatal(err)
	}
	config := providerConfig{InterfaceType: "yunzong-ai-krea2", Size: profile.Image.Size.Default, ImageParameters: imageParameterDefaults(profile.Image.Parameters), ImageResolution: profile.Image.Resolution.Default}
	if err := applyImageParameterValues(&config, profile.Image); err != nil {
		t.Fatal(err)
	}
}

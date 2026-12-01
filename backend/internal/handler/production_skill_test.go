package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"yingce/backend/internal/service"
)

func TestProductionSkillPublicRoutes(t *testing.T) {
	r := gin.New()
	RegisterProductionSkillRoutes(r.Group("/api"))
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/production/skill/latest", nil))
	var envelope struct {
		Code int                             `json:"code"`
		Data service.ProductionSkillManifest `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || envelope.Code != 0 || envelope.Data.Name != "pixelshort-production" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("invalid latest: %s", w.Body)
	}
	for _, path := range []string{envelope.Data.InstallerURL, envelope.Data.DownloadURL} {
		w = httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != 200 || w.Body.Len() == 0 {
			t.Fatalf("public download failed: %s", path)
		}
	}
	w = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, envelope.Data.DownloadURL, nil)
	req.Header.Set("If-None-Match", "\""+envelope.Data.SHA256+"\"")
	r.ServeHTTP(w, req)
	if w.Code != 304 {
		t.Fatalf("expected immutable etag, got %d", w.Code)
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/production/skill/releases/missing.zip", nil))
	if w.Code != 404 {
		t.Fatalf("unknown release returned %d", w.Code)
	}
}

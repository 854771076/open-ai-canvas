package assets

import "testing"

func TestCollectDirectorPanoramaFromInactiveScenes(t *testing.T) {
	raw := `{"previsScenes":[{"directorDocument":{"scenes":[{"state":{"lighting":{"panorama":{"canvasResourceId":"formal-panorama"}}}}]}}]}`
	refs, err := CollectDocumentResourceReferences(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(refs) != 1 || refs[0].ResourceID != "formal-panorama" {
		t.Fatalf("必须保护非活动戏段的全景引用：%#v", refs)
	}
}

func TestCollectDirectorModelReferencesOutsideActiveScene(t *testing.T) {
	// 原生资源目录可由未激活镜头使用，不能仅扫描当前画布投影中的 objects。
	raw := `{"previsScenes":[{"directorDocument":{"resources":[{"id":"canvas-model:formal-model","canvasResourceId":"formal-model"}],"scenes":[{"state":{"entities":[{"external":{"resourceId":"canvas-model:formal-model"}}]}}]}}]}`
	refs, err := CollectDocumentResourceReferences(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(refs) != 1 || refs[0].ResourceID != "formal-model" || refs[0].ReferenceType != "canvasResourceId" || refs[0].NodeID != "" {
		t.Fatalf("原生模型资源身份与路径不正确：%#v", refs)
	}
	matched := DocumentReferencedIDs(raw, map[string]struct{}{"formal-model": {}})
	if _, ok := matched["formal-model"]; !ok {
		t.Fatal("清理与删除流程必须保留原生工程使用的正式模型")
	}
}

func TestCollectDocumentResourceReferencesIncludesNestedVideoPreview(t *testing.T) {
	raw := `{"nodes":[{"id":"node-video","metadata":{"videoPreview":{"storageKey":"resource:poster-1","source":{"id":"nested-not-node","url":"/api/resources/poster-2/file"}}}}]}`
	refs, err := CollectDocumentResourceReferences(raw)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]DocumentResourceReference{}
	for _, ref := range refs {
		got[ref.ResourceID] = ref
	}
	if ref := got["poster-1"]; ref.Path != "nodes[node-video].metadata.videoPreview.storageKey" || ref.NodeID != "node-video" || ref.ReferenceType != "storageKey" {
		t.Fatalf("nested storageKey reference = %#v", ref)
	}
	if ref := got["poster-2"]; ref.Path != "nodes[node-video].metadata.videoPreview.source.url" || ref.NodeID != "node-video" {
		t.Fatalf("nested URL reference = %#v", ref)
	}
}

func TestCollectDocumentResourceReferencesUsesExplicitFieldsOnly(t *testing.T) {
	raw := `{"nodes":[{"id":"node-1","metadata":{"label":"resource:not-a-reference","videoPreview":{"resourceId":"poster-3"}}}],"log":"/api/resources/log-1/file"}`
	refs, err := CollectDocumentResourceReferences(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(refs) != 1 || refs[0].ResourceID != "poster-3" || refs[0].NodeID != "node-1" || refs[0].ReferenceType != "resourceId" {
		t.Fatalf("references = %#v", refs)
	}
}

func TestCollectDocumentResourceReferencesReportsInvalidJSON(t *testing.T) {
	if _, err := CollectDocumentResourceReferences(`{"nodes":`); err == nil {
		t.Fatal("expected malformed document to be rejected")
	}
}

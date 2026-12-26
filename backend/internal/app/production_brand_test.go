package app

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestProductionGuidesAndPackageUseConfiguredBrand(t *testing.T) {
	const brand = "云踪"
	for _, guide := range ProductionSkillGuidesForBrand(brand) {
		combined := guide.Title + "\n" + guide.Description + "\n" + guide.Content
		if !strings.Contains(combined, brand) || strings.Contains(combined, "影策") || strings.Contains(combined, "{{siteName}}") {
			t.Fatalf("guide %s did not render configured brand: title=%q", guide.ID, guide.Title)
		}
	}
	instructions := ProductionMCPInstructionsForBrand(brand)
	if !strings.HasPrefix(instructions, brand) || strings.Contains(instructions, "影策") || strings.Contains(instructions, "{{siteName}}") {
		t.Fatalf("MCP instructions did not render configured brand: %q", instructions)
	}
	manifest, data, err := ProductionSkillPackageForBrand(brand)
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, file := range z.File {
		if !strings.HasSuffix(file.Name, ".md") {
			continue
		}
		reader, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		var content bytes.Buffer
		_, copyErr := content.ReadFrom(reader)
		_ = reader.Close()
		if copyErr != nil {
			t.Fatal(copyErr)
		}
		text := content.String()
		if strings.Contains(text, brand) {
			found = true
		}
		if strings.Contains(text, "影策") || strings.Contains(text, "{{siteName}}") {
			t.Fatalf("packaged file %s kept old brand or unresolved token", file.Name)
		}
	}
	if !found || manifest.SHA256 == "" || manifest.Size != len(data) {
		t.Fatalf("branded package is incomplete: %+v", manifest)
	}
}

package app

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"fmt"
	"strings"
	"testing"
)

func TestProductionSkillPackageIntegrity(t *testing.T) {
	m, data, err := ProductionSkillPackage()
	if err != nil {
		t.Fatal(err)
	}
	if m.Name != "pixelshort-production" || m.APIVersion != 1 || m.MinAPIVersion != 1 || m.MaxAPIVersion != 1 || m.Size != len(data) || m.SHA256 != fmt.Sprintf("%x", sha256.Sum256(data)) || m.Version != m.SHA256[:16] {
		t.Fatalf("invalid manifest: %+v", m)
	}
	installer, err := ProductionSkillInstaller()
	if err != nil {
		t.Fatal(err)
	}
	if m.InstallerSize != len(installer) || m.InstallerSHA256 != fmt.Sprintf("%x", sha256.Sum256(installer)) {
		t.Fatal("installer mismatch")
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	if len(z.File) < 3 {
		t.Fatal("missing contract")
	}
	files := map[string][]byte{}
	for _, f := range z.File {
		if !strings.HasPrefix(f.Name, "pixelshort-production/") || strings.Contains(f.Name, "..") || strings.Contains(f.Name, "test_") || !f.Mode().IsRegular() {
			t.Fatalf("unsafe package member %s", f.Name)
		}
		reader, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		var content bytes.Buffer
		_, copyErr := content.ReadFrom(reader)
		_ = reader.Close()
		if copyErr != nil {
			t.Fatal(copyErr)
		}
		files[f.Name] = content.Bytes()
	}
	guides := ProductionSkillGuides()
	if len(guides) != 3 {
		t.Fatalf("expected three production guides, got %d", len(guides))
	}
	for _, guide := range guides {
		name := "pixelshort-production/guides/" + guide.ID + "/SKILL.md"
		if string(files[name]) != guide.Content || guide.Content == "" || guide.PromptName == "" || guide.URI == "" {
			t.Fatalf("production package is missing canonical guide %s", name)
		}
	}
	data[0] ^= 1
	_, again, _ := ProductionSkillPackage()
	if fmt.Sprintf("%x", sha256.Sum256(again)) != m.SHA256 {
		t.Fatal("caller mutated cached release")
	}
}

func TestProductionInstallInstructions(t *testing.T) {
	for _, site := range []string{"", "http://public.example", "https://example.com/path", "https://name:secret@example.com", "https://example.com?token=x"} {
		if ProductionInstallInstructions(site) != "" {
			t.Fatalf("accepted invalid public site %q", site)
		}
	}
	for _, site := range []string{"https://example.com", "http://127.0.0.1:8080"} {
		text := ProductionInstallInstructions(site)
		if !strings.Contains(text, site+"/api/production/mcp") || !strings.Contains(text, "OAuth") || strings.Contains(text, "admin-assistant") {
			t.Fatalf("incorrect production instructions: %s", text)
		}
	}
}

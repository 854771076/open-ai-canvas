package app

import (
	"encoding/json"
	"errors"
	"testing"

	"yingce/backend/internal/model"
)

func TestProductionFreezeCoversUpstreamManualWrites(t *testing.T) {
	for _, status := range []string{"running", "paused", "completed", "cancelled", "failed"} {
		t.Run(status, func(t *testing.T) {
			svc, fake := newDramaTestService(t)
			project := createTestDrama(t, svc, DramaReviewAuto).Project.ID
			row, err := svc.repo.DramaProduction(project)
			if err != nil {
				t.Fatal(err)
			}
			settings := parseDramaSettings(row.SettingsJSON)
			settings.AutomaticFinal = true
			data, err := json.Marshal(settings)
			if err != nil {
				t.Fatal(err)
			}
			if err := fake.db.Model(&model.DramaProduction{}).Where("project_id = ?", project).Update("settings_json", string(data)).Error; err != nil {
				t.Fatal(err)
			}
			if err := fake.db.Create(&model.ProductionRun{ID: newID(), UserID: "usr-drama", ProjectID: project, PreviewID: newID(), RequestKey: newID(), Status: status}).Error; err != nil {
				t.Fatal(err)
			}
			operations := map[string]func() error{
				"rewrite": func() error {
					_, err := svc.RewriteDramaEpisode("usr-drama", project, "missing", RewriteDramaEpisodeRequest{})
					return err
				},
				"prompts": func() error {
					_, err := svc.RequestDramaSegmentPrompts("usr-drama", project, "missing", GenerateDramaSegmentsRequest{})
					return err
				},
				"chapters": func() error {
					_, err := svc.ProduceDramaChapters("usr-drama", project, ProduceDramaChaptersRequest{})
					return err
				},
				"final": func() error {
					_, err := svc.SaveDramaFinal("usr-drama", project, "missing", SaveDramaFinalRequest{})
					return err
				},
				"delete":      func() error { _, err := svc.ScheduleDramaShotDeletion("usr-drama", project, "missing"); return err },
				"undo-delete": func() error { return svc.UndoDramaShotDeletion("usr-drama", project, "missing") },
				"first-shot":  func() error { _, err := svc.InsertFirstDramaShot("usr-drama", project, "missing"); return err },
			}
			for name, call := range operations {
				err := call()
				var appErr *AppError
				frozen := errors.As(err, &appErr) && appErr.Reason == "production_frozen"
				if frozen != (status == "running" || status == "paused") {
					t.Errorf("%s status=%s err=%v", name, status, err)
				}
			}
		})
	}
}

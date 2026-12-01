package database

import (
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func migrateProduction(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.ProductionCredential{}, &model.ProductionPreview{}, &model.ProductionRun{}, &model.ProductionAttempt{}, &model.ProductionInput{}, &model.ProductionEvent{}); err != nil {
		return err
	}
	if tx.Dialector.Name() == "postgres" {
		for _, table := range []string{"production_credentials", "production_previews", "production_runs", "production_attempts", "production_inputs", "production_events"} {
			if err := tx.Exec(`ALTER TABLE "` + table + `" ENABLE ROW LEVEL SECURITY`).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func migrateProductionCommands(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.ProductionCommand{}); err != nil {
		return err
	}
	if tx.Dialector.Name() == "postgres" {
		return tx.Exec(`ALTER TABLE production_commands ENABLE ROW LEVEL SECURITY`).Error
	}
	return nil
}

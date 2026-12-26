package database

import (
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func migrateProduction(tx *gorm.DB) error {
	for _, column := range []struct {
		entity any
		field  string
	}{
		{&model.DramaEpisode{}, "RewriteReviewRequired"},
		{&model.DramaJob{}, "RunWhilePaused"},
		{&model.DramaSegment{}, "VideoContentDurationMs"},
	} {
		// 历史升级可能只初始化部分业务表；增量迁移不为缺失的旧业务表直接加列。
		if tx.Migrator().HasTable(column.entity) && !tx.Migrator().HasColumn(column.entity, column.field) {
			if err := tx.Migrator().AddColumn(column.entity, column.field); err != nil {
				return err
			}
		}
	}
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

func migrateProductionOAuth(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.ProductionCredential{}, &model.ProductionOAuthClient{}, &model.ProductionOAuthCode{}, &model.ProductionOAuthSession{}, &model.ProductionOAuthRefreshUse{}, &model.ClientMCPWorkspaceGrant{}, &model.ClientMCPCall{}, &model.ClientMCPMediaPreview{}); err != nil {
		return err
	}
	if tx.Dialector.Name() == "postgres" {
		for _, table := range []string{"production_oauth_clients", "production_oauth_codes", "production_oauth_sessions", "production_oauth_refresh_uses", "client_mcp_workspace_grants", "client_mcp_calls", "client_mcp_media_previews"} {
			if err := tx.Exec(`ALTER TABLE "` + table + `" ENABLE ROW LEVEL SECURITY`).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func migrateClientMCPMediaSource(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.ClientMCPMediaSource{}); err != nil {
		return err
	}
	if tx.Dialector.Name() == "postgres" {
		return tx.Exec(`ALTER TABLE client_mcp_media_sources ENABLE ROW LEVEL SECURITY`).Error
	}
	return nil
}

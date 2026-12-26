package app

import (
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// 运行、审批和账单始终使用真实成员 ID；这里只解析共享画布的内容归属。
func cloudAgentCanvas(repo *repository.Repository, userID, canvasID string) (*model.CanvasProject, error) {
	return cloudAgentCanvasAccess(repo, userID, canvasID, false)
}

func cloudAgentCanvasMetadata(repo *repository.Repository, userID, canvasID string) (*model.CanvasProject, error) {
	return cloudAgentCanvasAccess(repo, userID, canvasID, true)
}

func cloudAgentCanvasAccess(repo *repository.Repository, userID, canvasID string, metadataOnly bool) (*model.CanvasProject, error) {
	canvas, err := repo.CanvasProjectForAgent(userID, canvasID, metadataOnly)
	if err != nil {
		return nil, err
	}
	if _, team := model.TeamIDFromContentKey(canvas.UserID); team {
		if err := (&Service{repo: repo}).RequireFeature(FeatureTeams); err != nil {
			return nil, err
		}
	}
	return canvas, nil
}

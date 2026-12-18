package app

import (
	"context"

	"yingce/backend/internal/model"
)

// 共享任务可由成员查看；会改变执行或触发模型请求的操作仅允许原发起人。
func (s *Service) TeamWorkspaceTaskAction(ctx context.Context, actorID, teamID, taskID, action string) (any, error) {
	if err := s.RequireFeature(FeatureTeams); err != nil {
		return nil, err
	}
	if _, err := s.requireTeamMember(actorID, teamID, false); err != nil {
		return nil, err
	}
	owner := model.TeamContentKey(teamID)
	task, err := s.repo.TaskForUser(owner, taskID)
	if err != nil {
		return nil, teamNotFound(err)
	}
	payer, err := s.taskModelActor(task)
	if err != nil {
		return nil, err
	}
	if payer != actorID {
		return nil, Forbidden("仅原发起成员可以操作此生成任务")
	}
	switch action {
	case "retry":
		if err := s.authorizeQueuedTeamTask(task, teamID); err != nil {
			return nil, err
		}
		return s.taskLifecycle().retryTask(owner, taskID)
	case "cancel":
		return s.taskLifecycle().cancelTaskWithIntent(ctx, owner, taskID, model.TaskCancellationIntent{Source: model.TaskCancellationUserRequest, ActorID: actorID})
	case "recover-media":
		return s.RecoverTaskMedia(owner, taskID)
	case "query-provider":
		return s.QueryFailedVideoTask(ctx, owner, taskID)
	default:
		return nil, BadAuthRequest("不支持的任务操作")
	}
}

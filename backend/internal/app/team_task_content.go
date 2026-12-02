package app

import (
	"encoding/json"
	"errors"
	"strings"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// workspace 只由任务创建入口写入；内容归属不能随 Agent 的个人会话身份漂移。
func taskContentOwner(task *model.Task) (string, error) {
	if task == nil || strings.TrimSpace(task.UserID) == "" {
		return "", errors.New("任务缺少内容归属")
	}
	var input map[string]json.RawMessage
	if strings.TrimSpace(task.InputJSON) == "" {
		return task.UserID, nil
	}
	if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
		return "", err
	}
	raw, exists := input["workspace"]
	if !exists {
		return task.UserID, nil
	}
	var workspace struct {
		ActorID       string `json:"actorId"`
		TeamID        string `json:"teamId"`
		MembershipID  string `json:"membershipId"`
		BillingSource string `json:"billingSource"`
	}
	if json.Unmarshal(raw, &workspace) != nil || strings.TrimSpace(workspace.ActorID) == "" || strings.TrimSpace(workspace.TeamID) == "" || strings.TrimSpace(workspace.MembershipID) == "" || workspace.BillingSource != teamBillingSource {
		return "", errors.New("任务团队归属无效")
	}
	owner := model.TeamContentKey(workspace.TeamID)
	if task.UserID != workspace.ActorID && task.UserID != owner {
		return "", errors.New("任务身份与团队归属不一致")
	}
	return owner, nil
}

// Agent 可以读取个人临时帧和当前仍有成员资格的团队资源；不扩展普通资源接口或公开访问。
func cloudAgentResource(repo *repository.Repository, actorID, resourceID string) (*model.Resource, error) {
	resource, err := repo.Resource(resourceID)
	if err != nil {
		return nil, err
	}
	if resource.UserID == actorID {
		return resource, nil
	}
	teamID, team := model.TeamIDFromContentKey(resource.UserID)
	if !team {
		return nil, NotFound("资源不存在或不可访问")
	}
	if _, err := teamMemberAccess(repo, actorID, teamID, false); err != nil {
		return nil, err
	}
	return resource, nil
}

// 历史任务恢复只核对创建时固定的付款身份，不因成员离队或账号策略变化转移账单。
func validateTaskBillingIdentity(task *model.Task, order *model.BillingOrder) error {
	w, err := decodeTeamTaskContext(task)
	if err != nil {
		return err
	}
	matched := order.TaskID == task.ID && order.UserID == task.UserID && order.TeamID == "" && order.MembershipID == ""
	if w != nil {
		matched = order.TaskID == task.ID && w.BillingSource == teamBillingSource && order.UserID == w.ActorID && order.TeamID == w.TeamID && order.MembershipID == w.MembershipID && order.BillingAccountID == model.TeamMemberCreditAccountID(w.MembershipID)
	}
	if task.BillingOrderID != order.ID || !matched {
		return BadAuthRequest("任务与计费订单归属不一致")
	}
	return nil
}

// 继承仅在已授权画布内解析来源；不扩大任务列表或个人会话 API 的读取范围。
func cloudAgentCanvasMediaTask(repo *repository.Repository, actorID string, canvas *model.CanvasProject, taskID string) (*model.Task, error) {
	task, err := repo.Task(taskID)
	if err != nil {
		return nil, err
	}
	owner, err := taskContentOwner(task)
	if err != nil || task.ProjectID != canvas.ID || owner != canvas.UserID {
		return nil, gorm.ErrRecordNotFound
	}
	if _, team := model.TeamIDFromContentKey(canvas.UserID); !team && task.UserID != actorID {
		return nil, gorm.ErrRecordNotFound
	}
	return task, nil
}

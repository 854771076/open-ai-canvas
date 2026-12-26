package app

import (
	"testing"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func TestCloudAgentAutoDramaWriteCommitsWithoutApproval(t *testing.T) {
	s, _, page := cloudAgentDramaPageFixture(t)
	root, err := s.CreateCloudAgentRun("user", cloudAgentDramaPageRequest(page, "page-auto-full-access", "auto"), "")
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.repo.CloudAgent("user", root.ID)
	if err != nil {
		t.Fatal(err)
	}
	state, err := cloudAgentDecode(run)
	if err != nil {
		t.Fatal(err)
	}
	state.ActiveTaskID = ""
	state.Calls = []cloudAgentCall{cloudAgentStoryboardCall(t, agenttool.DramaShotUpdate, "runtime-auto-shot", map[string]any{"expectedRevision": 7, "fields": map[string]any{"dialogue": "auto-direct"}})}
	state.CallIndex = 0
	if err := s.repo.MutateCloudAgent("user", run.ID, run.Revision, func(current *model.CloudAgentExecution, _ *repository.Repository) error {
		current.Status = "running"
		return cloudAgentSave(current, &state)
	}); err != nil {
		t.Fatal(err)
	}
	run, err = s.repo.CloudAgent("user", root.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.advanceCloudAgentTool(run, &state); err != nil {
		t.Fatal(err)
	}
	run, err = s.repo.CloudAgent("user", root.ID)
	if err != nil {
		t.Fatal(err)
	}
	state, err = cloudAgentDecode(run)
	if err != nil {
		t.Fatal(err)
	}
	shot, err := s.repo.DramaShot(page.ProjectID, page.ShotID)
	if err != nil {
		t.Fatal(err)
	}
	if shot.Dialogue != "auto-direct" || state.Approval != nil || run.Status == "waiting_approval" {
		t.Fatalf("auto mode did not commit the drama write directly: status=%s approval=%+v dialogue=%q", run.Status, state.Approval, shot.Dialogue)
	}
}

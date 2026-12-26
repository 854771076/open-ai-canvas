package skills

import (
	"context"
	"strings"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// Service 是技能域入口。组合根注入仓库、数据目录和后台循环，禁止 import internal/service。
type Service struct {
	repo          *repository.Repository
	dataDir       string
	runWorkerLoop func(func(context.Context)) bool
	brandName     func() string
}

// SetBrandNameResolver lets the composition root provide the current configured
// site brand without making the skills domain import the app package.
func (s *Service) SetBrandNameResolver(resolver func() string) {
	if s == nil {
		return
	}
	s.brandName = resolver
}

func (s *Service) siteBrandName() string {
	if s != nil && s.brandName != nil {
		if brand := strings.TrimSpace(s.brandName()); brand != "" {
			return brand
		}
	}
	return model.DefaultBuiltinSkillBrand
}

func New(repo *repository.Repository, dataDir string, runWorkerLoop func(func(context.Context)) bool) *Service {
	if runWorkerLoop == nil {
		runWorkerLoop = func(func(context.Context)) bool { return false }
	}
	return &Service{repo: repo, dataDir: dataDir, runWorkerLoop: runWorkerLoop}
}

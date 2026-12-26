package app

// ProductionBrandName returns the configured website brand for first-party
// production guides and MCP onboarding copy.
func (s *Service) ProductionBrandName() string {
	if s == nil || s.repo == nil {
		return ""
	}
	return s.appearanceBrandName()
}

func (s *Service) ProductionSkillPackage() (ProductionSkillManifest, []byte, error) {
	return ProductionSkillPackageForBrand(s.ProductionBrandName())
}

func (s *Service) ProductionSkillGuides() []ProductionGuide {
	return ProductionSkillGuidesForBrand(s.ProductionBrandName())
}

func (s *Service) ProductionMCPInstructions() string {
	return ProductionMCPInstructionsForBrand(s.ProductionBrandName())
}

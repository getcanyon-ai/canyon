package policy

import (
	"strings"
	"testing"
)

// A tool's rule has one name wherever it shows (#271): each tool Canyon ships is named as ToolRuleName names it, the name
// an added grype gets too, and a tool an admin imports keeps its own id, whose spelling Canyon can't know.
func TestEachToolRuleIsNamedForItsTool(t *testing.T) {
	for _, r := range canonical {
		if tool, ok := strings.CutPrefix(r.ID, "sarif."); ok && r.Name != ToolRuleName(tool) {
			t.Errorf("%s is named %q, ToolRuleName says %q", r.ID, r.Name, ToolRuleName(tool))
		}
	}
	for tool, want := range map[string]string{"trivy": "Trivy's findings", "grype": "Grype's findings", "eslint": "ESLint's findings", "gitleaks": "Gitleaks' findings", "semgrep": "Findings from semgrep"} {
		if got := ToolRuleName(tool); got != want {
			t.Errorf("ToolRuleName(%q) = %q, want %q", tool, got, want)
		}
	}
}

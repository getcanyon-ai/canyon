package policy

import (
	"reflect"
	"testing"
)

// What Guardrails › Rules shows beside a rule's state (contracts/routes.md, the policies row; 2026-12-02): the risk it
// shares with another, and the tools whose results it reads, from the policy table and the producers, never guessed
// from a name. A rule Canyon decides from its own state, and a custom rule, read no tool.
func TestEachRuleSaysItsSharedRiskAndWhereItsFindingsComeFrom(t *testing.T) {
	for _, c := range []struct {
		rule, risk string
		sources    []string
	}{
		{"secrets.client-bundle", "secrets", []string{"gitleaks"}},
		{"sarif.gitleaks", "secrets", []string{"gitleaks"}},
		{"sql.string-concat", "sql", []string{"opengrep"}},
		{"ai.sql-string-concat", "sql", []string{"ai"}},
		{"code.injection", "injection", []string{"opengrep", "eslint"}},
		{"ai.code-injection", "injection", []string{"ai"}},
		{"iac.misconfig", "iac", []string{"checkov", "trivy"}},
		{"sarif.checkov", "iac", []string{"checkov"}},
		{"deps.known-vuln", "", []string{"trivy"}},
		{"auth.unauthenticated-route", "", []string{"ai"}},
		{"sarif.semgrep", "", []string{"semgrep"}},
		{"prod.clean-gate", "", nil},
		{"design.org-system", "", nil},
		{"custom.no-lodash", "", nil},
	} {
		if risk, sources := Risk(c.rule), Sources(c.rule); risk != c.risk || !reflect.DeepEqual(sources, c.sources) {
			t.Errorf("%s: risk %q sources %v, want %q %v", c.rule, risk, sources, c.risk, c.sources)
		}
	}
}

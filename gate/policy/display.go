package policy

import (
	"slices"
	"strings"
)

// What Guardrails › Rules shows of a rule beside its state, and nothing else reads (contracts/routes.md, the policies
// row; 2026-12-02): the risk it shares with another rule, which the screen draws as one row, and the tools whose results
// it reads. Neither is in the snapshot, moves its hash or is read by the review.

// risks are the shipped rules that share a risk with another.
var risks = map[string]string{
	"secrets.client-bundle": "secrets", "sarif.gitleaks": "secrets",
	"sql.string-concat": "sql", "ai.sql-string-concat": "sql",
	"code.injection": "injection", "ai.code-injection": "injection",
	"iac.misconfig": "iac", "sarif.checkov": "iac",
}

// Risk is the risk rule shares with another, "" for none.
func Risk(rule string) string { return risks[rule] }

// Sources are the tools whose results rule reads: a sarif rule's own tool; else the policy table's tools for it, in its
// order; else "ai" for a shipped rule Canyon's AI review decides. nil for a rule Canyon decides from its own state, and
// for a custom rule.
func Sources(rule string) []string {
	if tool, ok := strings.CutPrefix(rule, "sarif."); ok {
		return []string{tool}
	}
	var out []string
	for _, m := range Table {
		if m.Policy == rule && !slices.Contains(out, m.Tool) {
			out = append(out, m.Tool)
		}
	}
	if out != nil {
		return out
	}
	if slices.ContainsFunc(canonical, func(c Rule) bool { return c.ID == rule && c.Producer == LLMReview }) {
		return []string{"ai"}
	}
	return nil
}

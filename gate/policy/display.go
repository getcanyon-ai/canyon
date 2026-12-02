package policy

// Risk and Sources are what Guardrails › Rules shows beside a rule's state (contracts/routes.md, the policies row):
// declared ahead of their map (#397).
func Risk(string) string { return "" }

// Sources are declared ahead of the table's read (#397).
func Sources(string) []string { return nil }

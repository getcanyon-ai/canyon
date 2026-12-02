package main

import (
	"slices"
	"testing"
	"time"
)

// The app's status is the table's first line that matches (contracts/routes.md, *The app's status*): a need ranked 1 to 8
// decides it, the receipt's two and the needs ranked 9 to 11 never do; then the environments, then the stage; a row no
// line matches reads unchecked_env, never one that reads as running.
func TestTheAppsStatusIsTheTablesFirstMatch(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	base := needFacts{id: "app", team: true, stage: "passed", gateState: "clean", runs: map[string]string{}, seen: map[string]bool{}, pending: map[string]bool{}}
	with := func(edit func(*needFacts)) needFacts {
		f := base
		f.runs, f.seen, f.pending = map[string]string{}, map[string]bool{}, map[string]bool{}
		edit(&f)
		return f
	}
	canyon := func(env string) func(*needFacts) { return func(f *needFacts) { f.runs[env] = "canyon" } }
	for _, c := range []struct {
		name   string
		f      needFacts
		needs  []need
		states map[string]string
		state  string
		env    string
	}{
		{"a held production over everything", base, []need{newNeed("held", prodNeedEnv, &at, true, nil), newNeed("secret", nil, nil, true, nil)}, nil, "held", "prod"},
		{"production down", base, []need{newNeed("down", prodNeedEnv, &at, true, nil)}, nil, "down", "prod"},
		{"a call no allowlist lets through in production", base, []need{newNeed("refused_code", prodNeedEnv, &at, true, nil)}, nil, "refused", "prod"},
		{"a secret", base, []need{newNeed("secret", nil, nil, true, nil)}, nil, "blocked", ""},
		{"a patch waiting", base, []need{newNeed("patch", prodNeedEnv, &at, true, nil)}, nil, "waiting", ""},
		{"a version that failed", base, []need{newNeed("failed", nil, &at, true, nil)}, nil, "didnt_deploy", ""},
		{"preview refusing", base, []need{newNeed("refused", previewNeedEnv, &at, true, nil)}, nil, "preview_trouble", "preview"},
		{"the receipt's blocked_prod decides nothing", with(canyon("preview")), []need{newNeed("blocked_prod", prodNeedEnv, nil, true, nil)}, map[string]string{"preview": "running"}, "in_preview", ""},
		{"a need ranked 9 to 11 decides nothing", base, []need{newNeed("unowned", nil, nil, true, nil)}, nil, "checked", ""},
		{"an environment Canyon couldn't check", with(canyon("prod")), nil, map[string]string{"prod": "unknown"}, "unchecked_env", ""},
		{"production starting", with(canyon("prod")), nil, map[string]string{"prod": "starting"}, "live", ""},
		{"production the org runs, checked in", with(func(f *needFacts) { f.runs["prod"], f.seen["prod"] = "org", true }), nil, nil, "live", ""},
		{"production the org runs, a release open", with(func(f *needFacts) {
			f.runs["prod"], f.seen["prod"], f.pending["prod"] = "org", true, true
			f.stage = "passed"
		}), nil, nil, "platform_pending", ""},
		{"a newer version reviewing", with(func(f *needFacts) { f.stage = "reviewing" }), nil, nil, "working", ""},
		{"a never-reviewed app is never working", with(func(f *needFacts) { f.stage, f.gateState = "awaiting_review", "never_reviewed" }), nil, nil, "never_reviewed", ""},
		{"every blocker approved", with(func(f *needFacts) { f.stage = "approved" }), nil, nil, "approved", ""},
		{"nothing uploaded", with(func(f *needFacts) { f.stage, f.gateState = "created", "never_reviewed" }), nil, nil, "empty", ""},
		{"a row nothing matches", with(func(f *needFacts) { f.stage = "preview"; f.runs["preview"] = "canyon" }), nil, map[string]string{"preview": "stopped"}, "unchecked_env", ""},
	} {
		got := statusOf(c.f, c.needs, c.states)
		env := ""
		if got.Env != nil {
			env = *got.Env
		}
		if got.State != c.state || env != c.env {
			t.Errorf("%s: %s %q, want %s %q", c.name, got.State, env, c.state, c.env)
		}
		if !slices.Contains(statusStates, got.State) {
			t.Errorf("%s: %s is no state of the table", c.name, got.State)
		}
	}
	counts := statusCounts([]needFacts{base, with(func(f *needFacts) { f.id = "b" }), with(func(f *needFacts) { f.id, f.team = "c", false })},
		map[string]appStatus{"app": {State: "live"}, "b": {State: "live"}, "c": {State: "blocked"}})
	if len(counts) != 16 || counts["live"] != 2 || counts["blocked"] != 0 || counts["empty"] != 0 {
		t.Errorf("stats.status: %v", counts)
	}
}

// The fleet's four groups hold the sixteen states once each, in the table's order (contracts/routes.md, the fleet read's group=).
func TestTheStatusGroupsCoverEveryStateOnce(t *testing.T) {
	var grouped []string
	for _, g := range []string{"needs_person", "live", "in_progress", "not_deployed"} {
		grouped = append(grouped, statusGroups[g]...)
	}
	if !slices.Equal(grouped, statusStates) || len(statusGroups) != len(statusGroupNames) {
		t.Errorf("the groups hold %v, want %v", grouped, statusStates)
	}
}

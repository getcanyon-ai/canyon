package main

import "slices"

// The app's one status (contracts/routes.md, *The app's status*; the big-moves design, A): every surface reads it, so the
// fleet row, the app's header and the counts never disagree. statusOf derives it from what the needs already read.

// statusStates is the table's sixteen states, in its order: stats.status names each.
var statusStates = []string{"held", "down", "refused", "blocked", "waiting", "didnt_deploy", "preview_trouble", "unchecked_env", "live", "working",
	"approved", "in_preview", "platform_pending", "checked", "never_reviewed", "empty"}

// appStatus is the app's status on the wire: its state, and the environment that state is of where it is one's.
// statusGroups are the fleet's four sections of the states, its group= filter's (contracts/routes.md, the fleet read;
// the big-moves design, D2): the states 1 to 8, 10 to 13, 9, and 14 to 16.
var statusGroups = map[string][]string{"needs_person": statusStates[:8], "in_progress": statusStates[9:13], "live": statusStates[8:9], "not_deployed": statusStates[13:]}

var statusGroupNames = []string{"needs_person", "in_progress", "live", "not_deployed"}

type appStatus struct {
	State string  `json:"state"`
	Env   *string `json:"env"`
}

// heldStatus is a held production's, a responder's reduced row's while held.
var heldStatus = appStatus{State: "held", Env: prodNeedEnv}

// byNeed is the state a need ranked 1 to 8 decides, and false for one that decides none: the receipt's blocked_prod and
// will_refuse, which the fleet row never carries.
func byNeed(n need) (appStatus, bool) {
	prod := n.env != nil && *n.env == "prod"
	switch {
	case n.kind == "held":
		return heldStatus, true
	case (n.kind == "down" || n.kind == "refused" || n.kind == "refused_code") && !prod:
		return appStatus{State: "preview_trouble", Env: previewNeedEnv}, true
	case n.kind == "down":
		return appStatus{State: "down", Env: prodNeedEnv}, true
	case n.kind == "refused" || n.kind == "refused_code":
		return appStatus{State: "refused", Env: prodNeedEnv}, true
	case n.kind == "secret" || n.kind == "blocked" || n.kind == "unchecked":
		return appStatus{State: "blocked"}, true
	case n.kind == "approval" || n.kind == "patch":
		return appStatus{State: "waiting"}, true
	case n.kind == "failed":
		return appStatus{State: "didnt_deploy"}, true
	}
	return appStatus{}, false
}

// statusOf is the app's status by the table's first line that matches: its needs (ordered, as needsFrom gives them), then
// its environments as states (statesOf) and its facts read them, then its stage. A row no line matches is unchecked_env:
// fail closed, never one that reads as running.
func statusOf(f needFacts, needs []need, states map[string]string) appStatus {
	for _, n := range needs {
		if n.rank <= 8 {
			if s, ok := byNeed(n); ok {
				return s
			}
		}
	}
	runs := func(env string) bool {
		switch f.runs[env] {
		case "canyon":
			return states[env] == "running" || states[env] == "starting"
		case "org":
			return f.seen[env] && !f.pending[env]
		}
		return false
	}
	envs := []string{"preview", "prod"}
	stage, unreviewed := f.stage, f.gateState == "never_reviewed"
	for _, line := range []struct {
		state string
		hit   bool
	}{
		{"unchecked_env", slices.ContainsFunc(envs, func(env string) bool { return f.runs[env] == "canyon" && states[env] == "unknown" })},
		{"live", runs("prod")},
		{"working", stage == "reviewing" || stage == "building" || stage == "awaiting_review" && !unreviewed},
		{"approved", stage == "approved"},
		{"in_preview", runs("preview") && !runs("prod")},
		{"platform_pending", slices.ContainsFunc(envs, func(env string) bool { return f.runs[env] == "org" && (f.pending[env] || !f.seen[env]) })},
		{"checked", stage == "passed"},
		{"never_reviewed", unreviewed && stage != "created"},
		{"empty", stage == "created"},
	} {
		if line.hit {
			return appStatus{State: line.state}
		}
	}
	return appStatus{State: "unchecked_env"}
}

// statusCounts is stats.status: the apps stats counts, the rows read whole, by state, every state named.
func statusCounts(facts []needFacts, statuses map[string]appStatus) map[string]int {
	out := make(map[string]int, len(statusStates))
	for _, s := range statusStates {
		out[s] = 0
	}
	for _, f := range facts {
		if f.team {
			out[statuses[f.id].State]++
		}
	}
	return out
}

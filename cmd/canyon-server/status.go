package main

// The app's one status (contracts/routes.md, *The app's status*): declarations alone on the red head, so the tests compile
// and fail on what they assert.

var statusStates = []string{"held", "down", "refused", "blocked", "waiting", "didnt_deploy", "preview_trouble", "unchecked_env", "live", "working",
	"approved", "in_preview", "platform_pending", "checked", "never_reviewed", "empty"}

type appStatus struct {
	State string  `json:"state"`
	Env   *string `json:"env"`
}

func statusOf(needFacts, []need, map[string]string) appStatus { return appStatus{} }

func statusCounts([]needFacts, map[string]appStatus) map[string]int { return nil }

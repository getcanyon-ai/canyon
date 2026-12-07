package main

import (
	"net/http"
	"testing"
	"time"
)

// A deploy whose review let it through reads building from its verdict on, whatever it waits on before its first
// build line, such as a new host making its builder image (contracts/routes.md, *The package's stage*; #441): never
// reviewing once the review is done. A review still going, a check that deploys nothing and a verdict that stops the
// deploy read reviewing until the run ends, and a build that fails after it, its builder image's included, ends the
// run failed: Didn't deploy, never stuck building. The fleet row, the project read and the app's status say one stage.
func TestADeployThatClearedItsReviewReadsBuilding(t *testing.T) {
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	const verdict, build = "2026-12-07T10:49:16Z", "2026-12-07T10:57:21Z"
	clean := `{"state": "clean", "blocking": 0, "warnings": 0, "findings": {"version": "2.1.0", "runs": []}}`
	approved := `{"state": "blocked", "blocking": 1, "warnings": 0, "findings": {"version": "2.1.0", "runs": []}, "approved": [{"rule": "sql.string-concat"}]}`
	blocked := `{"state": "blocked", "blocking": 1, "warnings": 0, "findings": {"version": "2.1.0", "runs": []}}`
	for _, app := range []struct {
		id, verdict string
		deploys     bool
		built       bool
	}{
		{"waits-for-builder", clean, true, false},   // the issue's: passed, the host still making its builder image
		{"approved-past-it", approved, true, false}, // every blocker approved: the deploy goes ahead under them
		{"building-now", clean, true, true},         // its build under way: still since its verdict, the stage's entry
		{"blocks-its-deploy", blocked, true, false}, // the verdict stops it: it ends blocked, never builds
		{"only-a-check", clean, false, false},       // a check deploys nothing: it ends passed
		{"still-reviewing", "", true, false},        // no verdict yet
		{"failed-to-build", clean, true, false},     // passed, then its build failed: the run ended
	} {
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`INSERT INTO projects (id, name, stack, created_at) VALUES ($1, $1, 'Go', now() - interval '1 day')`, []any{app.id}},
			{`INSERT INTO packages (id, project_id, tree_hash, commit, size_bytes, source_kind, label, created_at) VALUES ('pkg_' || $1, $1, 't', 'c', 1, 'upload', 'e9ade0', '2026-12-07T10:43:59Z')`, []any{app.id}},
			{`INSERT INTO runs (id, project_id, package_id, state, deploys, created_at) VALUES ('gr_' || $1, $1, 'pkg_' || $1, 'running', $2, '2026-12-07T10:43:59Z')`, []any{app.id, app.deploys}},
			{`UPDATE runs SET state = 'failed', failure_reason = 'build', ended_at = '2026-12-07T10:57:21Z' WHERE id = 'gr_' || $1 AND project_id = 'failed-to-build'`, []any{app.id}},
		} {
			if _, err := pool.Exec(ctx, q.sql, q.args...); err != nil {
				t.Fatalf("%v\n%s", err, q.sql)
			}
		}
		if app.verdict != "" {
			if _, err := pool.Exec(ctx, `INSERT INTO timeline_rows (ts, scope, run_id, project_id, kind, dedupe, data) VALUES ($3, 'run', 'gr_' || $1, $1, 'verdict', 'verdict', $2)`, app.id, app.verdict, verdict); err != nil {
				t.Fatal(err)
			}
		}
		if app.built {
			if _, err := pool.Exec(ctx, `INSERT INTO timeline_rows (ts, scope, run_id, project_id, kind, data) VALUES ($2, 'run', 'gr_' || $1, $1, 'build.log', '{"line": "Building e9ade0"}')`, app.id, build); err != nil {
				t.Fatal(err)
			}
		}
	}
	const began = "2026-12-07T10:43:59Z"
	want := map[string][3]string{
		"waits-for-builder": {"building", verdict, "working"}, "approved-past-it": {"building", verdict, "working"}, "building-now": {"building", verdict, "working"},
		"blocks-its-deploy": {"reviewing", began, "working"}, "only-a-check": {"reviewing", began, "working"}, "still-reviewing": {"reviewing", began, "working"},
		"failed-to-build": {"failed", build, "didnt_deploy"},
	}
	c := client(t)
	code, fleet, _ := do(t, c, http.MethodGet, base+"/api/v1/fleet?limit=200", "")
	if code != 200 {
		t.Fatalf("the fleet read: %d %s", code, lastBody)
	}
	rows := map[string]map[string]any{}
	for _, row := range fleet["apps"].([]any) {
		rows[row.(map[string]any)["id"].(string)] = row.(map[string]any)
	}
	for id, w := range want {
		row := rows[id]
		if row == nil {
			t.Fatalf("%s is not on the fleet: %s", id, lastBody)
		}
		latest, _ := row["latest"].(map[string]any)
		status, _ := row["status"].(map[string]any)
		if latest["stage"] != w[0] || latest["since"] != w[1] || status["state"] != w[2] {
			t.Errorf("%s on the fleet: stage %v since %v, status %v; want %s since %s, %s", id, latest["stage"], latest["since"], status["state"], w[0], w[1], w[2])
		}
		code, project, _ := do(t, c, http.MethodGet, base+"/api/v1/projects/"+id, "")
		read, _ := project["project"].(map[string]any)
		if latest, _ := read["latest"].(map[string]any); code != 200 || latest["stage"] != w[0] {
			t.Errorf("%s's project read: %d, stage %v; want %s", id, code, latest["stage"], w[0])
		}
		code, said, _ := do(t, c, http.MethodGet, base+"/api/v1/projects/"+id+"/status", "")
		if status, _ := said["status"].(map[string]any); code != 200 || status["state"] != w[2] {
			t.Errorf("%s's status read: %d, %s; want %s", id, code, lastBody, w[2])
		}
	}
}

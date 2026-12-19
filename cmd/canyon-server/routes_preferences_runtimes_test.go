package main

import (
	"net/http"
	"testing"
	"time"
)

// runtimes_seen is, for each package a deploys row runs, the line its newest review recorded, by language: one row per
// language sorted by it, its lines each once in version order (3.9 before 3.12). A package no review recorded a line
// for, and a run no deploys row runs, add nothing. Any signed-in member reads it, as the rest of the read; a request
// with no session is refused before the handler, so it reads none (contracts/routes.md, the preferences row; #400).
func TestThePreferencesAnswerTheRuntimeLinesAppsBuildOn(t *testing.T) {
	withOIDC(t)
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	for _, q := range []string{
		`INSERT INTO projects (id) VALUES ('app-a'), ('app-b'), ('app-c'), ('app-d'), ('app-e')`,
		`INSERT INTO packages (id, project_id, tree_hash, commit, size_bytes, source_kind) VALUES
			('pkg_a0', 'app-a', 't', 'c', 1, 'upload'), ('pkg_a1', 'app-a', 't', 'c', 1, 'upload'), ('pkg_b', 'app-b', 't', 'c', 1, 'upload'),
			('pkg_c', 'app-c', 't', 'c', 1, 'upload'), ('pkg_d', 'app-d', 't', 'c', 1, 'upload'), ('pkg_e', 'app-e', 't', 'c', 1, 'upload')`,
		`INSERT INTO runs (id, project_id, package_id, state, created_at, runtime_family, runtime_line) VALUES
			('gr_a0', 'app-a', 'pkg_a0', 'clean', now() - interval '3 hours', 'node', '20'),
			('gr_a1old', 'app-a', 'pkg_a1', 'clean', now() - interval '2 hours', 'node', '24'),
			('gr_a1', 'app-a', 'pkg_a1', 'clean', now() - interval '1 hour', 'node', '22'),
			('gr_b', 'app-b', 'pkg_b', 'clean', now(), 'python', '3.12'),
			('gr_c', 'app-c', 'pkg_c', 'clean', now(), 'python', '3.9'),
			('gr_d', 'app-d', 'pkg_d', 'clean', now(), NULL, NULL),
			('gr_e', 'app-e', 'pkg_e', 'clean', now(), 'php', '8.4')`,
		`INSERT INTO deploys (project_id, env, package_id, image, url, gate_run) VALUES
			('app-a', 'prod', 'pkg_a0', 'canyon/app-a@sha256:a0', 'http://app-a.prod.localhost:7777', 'gr_a0'),
			('app-a', 'preview', 'pkg_a1', 'canyon/app-a@sha256:a1', 'http://app-a.preview.localhost:7777', 'gr_a1'),
			('app-b', 'preview', 'pkg_b', 'canyon/app-b@sha256:b', 'http://app-b.preview.localhost:7777', 'gr_b'),
			('app-c', 'preview', 'pkg_c', 'canyon/app-c@sha256:c', 'http://app-c.preview.localhost:7777', 'gr_c'),
			('app-d', 'preview', 'pkg_d', 'canyon/app-d@sha256:d', 'http://app-d.preview.localhost:7777', 'gr_d')`,
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatalf("%v\n%s", err, q)
		}
	}
	member := signedIn(t, ctx, pool, base, "sub-carol", "carol@meridian.example", false)
	if got := string(mustJSON(getPreferences(t, member, base)["runtimes_seen"])); got != `[{"language":"Node.js","lines":["20","22"]},{"language":"Python","lines":["3.9","3.12"]}]` {
		t.Fatalf("a member reads the lines apps build on: %s", got)
	}
	if code, body, _ := do(t, client(t), http.MethodGet, base+"/api/v1/preferences", ""); code != 401 || body["error"] != "unauthenticated" || body["runtimes_seen"] != nil {
		t.Fatalf("a request with no session: %d %s", code, lastBody)
	}
}

// A deploy's review records the line its package builds on, and the read answers it beside the language (#400).
func TestThePreferencesAnswerTheLineADeployBuildsOn(t *testing.T) {
	cleanGate(t)
	appAnswersOK(t)
	_, _, base, c := withProject(t)
	upload(t, c, base, "claims-portal", tarOf(t, map[string]string{"package.json": `{"name": "claims-portal", "engines": {"node": "22.x"}}`}), "", "")
	_, started, _ := do(t, c, http.MethodPost, base+"/api/v1/projects/claims-portal/deploys", "")
	run, _ := runOf(started)["id"].(string)
	if waitVerdict(t, c, base, run)["state"] != "clean" {
		t.Fatalf("the clean deploy: %s", lastBody)
	}
	if got := string(mustJSON(getPreferences(t, c, base)["runtimes_seen"])); got != `[{"language":"Node.js","lines":["22"]}]` {
		t.Fatalf("the line the deploy builds on: %s", got)
	}
}

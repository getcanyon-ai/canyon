package main

import (
	"context"
	"net/http"
	"reflect"
	"testing"
	"time"

	"github.com/getcanyon-ai/canyon/executor"
	"github.com/jackc/pgx/v5/pgxpool"
)

const startedPath = "/api/v1/getting-started"

// started is the reader's checklist as GET answers it, held to the contract's read shape: the steps' ids in order, and
// which are done.
func started(t *testing.T, c *http.Client, base string) (ids []string, done map[string]bool, dismissed bool) {
	t.Helper()
	code, body, _ := do(t, c, http.MethodGet, base+startedPath, "")
	if code != 200 {
		t.Fatalf("GET %s: %d %s", startedPath, code, lastBody)
	}
	if err := shapeOf("getting-started", "read", lastBody); err != nil {
		t.Fatalf("not the contract's read: %v\n%s", err, lastBody)
	}
	done = map[string]bool{}
	for _, one := range body["steps"].([]any) {
		step := one.(map[string]any)
		ids = append(ids, step["id"].(string))
		done[step["id"].(string)] = step["done"].(bool)
	}
	return ids, done, body["dismissed"].(bool)
}

// signInRow is an audit "sign in" row of subject's by flow, as a device or an OAuth sign-in writes one: what is left of
// a session once it has expired and gone.
func signInRow(t *testing.T, ctx context.Context, pool *pgxpool.Pool, subject, flow string) {
	t.Helper()
	if _, err := pool.Exec(ctx, `INSERT INTO audit_events (id, actor_kind, actor_subject, actor_display, action, detail) VALUES ($1, 'person', $2, $2, 'sign in', jsonb_build_object('flow', $3::text))`,
		"ev_"+subject+flow, subject, flow); err != nil {
		t.Fatal(err)
	}
}

// An admin's checklist is the admin steps in order, front_door on Kubernetes alone, and each turns done from what the
// server holds as it comes to hold it: the team from the allowed domain, the front door once saved, an agent from a device
// sign-in that has gone, a first app from any run, the rules from a policy change, a channel, a GitHub installation and a
// responder.
func TestGettingStartedAnAdminsStepsTurnDoneFromTheirData(t *testing.T) {
	withOIDC(t) // meridian.example may sign in: add_team is done from the first
	onKubernetes(t)
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	dana := signedIn(t, ctx, pool, base, "sub-dana", "dana@meridian.example", false)
	ids, done, dismissed := started(t, dana, base)
	if want := []string{"add_team", "front_door", "ai_review", "connect_agent", "first_app", "rules", "notifications", "github", "responders"}; !reflect.DeepEqual(ids, want) || dismissed {
		t.Fatalf("an admin's steps: %v (dismissed %v), want %v", ids, dismissed, want)
	}
	if want := map[string]bool{"add_team": true}; !reflect.DeepEqual(trueOnes(done), want) {
		t.Fatalf("done on a fresh host: %v, want %v", trueOnes(done), want)
	}
	fake.ProbeAnswers(executor.ProbeResult{NetworkPolicy: "enforced", Certificate: "ok"})
	if code, _, _ := do(t, dana, http.MethodPut, base+doorPath, `{"form":"app.env.domain",`+doorOIDC+`}`); code != 200 {
		t.Fatalf("the front door: %d %s", code, lastBody)
	}
	signInRow(t, ctx, pool, "sub-dana", "device")
	seedLive(t, ctx, pool, "claims-portal")
	for _, q := range []string{
		`INSERT INTO audit_events (id, actor_kind, actor_subject, actor_display, action, detail) VALUES ('ev_policy', 'person', 'sub-dana', 'dana', 'policy.set', '{}')`,
		`INSERT INTO notify_channels (id, name, kind, host, tail, key_ref, sealed_key, sealed_url, set_by_kind, set_by_subject, set_by_display) VALUES ('risk', 'Risk team', 'slack', 'hooks.slack.com', 'x', 1, '\x00', '\x00', 'person', 'sub-dana', 'dana')`,
		`INSERT INTO github_installations (installation_id, account) VALUES (7, 'meridian')`,
		`UPDATE org_preferences SET responder_emails = '{rhea@meridian.example}'`,
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	_, done, _ = started(t, dana, base)
	if want := map[string]bool{"add_team": true, "front_door": true, "connect_agent": true, "first_app": true, "rules": true, "notifications": true, "github": true, "responders": true}; !reflect.DeepEqual(trueOnes(done), want) {
		t.Fatalf("done once each was: %v, want %v", trueOnes(done), want)
	}
	// An installation removed is no GitHub connected.
	if _, err := pool.Exec(ctx, "UPDATE github_installations SET deleted_at = now()"); err != nil {
		t.Fatal(err)
	}
	if _, done, _ = started(t, dana, base); done["github"] {
		t.Fatalf("an uninstalled App still reads connected: %s", lastBody)
	}
}

// On Docker there is no front door to decide: an admin's list leaves the step out.
func TestGettingStartedLeavesTheFrontDoorOutOnDocker(t *testing.T) {
	withOIDC(t)
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	ids, _, _ := started(t, signedIn(t, ctx, pool, base, "sub-dana", "dana@meridian.example", false), base)
	if want := []string{"add_team", "ai_review", "connect_agent", "first_app", "rules", "notifications", "github", "responders"}; !reflect.DeepEqual(ids, want) {
		t.Fatalf("an admin's steps on Docker: %v, want %v", ids, want)
	}
}

// A member's checklist is the member steps in order, each done from what is theirs: a CLI sign-in, an agent's run under
// their sign-in, a run on and a production of an app they contribute to, and a grant they made to someone else, never
// one to themselves. Another member's doings tick none of theirs.
func TestGettingStartedAMembersStepsAreTheirOwn(t *testing.T) {
	withOIDC(t)
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	seedLive(t, ctx, pool, "claims-portal")
	if _, err := pool.Exec(ctx, `INSERT INTO project_access (project_id, kind, grantee, level, granted_by_kind, granted_by_subject, granted_by_display) VALUES ('claims-portal', 'email', 'carol@meridian.example', 'contributor', 'person', 'sub-dana', 'dana')`); err != nil {
		t.Fatal(err)
	}
	carol := signedIn(t, ctx, pool, base, "sub-carol", "carol@meridian.example", false)
	erin := signedIn(t, ctx, pool, base, "sub-erin", "erin@meridian.example", false)
	ids, done, _ := started(t, erin, base)
	if want := []string{"cli", "agents", "deploy", "production", "share"}; !reflect.DeepEqual(ids, want) || len(trueOnes(done)) != 0 {
		t.Fatalf("a member with nothing: %v %v", ids, trueOnes(done))
	}
	if _, done, _ = started(t, carol, base); !reflect.DeepEqual(trueOnes(done), map[string]bool{"deploy": true}) {
		t.Fatalf("a contributor on an app with a run: %v", trueOnes(done))
	}
	signInRow(t, ctx, pool, "sub-carol", "device")
	if _, err := pool.Exec(ctx, `UPDATE runs SET started_by_kind = 'agent', started_by_subject = 'sub-carol', harness = 'claude_code' WHERE id = 'gr_claims-portal'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO deploys (project_id, env, package_id, image, url, gate_run) VALUES ('claims-portal', 'prod', 'pkg_gr_claims-portal', 'canyon/claims-portal@sha256:0', 'http://claims-portal.prod.localhost:7777', 'gr_claims-portal')`); err != nil {
		t.Fatal(err)
	}
	// a grant carol made to herself is none
	if _, err := pool.Exec(ctx, `INSERT INTO project_access (project_id, kind, grantee, level, subject, granted_by_kind, granted_by_subject, granted_by_display) VALUES ('claims-portal', 'email', 'carol2@meridian.example', 'viewer', 'sub-carol', 'person', 'sub-carol', 'carol')`); err != nil {
		t.Fatal(err)
	}
	if _, done, _ = started(t, carol, base); !reflect.DeepEqual(trueOnes(done), map[string]bool{"cli": true, "agents": true, "deploy": true, "production": true}) {
		t.Fatalf("carol's own doings: %v", trueOnes(done))
	}
	if _, err := pool.Exec(ctx, `INSERT INTO project_access (project_id, kind, grantee, level, granted_by_kind, granted_by_subject, granted_by_display) VALUES ('claims-portal', 'email', 'sam@meridian.example', 'viewer', 'person', 'sub-carol', 'carol')`); err != nil {
		t.Fatal(err)
	}
	if _, done, _ = started(t, carol, base); !done["share"] {
		t.Fatalf("a grant carol made to sam: %s", lastBody)
	}
	if _, done, _ = started(t, erin, base); len(trueOnes(done)) != 0 {
		t.Fatalf("erin's list ticked by carol's doings: %v", trueOnes(done))
	}
}

// rules_checked is the org's These are fine, an admin's: a member is refused 403 admin_required with one denied row and
// nothing written, an admin's sets it with one audit row and its Undo another, and setting what is set writes none.
// dismissed is each person's own. A body naming neither, another key or a non-boolean is 400 invalid_body.
func TestGettingStartedRulesCheckedIsAnAdminsAndDismissedIsEachPersons(t *testing.T) {
	withOIDC(t)
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	dana := signedIn(t, ctx, pool, base, "sub-dana", "dana@meridian.example", false)
	carol := signedIn(t, ctx, pool, base, "sub-carol", "carol@meridian.example", false)
	if code, _, _ := do(t, carol, http.MethodPut, base+startedPath, `{"rules_checked":true}`); code != 403 || lastBody != adminRequired {
		t.Fatalf("a member's rules_checked: %d %s", code, lastBody)
	}
	if n := count(t, ctx, pool, "SELECT count(*) FROM audit_events WHERE action = 'denied' AND detail->>'error' = 'admin_required'") + count(t, ctx, pool, "SELECT count(*) FROM org_preferences WHERE rules_checked_at IS NOT NULL"); n != 1 {
		t.Fatalf("one denied row and nothing set, got %d", n)
	}
	code, _, _ := do(t, dana, http.MethodPut, base+startedPath, `{"rules_checked":true}`)
	if err := shapeOf("getting-started", "read", lastBody); code != 200 || err != nil {
		t.Fatalf("an admin's rules_checked: %d %s (%v)", code, lastBody, err)
	}
	if _, done, _ := started(t, dana, base); !done["rules"] {
		t.Fatalf("rules after These are fine: %s", lastBody)
	}
	do(t, dana, http.MethodPut, base+startedPath, `{"rules_checked":true}`) // what is set: no row
	do(t, dana, http.MethodPut, base+startedPath, `{"rules_checked":false}`)
	if n := count(t, ctx, pool, `SELECT count(*) FROM audit_events WHERE action = 'getting-started.rules_checked' AND actor_subject = 'sub-dana' AND (detail = '{"before": false, "after": true}' OR detail = '{"before": true, "after": false}')`); n != 2 {
		t.Fatalf("one row each way, got %d", n)
	}
	if _, done, _ := started(t, dana, base); done["rules"] {
		t.Fatalf("rules after the Undo: %s", lastBody)
	}
	if code, _, _ := do(t, carol, http.MethodPut, base+startedPath, `{"dismissed":true}`); code != 200 {
		t.Fatalf("a member dismisses their own: %d %s", code, lastBody)
	}
	if _, _, dismissed := started(t, carol, base); !dismissed {
		t.Fatalf("carol's after dismissing: %s", lastBody)
	}
	if _, _, dismissed := started(t, dana, base); dismissed {
		t.Fatalf("dana's after carol dismissed hers: %s", lastBody)
	}
	do(t, carol, http.MethodPut, base+startedPath, `{"dismissed":false}`)
	if _, _, dismissed := started(t, carol, base); dismissed {
		t.Fatalf("carol's after Show it again: %s", lastBody)
	}
	for _, body := range []string{`{}`, `{"dismissed":true,"other":1}`, `{"dismissed":"yes"}`, `{"rules_checked":null}`} {
		if code, refused, _ := do(t, dana, http.MethodPut, base+startedPath, body); code != 400 || refused["error"] != "invalid_body" {
			t.Fatalf("%s: %d %s", body, code, lastBody)
		}
	}
}

// trueOnes is the steps done, for a comparison that names them.
func trueOnes(done map[string]bool) map[string]bool {
	out := map[string]bool{}
	for id, d := range done {
		if d {
			out[id] = true
		}
	}
	return out
}

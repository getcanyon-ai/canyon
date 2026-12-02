package main

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"
	"time"
)

const peoplePath = "/api/v1/people"

// GET /api/v1/people is an admin's (contracts/routes.md, People): every address the org names, and everyone recorded
// signing in who still may, each once, by address, with their name and newest sign-in where they have signed in and
// their role as a session's is computed. Someone no longer let in is gone. A member is refused 403 admin_required with
// one denied row.
func TestPeopleListsWhoMaySignInToAnAdminAlone(t *testing.T) {
	withOIDC(t) // meridian.example may sign in; dana is an admin by CANYON_ADMINS
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	for _, q := range []string{
		`UPDATE org_preferences SET allowed_emails = '{sam@elsewhere.example}', responder_emails = '{rhea@meridian.example}'`,
		`INSERT INTO people (email, subject, display, last_signed_in_at, claimed_admin, claimed_responder) VALUES
			('carol@meridian.example', 'sub-carol', 'Carol Ng', '2026-11-28T09:12:44Z', false, false),
			('olga@meridian.example', 'sub-olga', 'Olga Berg', '2026-11-20T10:00:00Z', true, false),
			('zed@gone.example', 'sub-zed', 'Zed', '2026-11-01T10:00:00Z', false, false)`,
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	dana := signedIn(t, ctx, pool, base, "sub-dana", "dana@meridian.example", false)
	code, _, _ := do(t, dana, http.MethodGet, base+peoplePath, "")
	if err := shapeOf("people", "read", lastBody); code != 200 || err != nil {
		t.Fatalf("an admin's read: %d %s (%v)", code, lastBody, err)
	}
	var got struct {
		People []map[string]any `json:"people"`
	}
	if err := json.Unmarshal([]byte(lastBody), &got); err != nil {
		t.Fatal(err)
	}
	want := []map[string]any{
		{"email": "carol@meridian.example", "display": "Carol Ng", "role": "member", "last_signed_in_at": "2026-11-28T09:12:44Z", "domain": "meridian.example"}, // in by the domain, signed in
		{"email": "dana@meridian.example", "role": "admin", "domain": "meridian.example"},                                                                       // named by CANYON_ADMINS, never signed in here
		{"email": "olga@meridian.example", "display": "Olga Berg", "role": "admin", "last_signed_in_at": "2026-11-20T10:00:00Z", "domain": "meridian.example"},  // an admin by the claim her sign-in carried
		{"email": "rhea@meridian.example", "role": "responder", "domain": "meridian.example"},                                                                   // named a responder
		{"email": "sam@elsewhere.example", "role": "member"},                                                                                                    // named by address
	}
	if !reflect.DeepEqual(got.People, want) {
		t.Fatalf("who may sign in:\n%v\nwant\n%v", got.People, want)
	}
	carol := signedIn(t, ctx, pool, base, "sub-carol", "carol@meridian.example", false)
	if code, _, _ := do(t, carol, http.MethodGet, base+peoplePath, ""); code != 403 || lastBody != adminRequired {
		t.Fatalf("a member's read: %d %s", code, lastBody)
	}
	if n := count(t, ctx, pool, "SELECT count(*) FROM audit_events WHERE action = 'denied' AND detail->>'error' = 'admin_required' AND actor_subject = 'sub-carol'"); n != 1 {
		t.Fatalf("one denied row for the member, got %d", n)
	}
}

// Taking an address off allowed_emails ends its sessions at their next request, as Settings › People's question says —
// unless its domain is still allowed, which the read names (domain) so the question says that instead: then the
// person still signs in (contracts/routes.md, People).
func TestARemovedAddressIsOutAtItsNextRequestUnlessItsDomainIsAllowed(t *testing.T) {
	withOIDC(t) // meridian.example is allowed
	pool, ctx := migrated(t)
	base, _ := start(t, pool, time.Hour)
	if _, err := pool.Exec(ctx, `UPDATE org_preferences SET allowed_emails = '{sam@elsewhere.example,carol@meridian.example}'`); err != nil {
		t.Fatal(err)
	}
	dana := signedIn(t, ctx, pool, base, "sub-dana", "dana@meridian.example", false)
	sam := signedIn(t, ctx, pool, base, "sub-sam", "sam@elsewhere.example", false)
	carol := signedIn(t, ctx, pool, base, "sub-carol", "carol@meridian.example", false)
	do(t, dana, http.MethodGet, base+peoplePath, "")
	var got struct {
		People []map[string]any `json:"people"`
	}
	if err := json.Unmarshal([]byte(lastBody), &got); err != nil {
		t.Fatal(err)
	}
	domains := map[string]any{}
	for _, one := range got.People {
		domains[one["email"].(string)] = one["domain"]
	}
	if domains["carol@meridian.example"] != "meridian.example" || domains["sam@elsewhere.example"] != nil {
		t.Fatalf("the domain that still lets each in: %v", domains)
	}
	for who, c := range map[string]*http.Client{"sam": sam, "carol": carol} {
		if code, _, _ := do(t, c, http.MethodGet, base+"/api/v1/fleet", ""); code != 200 {
			t.Fatalf("%s before the removal: %d %s", who, code, lastBody)
		}
	}
	if code, _, _ := do(t, dana, http.MethodPut, base+preferencesPath, `{"allowed_emails":[]}`); code != 200 {
		t.Fatalf("taking both off the list: %d %s", code, lastBody)
	}
	if code, _, _ := do(t, sam, http.MethodGet, base+"/api/v1/fleet", ""); code != 401 {
		t.Fatalf("sam's next request, his address off the list: %d %s", code, lastBody)
	}
	if code, _, _ := do(t, carol, http.MethodGet, base+"/api/v1/fleet", ""); code != 200 {
		t.Fatalf("carol's next request, her domain still allowed: %d %s", code, lastBody)
	}
}

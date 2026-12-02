package main

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Who may sign in, for Settings › People's table (contracts/routes.md, People; design/PERMISSIONS.md, Settings): an admin's.
func routesPeople(api *http.ServeMux, a *app) {
	api.HandleFunc("GET /people", a.adminOnly(a.getPeople))
}

// signedInAs records a person's sign-in under their address, in the sign-in's transaction: the name, the claims and
// when, which Settings › People reads (contracts/routes.md, People). A token's refresh is no sign-in and never calls it.
func signedInAs(ctx context.Context, q pgx.Tx, email string, act actor, claimedAdmin, claimedResponder bool) error {
	if email == "" || act.Kind != "person" {
		return nil
	}
	_, err := q.Exec(ctx, `INSERT INTO people (email, subject, display, last_signed_in_at, claimed_admin, claimed_responder) VALUES (lower($1), $2, $3, now(), $4, $5)
		ON CONFLICT (email) DO UPDATE SET subject = EXCLUDED.subject, display = EXCLUDED.display, last_signed_in_at = EXCLUDED.last_signed_in_at,
			claimed_admin = EXCLUDED.claimed_admin, claimed_responder = EXCLUDED.claimed_responder`, email, act.Subject, act.Display, claimedAdmin, claimedResponder)
	return err
}

type person struct {
	Email        string `json:"email"`
	Display      string `json:"display,omitempty"`
	Role         string `json:"role"`
	LastSignedIn string `json:"last_signed_in_at,omitempty"`
	Domain       string `json:"domain,omitempty"` // the address's domain while it is allowed: off the list, it still signs in
}

// getPeople is every address the org names and every one recorded signing in that may still sign in, each once, by
// address, its role computed as a session's is from the lists and the claims its newest sign-in carried.
func (a *app) getPeople(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	o, err := a.orgOf(ctx, a.pool)
	if err != nil {
		a.internal(w, "people", err)
		return
	}
	type seen struct {
		display          string
		at               time.Time
		admin, responder bool
	}
	signed := map[string]seen{}
	rows, err := a.pool.Query(ctx, "SELECT email, display, last_signed_in_at, claimed_admin, claimed_responder FROM people")
	if err == nil {
		for rows.Next() {
			var email string
			var s seen
			if err = rows.Scan(&email, &s.display, &s.at, &s.admin, &s.responder); err != nil {
				break
			}
			signed[email] = s
		}
		rows.Close()
		if err == nil {
			err = rows.Err()
		}
	}
	if err != nil {
		a.internal(w, "people", err)
		return
	}
	var emails []string
	for _, list := range [][]string{o.emails, o.admins, o.responders} {
		for _, e := range list {
			emails = append(emails, strings.ToLower(e))
		}
	}
	for email := range signed {
		if a.member(email, o) {
			emails = append(emails, email)
		}
	}
	slices.Sort(emails)
	out := []person{}
	for _, email := range slices.Compact(emails) {
		s, ok := signed[email]
		p := person{Email: email, Role: a.role(email, ok && s.admin, ok && s.responder, o)}
		if domain := email[strings.LastIndex(email, "@")+1:]; slices.Contains(o.domains, domain) {
			p.Domain = domain
		}
		if ok {
			p.Display, p.LastSignedIn = s.display, s.at.UTC().Format(time.RFC3339)
		}
		out = append(out, p)
	}
	writeJSON(w, http.StatusOK, map[string]any{"people": out})
}

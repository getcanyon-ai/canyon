package main

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/getcanyon-ai/canyon/events"
	"github.com/jackc/pgx/v5"
)

// Each person's checklist (contracts/routes.md, Getting started; design/PERMISSIONS.md, Get started; big move C): every
// step done by what the server already holds, read live; the reader's dismissal and the org's rules_checked are the
// only things stored.
func routesGettingStarted(api *http.ServeMux, a *app) {
	api.HandleFunc("GET /getting-started", a.getGettingStarted)
	api.HandleFunc("PUT /getting-started", a.putGettingStarted)
}

type startStep struct {
	ID   string `json:"id"`
	Done bool   `json:"done"`
}

type startRead struct {
	Steps     []startStep `json:"steps"`
	Dismissed bool        `json:"dismissed"`
}

// signedInBy is the SQL for the caller ($1, their subject) having a live session of one of the flows in the parameter
// flows names, or an audit "sign in" row of theirs by one: an expired session is deleted, the row stays.
func signedInBy(flows string) string {
	return `(EXISTS (SELECT 1 FROM sessions WHERE actor_subject = $1 AND flow = ANY(` + flows + `::text[]) AND expires_at > now())
	OR EXISTS (SELECT 1 FROM audit_events WHERE action = 'sign in' AND actor_subject = $1 AND detail->>'flow' = ANY(` + flows + `::text[])))`
}

// startedOf is the caller's checklist, read on q: an admin's steps, front_door on Kubernetes alone, or a member's.
func (a *app) startedOf(ctx context.Context, q querier) (startRead, error) {
	me := actorOf(ctx).Subject
	var out startRead
	if err := q.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM getting_started_dismissed WHERE subject = $1)", me).Scan(&out.Dismissed); err != nil {
		return out, err
	}
	if roleOf(ctx) == "admin" {
		o, err := a.orgOf(ctx, q)
		if err != nil {
			return out, err
		}
		var door, agent, run, rules, channel, github bool
		if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM front_doors), `+signedInBy("$2")+`, EXISTS (SELECT 1 FROM runs WHERE kind = 'gate'),
			(SELECT rules_checked_at IS NOT NULL FROM org_preferences) OR EXISTS (SELECT 1 FROM audit_events WHERE action = 'policy.set'),
			EXISTS (SELECT 1 FROM notify_channels), EXISTS (SELECT 1 FROM github_installations WHERE deleted_at IS NULL)`,
			me, []string{"device", "oauth"}).Scan(&door, &agent, &run, &rules, &channel, &github); err != nil {
			return out, err
		}
		out.Steps = append(out.Steps, startStep{"add_team", len(o.emails) > 1 || len(o.domains) > 0 || o.groupsClaim != ""})
		if a.kube {
			out.Steps = append(out.Steps, startStep{"front_door", door})
		}
		out.Steps = append(out.Steps, startStep{"ai_review", a.reviews}, startStep{"connect_agent", agent}, startStep{"first_app", run}, startStep{"rules", rules},
			startStep{"notifications", channel}, startStep{"github", github}, startStep{"responders", len(o.responders) > 0 || o.responderClaim != ""})
		return out, nil
	}
	// Each step by what the caller did, never their team (#415): a run arrives only from the CLI or an agent, so any run
	// of theirs sets up their agents; a promotion of theirs is on production's row or, once moved on from, its history.
	var cli, agents, deploy, prod, share bool
	err := q.QueryRow(ctx, `SELECT `+signedInBy("$2")+`,
		`+signedInBy("$3")+` OR EXISTS (SELECT 1 FROM runs WHERE started_by_subject = $1),
		EXISTS (SELECT 1 FROM runs WHERE kind = 'gate' AND started_by_subject = $1),
		EXISTS (SELECT 1 FROM deploys WHERE env = 'prod' AND promoted_by_subject = $1) OR EXISTS (SELECT 1 FROM deploy_history WHERE promoted_by_subject = $1),
		EXISTS (SELECT 1 FROM project_access WHERE granted_by_kind = 'person' AND granted_by_subject = $1 AND NOT (kind = 'email' AND (subject = $1 OR grantee = lower($4))))`,
		me, []string{"device"}, []string{"oauth"}, addressOf(ctx)).Scan(&cli, &agents, &deploy, &prod, &share)
	out.Steps = []startStep{{"cli", cli}, {"agents", agents}, {"deploy", deploy}, {"production", prod}, {"share", share}}
	return out, err
}

func (a *app) getGettingStarted(w http.ResponseWriter, r *http.Request) {
	read, err := a.startedOf(r.Context(), a.pool)
	if err != nil {
		a.internal(w, "getting started", err)
		return
	}
	writeJSON(w, http.StatusOK, read)
}

// putGettingStarted sets the caller's dismissal and, an admin's alone, the org's rules_checked: a member naming it is
// refused before anything is written. rules_checked writes one audit row when it changes; dismissed none.
func (a *app) putGettingStarted(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var raw map[string]json.RawMessage
	if !decodeJSON(w, r, &raw) {
		return
	}
	var dismissed, checked *bool
	invalid := len(raw) == 0
	for key, value := range raw {
		var b bool
		if (key != "dismissed" && key != "rules_checked") || json.Unmarshal(value, &b) != nil || string(value) == "null" {
			invalid = true
			break
		}
		if key == "dismissed" {
			dismissed = &b
		} else {
			checked = &b
		}
	}
	if invalid {
		writeErr(w, http.StatusBadRequest, "invalid_body", "the body is {\"dismissed\": true|false} and, an admin's, {\"rules_checked\": true|false}", nil)
		return
	}
	if checked != nil && roleOf(ctx) != "admin" {
		a.adminRequired(w, r, "")
		return
	}
	var read startRead
	err := a.inMutation(ctx, func(tx pgx.Tx) error {
		me := actorOf(ctx).Subject
		if dismissed != nil {
			sql := "DELETE FROM getting_started_dismissed WHERE subject = $1"
			if *dismissed {
				sql = "INSERT INTO getting_started_dismissed (subject) VALUES ($1) ON CONFLICT DO NOTHING"
			}
			if _, err := tx.Exec(ctx, sql, me); err != nil {
				return err
			}
		}
		if checked != nil {
			var before bool
			if err := tx.QueryRow(ctx, "SELECT rules_checked_at IS NOT NULL FROM org_preferences FOR UPDATE").Scan(&before); err != nil {
				return err
			}
			if before != *checked {
				if _, err := tx.Exec(ctx, "UPDATE org_preferences SET rules_checked_at = CASE WHEN $1 THEN now() END", *checked); err != nil {
					return err
				}
				if err := events.AuditTx(ctx, tx, actorOf(ctx), "getting-started.rules_checked", "", "", map[string]bool{"before": before, "after": *checked}); err != nil {
					return err
				}
			}
		}
		var err error
		read, err = a.startedOf(ctx, tx)
		return err
	})
	if err != nil {
		a.internal(w, "getting started", err)
		return
	}
	writeJSON(w, http.StatusOK, read)
}

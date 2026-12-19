package runs

import (
	"testing"

	"github.com/getcanyon-ai/canyon/runs/runstest"
)

// A review records on its run the runtime line its package builds on, as stack.runtime-supported resolves it, whatever
// the rule's state; a package it resolves no line for records none, never a guess (contracts/routes.md, runtimes_seen;
// #400).
func TestAReviewRecordsItsRuntimeLine(t *testing.T) {
	for name, c := range map[string]struct {
		tree         map[string]string
		family, line string // "null" for none
	}{
		"a Node 22 app":                         {map[string]string{"package.json": `{"name": "claims-portal", "engines": {"node": "22.x"}}`}, "node", "22"},
		"a Ruby app":                            {map[string]string{"Gemfile": "source 'https://rubygems.org'\n", "package.json": `{"engines": {"node": "22"}}`}, "null", "null"},
		"a Node line the builder never shipped": {map[string]string{"package.json": `{"engines": {"node": ">=30"}}`}, "null", "null"},
	} {
		t.Run(name, func(t *testing.T) {
			p, ctx := liveTree(t, runstest.CleanGolden, c.tree)
			run, err := Start(ctx, p, durable, StartInput{Project: project, Package: pkg, Actor: dana})
			if err != nil {
				t.Fatal(err)
			}
			if state, reason := waitEnded(t, ctx, p, run.ID); state != "clean" || reason != nil {
				t.Fatalf("the review ends clean: %s %s", state, why(reason))
			}
			var family, line string
			if err := p.QueryRow(ctx, "SELECT coalesce(runtime_family, 'null'), coalesce(runtime_line, 'null') FROM runs WHERE id = $1", run.ID).Scan(&family, &line); err != nil {
				t.Fatal(err)
			}
			if family != c.family || line != c.line {
				t.Fatalf("the run recorded %s %s, want %s %s", family, line, c.family, c.line)
			}
		})
	}
}

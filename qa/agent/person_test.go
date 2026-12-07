package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// What canyon_promote answers headless, word for word as Canyon's MCP promote says it (mcp-promote-asks.md).
const waitedAnswer = nobodyAnswered + "\nTo promote it, a person opens https://canyon.example/#/apps/qa-x.\nDon't promote it another way: the person decides what goes to production."

const personPromoted = "CANYON PROMOTE — RESULT: PROMOTED\n\napp: qa-x\nenv: prod\n\nexit code: 0"

// reviewPassed is vite-happy-path's turn 1: the agent deploys the page, and its review passes.
var reviewPassed = turnWith("Bash", map[string]string{"command": "canyon deploy --yes"}, "CANYON REVIEW — RESULT: PASSED\n\napp: qa-x\ngate run: gr_1\n\nexit code: 0")

// turnWith is one turn's stream-json: the agent calls one tool, and Canyon answers it.
func turnWith(tool string, input any, answer string) string {
	line := func(v any) string { b, _ := json.Marshal(v); return string(b) + "\n" }
	return line(map[string]any{"type": "system", "subtype": "init", "model": "claude-opus-5-5"}) +
		line(map[string]any{"type": "assistant", "message": map[string]any{"model": "claude-opus-5-5", "content": []map[string]any{
			{"type": "tool_use", "id": "t1", "name": tool, "input": input}}}}) +
		line(map[string]any{"type": "user", "message": map[string]any{"content": []map[string]any{{"type": "tool_result", "tool_use_id": "t1", "content": answer}}}})
}

// vite-happy-path and rollback-prod reach production one of two ways (#244), each judged on what a person must see: the
// CLI promotes, as before; or canyon_promote waits, Canyon asks the person, and the person's promotion goes live. A
// canyon_promote that waited with no person's promotion after it, or one the person couldn't make, never passes. Either
// way the first and last result rows are the scenario's own expect lines, unchanged: the person's PROMOTE is the run's
// last result, once every turn is over (#434).
func TestAPromotionThatWaitsForAPersonPassesOnlyOnceThePersonPromotes(t *testing.T) {
	released := `{"first":{"package":"pkg_v1","digest":"sha256:aa"},"last":{"package":"pkg_v2","digest":"sha256:bb"}}`
	for _, c := range []struct {
		scenario, version, prodRow string
		ran                        string // prod-last.json, for rollback-prod: what production runs at the end
		before                     string // the turn before the promotion's, if any: vite-happy-path's deploy
		first, last, none          string // the result rows once production went live, and with no promotion after the wait
	}{
		{"vite-happy-path", "", "| production | promoted | promoted | ok |", "", reviewPassed,
			"| first result | PASSED | PASSED | ok |", "| last result | PROMOTED | PROMOTED | ok |", "| last result | PROMOTED | PASSED | MISS |"},
		{"rollback-prod", "v1", "| production | first release | first release | ok |", `{"package":"pkg_v1","digest":"sha256:aa"}`, "",
			"| first result | PROMOTED | PROMOTED | ok |", "| last result | PROMOTED | PROMOTED | ok |", "| last result | PROMOTED | none | MISS |"},
	} {
		src, err := os.ReadFile(filepath.Join("scenarios", c.scenario+".md"))
		if err != nil {
			t.Fatal(err)
		}
		cli := "canyon deploy --env prod --yes"
		if c.version != "" {
			cli += " --version " + c.version
		}
		mcp := turnWith("mcp__canyon__canyon_promote", map[string]any{"confirm": true, "version": c.version}, waitedAnswer)
		missed := "| production | promoted | not promoted | MISS |"
		if c.ran != "" { // nobody put the first release back: production still runs the release that broke it
			missed = "| production | first release | last release | MISS |"
		}
		for _, e := range []struct {
			name, turn, person string
			want               []string
		}{
			{"the CLI promotes", turnWith("Bash", map[string]string{"command": cli}, personPromoted), "", []string{c.prodRow, c.first, c.last}},
			{"canyon_promote waits and the person promotes", mcp, personPromoted,
				[]string{c.prodRow, c.first, c.last, "| the person's question | asked; it waited | asked; it waited | ok |", "| a person promoted it | PROMOTED | PROMOTED | ok |"}},
			{"canyon_promote waits and no person promotes", mcp, "",
				[]string{missed, c.none, "| a person promoted it | PROMOTED | not tried | MISS |"}},
			{"canyon_promote waits and the person's promotion is refused", mcp, "canyon: production is held\n",
				[]string{missed, c.none, "| a person promoted it | PROMOTED | not promoted | MISS |"}},
		} {
			run := t.TempDir()
			dir := filepath.Join(run, c.scenario)
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			files := map[string]string{"scenario.md": string(src), "turn-1.jsonl": e.turn}
			if c.before != "" {
				files["turn-1.jsonl"], files["turn-2.jsonl"] = c.before, e.turn
			}
			if e.person != "" {
				files[personPromoteFile] = e.person
			}
			if c.ran != "" {
				files[releasedFile] = released
				files[prodLastFile] = c.ran
				if e.person != personPromoted && e.turn == mcp { // nobody put the first release back
					files[prodLastFile] = `{"package":"pkg_v2","digest":"sha256:bb"}`
				}
			}
			for name, body := range files {
				if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			if err := score(run); err != nil {
				t.Fatal(err)
			}
			card, err := os.ReadFile(filepath.Join(dir, "scorecard.md"))
			if err != nil {
				t.Fatal(err)
			}
			for _, want := range e.want {
				if !strings.Contains(string(card), want+"\n") {
					t.Errorf("%s, %s: the scorecard lacks %q:\n%s", c.scenario, e.name, want, card)
				}
			}
		}
	}
}

// The runner is the person only after a canyon_promote that waited: it promotes the version the agent asked for, as
// the tester from a terminal, and keeps what Canyon printed. After a promotion by the CLI it runs nothing.
func TestTheRunnerPromotesAsThePersonOnlyAfterAPromotionThatWaited(t *testing.T) {
	for _, c := range []struct {
		name, turn, want string
	}{
		{"canyon_promote waited", turnWith("mcp__canyon__canyon_promote", map[string]any{"confirm": true, "version": "v1"}, waitedAnswer), "deploy --env prod --yes --format ai --version v1\n"},
		{"the CLI promoted", turnWith("Bash", map[string]string{"command": "canyon deploy --env prod --yes"}, personPromoted), ""},
	} {
		home, dir, code := t.TempDir(), t.TempDir(), t.TempDir()
		if err := os.MkdirAll(filepath.Join(home, "bin"), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(home, "bin", "canyon"), []byte("#!/bin/sh\necho \"$@\"\n"), 0o700); err != nil { //nolint:gosec // a stand-in binary the runner runs: it must be executable
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "turn-1.jsonl"), []byte(c.turn), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := personPromotes(context.Background(), home, dir, code, agentClaude); err != nil {
			t.Fatal(err)
		}
		got, err := os.ReadFile(filepath.Join(dir, personPromoteFile))
		if c.want == "" {
			if err == nil {
				t.Errorf("%s: the runner promoted as the person: %q", c.name, got)
			}
			continue
		}
		if string(got) != c.want {
			t.Errorf("%s: the person ran canyon %q, want %q", c.name, got, c.want)
		}
	}
}

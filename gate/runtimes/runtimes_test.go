package runtimes

import (
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"sigs.k8s.io/yaml"
)

// The data is the pins' (#211): every package it was read from is the one deploy/k8s/builds.yaml pins by digest, the
// same ones Canyon's builders carry, so a bump that moves a pin and does not read the dates again
// (go run ./internal/tools/runtimedates) fails here, never a review reading another builder's dates.
func TestTheDatesAreReadFromThePinnedBuildpacks(t *testing.T) {
	d, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile("../../deploy/k8s/builds.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var pinned []string
	for doc := range strings.SplitSeq(string(raw), "\n---\n") {
		var store struct {
			Kind string `json:"kind"`
			Spec struct {
				Sources []struct {
					Image string `json:"image"`
				} `json:"sources"`
			} `json:"spec"`
		}
		if err := yaml.Unmarshal([]byte(doc), &store); err != nil {
			t.Fatal(err)
		}
		for _, s := range store.Spec.Sources {
			if store.Kind == "ClusterStore" {
				pinned = append(pinned, s.Image)
			}
		}
	}
	for family := range Families {
		r, ok := d.Of(family)
		if !ok || !slices.Contains(pinned, r.Package) {
			t.Errorf("%s's dates were read from %q, which deploy/k8s/builds.yaml does not pin: read them again from the pins", family, r.Package)
		}
	}
}

// A line is the newest version a constraint allows, the default's with none; one no version matches, or a constraint
// that does not parse, is unknown, never supported; the next line is the newest still supported.
func TestALineIsTheOneTheBuildpackPicks(t *testing.T) {
	r := Runtime{Runtime: "node", Default: "24.*.*", Versions: []Version{
		{Version: "18.20.8", Ends: "2025-04-30T00:00:00Z"}, {Version: "22.23.5", Ends: "2027-04-30T00:00:00Z"},
		{Version: "24.22.3", Ends: "2028-04-30T00:00:00Z"}, {Version: "26.13.1"}}}
	for constraint, want := range map[string]string{"": "24", "22.x": "22", ">=18": "26", "v18.20.8": "18", "^22": "22"} {
		if l, ok := r.Resolve(constraint); !ok || l.Name != want {
			t.Errorf("%q: %+v %v, want the line %s", constraint, l, ok, want)
		}
	}
	for _, constraint := range []string{">=30", "lts/*", "net48"} {
		if l, ok := r.Resolve(constraint); ok {
			t.Errorf("%q resolved to %+v, want unknown", constraint, l)
		}
	}
	if l, _ := r.Resolve(">=26"); !l.Ends.IsZero() {
		t.Errorf("a version with no date reads %v, want none", l.Ends)
	}
	if next, ok := r.Next(time.Date(2026, 11, 29, 0, 0, 0, 0, time.UTC)); !ok || next != "24" {
		t.Errorf("the next line: %q %v, want 24, the newest with a date ahead", next, ok)
	}
}

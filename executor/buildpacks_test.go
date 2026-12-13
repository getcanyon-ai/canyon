package executor

import (
	"encoding/json"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// staticSite is the stack the table's web servers make, as an app's stack names it (runs.StackName).
const staticSite = "Static site"

// Canyon's one buildpack table (executor/buildpacks.json; #283) reads, and each row says at most one thing: a
// language, a web server or the Procfile's, by an id of the CNB shape and a name of the contract's shape, each once.
// A runtime is a language's. Each row names the stacks whose builds run it (#427), each a language the table names or
// Static site, its own among them: a language's row its language, a web server's Static site, the Procfile's every one.
func TestTheBuildpackTableSaysOneThingOfEachBuildpack(t *testing.T) {
	name := regexp.MustCompile(`^[A-Za-z0-9][ -~]{0,127}$`)
	seen := map[string]bool{}
	stacks := []string{staticSite}
	for _, b := range KnownBuildpacks {
		if b.Language != "" && !slices.Contains(stacks, b.Language) {
			stacks = append(stacks, b.Language)
		}
	}
	for id, b := range KnownBuildpacks {
		says := 0
		for _, one := range []bool{b.Language != "", b.Static, b.Procfile} {
			if one {
				says++
			}
		}
		if id != b.ID || !buildpackID.MatchString(id) || (b.Name != "" && !name.MatchString(b.Name)) || says > 1 || b.Runtime && b.Language == "" {
			t.Errorf("%s: %+v", id, b)
		}
		if b.Name != "" && seen[b.Name] {
			t.Errorf("%s: the name %q twice", id, b.Name)
		}
		seen[b.Name] = true
		own := map[bool]string{true: b.Language, false: staticSite}[b.Language != ""]
		if len(b.Stacks) == 0 || slices.ContainsFunc(b.Stacks, func(s string) bool { return !slices.Contains(stacks, s) }) ||
			(says == 1 && !b.Procfile && !slices.Contains(b.Stacks, own)) || (b.Procfile && len(b.Stacks) != len(stacks)) {
			t.Errorf("%s: stacks %q, of %q", id, b.Stacks, stacks)
		}
	}
	if len(KnownBuildpacks) == 0 {
		t.Fatal("the table is empty")
	}
}

// Ticking a stack approves every buildpack its builds can run (#427): for each Paketo group in the builder's order,
// every buildpack of each of its groups names the group's stack, so a build of a ticked stack passes stack.blessed.
// The groups were read from the builder at the pin read_at names (its io.buildpacks.buildpack.layers label): while
// the builder is pinned at another, read them again and give each new buildpack its row.
func TestTickingAStackApprovesEveryBuildpackItsBuildsRun(t *testing.T) {
	raw, err := os.ReadFile("testdata/paketo-groups.json")
	must(t, err)
	var read struct {
		ReadAt string                `json:"read_at"`
		Groups map[string][][]string `json:"groups"`
	}
	must(t, json.Unmarshal(raw, &read))
	if read.ReadAt != chosenFor["ubuntu-noble-builder"] {
		t.Errorf("the groups were read at %s and the builder is pinned at %s: read them again from its pulled image, "+
			`docker image inspect --format '{{index .Config.Labels "io.buildpacks.buildpack.layers"}}' <image> | `+
			`jq --arg at <pin> '{read_at: $at, groups: with_entries(select(.value | to_entries[0].value.order) | `+
			`.value |= (to_entries[0].value.order | map([.group[].id])))}'`, read.ReadAt, chosenFor["ubuntu-noble-builder"])
	}
	if len(read.Groups) == 0 {
		t.Fatal("no groups read")
	}
	for composite, groups := range read.Groups {
		b, ok := KnownBuildpacks[composite]
		stack := map[bool]string{true: b.Language, false: staticSite}[b.Language != ""]
		if !ok || b.Language == "" && !b.Static {
			t.Errorf("%s: the table names no stack for it", composite)
			continue
		}
		for _, group := range groups {
			for _, id := range group {
				if !slices.Contains(KnownBuildpacks[id].Stacks, stack) {
					t.Errorf("%s runs %s, and ticking %s doesn't approve it", composite, id, stack)
				}
			}
		}
	}
}

// The first buildpack a build ran that the table names a language or a web server for is the one that counts: a PHP
// app's group, whose web server comes after its runtime, is PHP; a static site Node built is Node.js; a Procfile
// alone, or ids the table doesn't know, are none.
func TestFirstKnownIsTheFirstLanguageOrWebServerABuildRan(t *testing.T) {
	for ids, want := range map[string]string{
		"paketo-buildpacks/ca-certificates paketo-buildpacks/node-engine paketo-buildpacks/npm-install":                   "Node.js",
		"paketo-buildpacks/ca-certificates paketo-buildpacks/php-dist paketo-buildpacks/composer paketo-buildpacks/httpd": "PHP",
		"paketo-buildpacks/node-engine paketo-buildpacks/npm-install paketo-buildpacks/nginx":                             "Node.js",
		"paketo-buildpacks/ca-certificates paketo-buildpacks/nginx paketo-buildpacks/source-removal":                      "static",
		"paketo-buildpacks/procfile":                             "",
		"acme/own-runtime acme/own-start":                        "",
		"paketo-buildpacks/bellsoft-liberica":                    "Java",
		"paketo-buildpacks/dotnet-core-sdk":                      ".NET",
		"paketo-buildpacks/mri paketo-buildpacks/bundle-install": "Ruby",
	} {
		b, ok := FirstKnown(strings.Fields(ids))
		got := b.Language
		if b.Static {
			got = "static"
		}
		if got != want || ok != (want != "") {
			t.Errorf("%s: %q %v, want %q", ids, got, ok, want)
		}
	}
}

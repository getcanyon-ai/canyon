package executor

import (
	"encoding/json"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// staticSite is the stack the table's web servers make, as an app's stack names it (runs.StackName); procfile is the
// Procfile's, approved on its own because a Procfile can start anything.
const (
	staticSite = "Static site"
	procfile   = "Procfile"
)

// Canyon's one buildpack table (executor/buildpacks.json; #283) reads, and each row says at most one thing: a
// language, a web server or the Procfile's, by an id of the CNB shape and a name of the contract's shape, each once.
// A runtime is a language's. Each row names the stacks whose builds run it (#427), each a language the table names,
// Static site or Procfile, its own among them: a language's row its language, a web server's Static site, and the
// Procfile's Procfile alone, so that no language's tick approves what can start any app.
func TestTheBuildpackTableSaysOneThingOfEachBuildpack(t *testing.T) {
	name := regexp.MustCompile(`^[A-Za-z0-9][ -~]{0,127}$`)
	seen := map[string]bool{}
	stacks := []string{staticSite, procfile}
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
			(says == 1 && !b.Procfile && !slices.Contains(b.Stacks, own)) || b.Procfile != slices.Equal(b.Stacks, []string{procfile}) {
			t.Errorf("%s: stacks %q, of %q", id, b.Stacks, stacks)
		}
	}
	if len(KnownBuildpacks) == 0 {
		t.Fatal("the table is empty")
	}
}

// Ticking a stack approves every buildpack its builds can run (#427): for each Paketo group in the builder's order,
// every buildpack of each of its groups names the group's stack, but the Procfile's, approved on its own, so a build
// of a ticked stack without a Procfile passes stack.blessed. The groups were read from the builder at the pin read_at
// names (its io.buildpacks.buildpack.layers label): while the builder is pinned at another, read them again and give
// each new buildpack its row.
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
				if !KnownBuildpacks[id].Procfile && !slices.Contains(KnownBuildpacks[id].Stacks, stack) {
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
		"paketo-buildpacks/jvm-vendors":                          "Java",
		"paketo-buildpacks/bellsoft-liberica":                    "Java", // in images built before jvm-vendors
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

// shared are the buildpacks more than one stack names, so that one stack's tick approves them for a build of another:
// none of them starts an app, which would let that build pass as the ticked stack, but nginx and httpd, the web
// servers a static site runs and PHP's groups run as PHP's own server. The Procfile's, which can start anything, is
// approved on its own (#427).
var shared = []string{
	"paketo-buildpacks/ca-certificates", "paketo-buildpacks/environment-variables", "paketo-buildpacks/image-labels",
	"paketo-buildpacks/watchexec", "paketo-buildpacks/tini", "paketo-buildpacks/node-engine", "paketo-buildpacks/cpython",
	"paketo-buildpacks/yarn", "paketo-buildpacks/yarn-install", "paketo-buildpacks/npm-install",
	"paketo-buildpacks/node-run-script", "paketo-buildpacks/nginx", "paketo-buildpacks/httpd",
}

// A buildpack more than one stack names is one of shared: one that can start an app never is, unless it is that
// stack's own, so ticking a stack never passes a build that starts as another.
func TestOnlyWhatStartsNoAppIsShared(t *testing.T) {
	for id, b := range KnownBuildpacks {
		if len(b.Stacks) > 1 && !slices.Contains(shared, id) {
			t.Errorf("%s is under %q: if it starts no app, list it in shared; else name its own stack alone", id, b.Stacks)
		}
	}
}

package executor

import (
	"regexp"
	"strings"
	"testing"
)

// Canyon's one buildpack table (executor/buildpacks.json; #283) reads, and each row says one thing: a language, a
// web server or the Procfile's, by an id of the CNB shape and a name of the contract's shape, each once. A runtime
// is a language's.
func TestTheBuildpackTableSaysOneThingOfEachBuildpack(t *testing.T) {
	name := regexp.MustCompile(`^[A-Za-z0-9][ -~]{0,127}$`)
	seen := map[string]bool{}
	for id, b := range KnownBuildpacks {
		says := 0
		for _, one := range []bool{b.Language != "", b.Static, b.Procfile} {
			if one {
				says++
			}
		}
		if id != b.ID || !buildpackID.MatchString(id) || (b.Name != "" && !name.MatchString(b.Name)) || says != 1 || b.Runtime && b.Language == "" {
			t.Errorf("%s: %+v", id, b)
		}
		if b.Name != "" && seen[b.Name] {
			t.Errorf("%s: the name %q twice", id, b.Name)
		}
		seen[b.Name] = true
	}
	if len(KnownBuildpacks) == 0 {
		t.Fatal("the table is empty")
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

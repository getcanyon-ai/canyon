package executor

import (
	_ "embed"
	"encoding/json"
)

// buildpacksJSON is Canyon's one table of the buildpacks its builders run (#283): which language each brings, which
// serve a static site, which is the Procfile's, which hold a runtime a rebuild names, and which stacks' builds run it
// (#427). The dashboard reads the same file. An id not in it names nothing, never a guess at its words.
//
//go:embed buildpacks.json
var buildpacksJSON []byte

// KnownBuildpack is one row of the table, by its CNB id and, for the ones a builder's order names, the name Paketo
// gives it.
type KnownBuildpack struct {
	ID       string `json:"id"`
	Name     string `json:"name,omitempty"`
	Language string `json:"language,omitempty"` // the language it brings, as people name it
	Static   bool   `json:"static,omitempty"`   // a web server: what serves a static site
	Procfile bool   `json:"procfile,omitempty"` // the Procfile's: a command, no language
	Runtime  bool   `json:"runtime,omitempty"`  // its layer holds the language's runtime, which a rebuild names
	// Stacks are the stacks whose Paketo group can run it, each a language the table names or Static site, the web
	// servers' (#427): ticking a stack under Approved stacks only approves every buildpack that names it, by id, so a
	// build of that stack passes stack.blessed. Read from the groups at the builder's pin (testdata/paketo-groups.json).
	// The Procfile's is Procfile alone: a Procfile can start anything, so no language's tick approves it.
	Stacks []string `json:"stacks"`
}

// KnownBuildpacks is the table by id.
var KnownBuildpacks = func() map[string]KnownBuildpack {
	var rows []KnownBuildpack
	if err := json.Unmarshal(buildpacksJSON, &rows); err != nil {
		panic("executor/buildpacks.json: " + err.Error()) // the embedded file, held by its test
	}
	out := make(map[string]KnownBuildpack, len(rows))
	for _, b := range rows {
		out[b.ID] = b
	}
	return out
}()

// FirstKnown is the first of ids, in the order a build ran them, that the table names a language or a web server for.
func FirstKnown(ids []string) (KnownBuildpack, bool) {
	for _, id := range ids {
		if b, ok := KnownBuildpacks[id]; ok && (b.Language != "" || b.Static) {
			return b, true
		}
	}
	return KnownBuildpack{}, false
}

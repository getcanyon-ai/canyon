package gate

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/getcanyon-ai/canyon/gate/finding"
	"github.com/getcanyon-ai/canyon/gate/policy"
)

// atReview is the review's time the tests read support dates against: after PHP 8.3's, Python 3.10's and Node.js
// 20's ended, before Node.js 22's.
var atReview = time.Date(2026, 11, 29, 9, 0, 0, 0, time.UTC)

// runtimeScanDir is the scanners' run over the app in dir under the rule's state at atReview: the rule's results, and
// every note of the run naming it.
func runtimeScanDir(t *testing.T, dir string, state policy.State) ([]finding.Result, []string, finding.Log) {
	t.Helper()
	was := now
	now = func() time.Time { return atReview }
	t.Cleanup(func() { now = was })
	snap, err := (&policy.Builder{}).Build(nil)
	if err != nil {
		t.Fatal(err)
	}
	if snap, err = policy.WithStates(snap, map[string]policy.State{RuntimeRule: state}); err != nil {
		t.Fatal(err)
	}
	log, err := Scanners(dir, snap, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	run := log.Runs[0]
	results := slices.DeleteFunc(slices.Clone(run.Results), func(r finding.Result) bool { return r.RuleID != RuntimeRule })
	var notes []string
	for _, inv := range run.Invocations {
		for _, n := range inv.ToolExecutionNotifications {
			if strings.Contains(n.Message.Text, RuntimeRule) {
				notes = append(notes, n.Level+" "+n.Message.Text)
			}
		}
	}
	return results, notes, log
}

func runtimeScan(t *testing.T, files map[string]string) []finding.Result {
	t.Helper()
	dir := t.TempDir()
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	results, _, _ := runtimeScanDir(t, dir, policy.Advisory)
	return results
}

// The fixture apps (contracts/finding.md, stack.runtime-supported; #211, #519): a .NET app on net8.0, a line Canyon's
// builder no longer ships, and a Node.js app on 20, past its support date, each get one advisory finding, on the span
// that names the version, naming the newest supported line Canyon's builder ships; one on net10.0 gets none, nothing
// it carries says "not checked", and its run counts nothing.
func TestRuntimeAnAppPastItsSupportDateIsOneFinding(t *testing.T) {
	for _, c := range []struct {
		dir, title, problem, fix, uri string
		line                          int
	}{
		{"must-fail", "Canyon's builder no longer ships .NET 8", "Canyon's builder no longer ships .NET 8: move to .NET 11",
			"Change the TargetFramework in claims-api.csproj to .NET 11, then deploy again.", "claims-api.csproj", 4},
		{"must-fail-past-date", "Node.js 20 support ended on 30 Apr 2026", "Node.js 20 support ended on 30 Apr 2026: move to Node.js 26",
			"Change engines.node in package.json to Node.js 26, then deploy again.", "package.json", 5},
	} {
		results, notes, _ := runtimeScanDir(t, filepath.Join("testdata", RuntimeRule, c.dir), policy.Advisory)
		if len(results) != 1 || len(notes) != 0 {
			t.Fatalf("%s: %d results, notes %q; want one result", c.dir, len(results), notes)
		}
		r, f := results[0], results[0].Properties.Canyon
		loc := r.Locations[0].PhysicalLocation
		if f.Title != c.title || f.Problem != c.problem || loc.ArtifactLocation.URI != c.uri || loc.Region.StartLine != c.line ||
			f.Fix != c.fix || f.PolicyName != "No runtime past its support date" {
			t.Errorf("%s: the finding: %q, %q at %s:%d, fix %q, under %q", c.dir, f.Title, f.Problem, loc.ArtifactLocation.URI, loc.Region.StartLine, f.Fix, f.PolicyName)
		}
		if results, _, _ := runtimeScanDir(t, filepath.Join("testdata", RuntimeRule, c.dir), policy.Blocking); len(results) != 1 || results[0].Properties.Canyon.Severity != finding.High {
			t.Errorf("%s: made Blocking, the finding is a high one, which blocks there: %+v", c.dir, results)
		}
		if results, _, _ := runtimeScanDir(t, filepath.Join("testdata", RuntimeRule, c.dir), policy.Off); len(results) != 0 {
			t.Errorf("%s: the rule off, still %d results", c.dir, len(results))
		}
	}
	results, notes, log := runtimeScanDir(t, filepath.Join("testdata", RuntimeRule, "must-pass"), policy.Advisory)
	if blocking, warnings := finding.Count(log); len(results) != 0 || len(notes) != 0 || blocking != 0 || warnings != 0 {
		t.Errorf("a .NET 10 app: %d results, notes %q, %d blocking, %d warnings; want none", len(results), notes, blocking, warnings)
	}
}

// A project file that is not valid UTF-8 (#492): macOS's tar packs a ._rt.csproj of extended attributes beside
// rt.csproj, first in path order, as the buildpack globs them. It does not parse, so its run says which file and is
// never a pass, at line 1, columns 1–2, nothing of the file shown: never "Canyon itself failed".
func TestRuntimeAProjectFileNotUTF8IsNamed(t *testing.T) {
	dir := t.TempDir()
	for name, body := range map[string]string{
		"._rt.csproj":  "\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X        \x00\x02\x00\x00\x00\x09\x00\x00\x002\xff\xfe\x80com.apple.provenance\x00\xc3",
		"._Program.cs": "\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X        \xff\xfe\x80\x00",
		"rt.csproj":    `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>`,
		"Program.cs":   "var app = WebApplication.Create(args);\napp.MapGet(\"/\", () => \"ok\");\napp.Run();\n",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	results, _, log := runtimeScanDir(t, dir, policy.Advisory)
	if err := log.Validate(); err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		t.Fatalf("%d results, want one", len(results))
	}
	c, loc := results[0].Properties.Canyon, results[0].Locations[0].PhysicalLocation
	if c.Problem != "could not check: ._rt.csproj does not parse, so Canyon can't tell which .NET it builds on" || loc.ArtifactLocation.URI != "._rt.csproj" {
		t.Errorf("the finding: %q at %s", c.Problem, loc.ArtifactLocation.URI)
	}
	if g := loc.Region; g.StartLine != 1 || g.StartColumn != 1 || g.EndLine != 1 || g.EndColumn != 2 || g.Snippet.Text != "••••" {
		t.Errorf("the region: %d:%d–%d:%d %q, want 1:1–1:2, the mask alone", g.StartLine, g.StartColumn, g.EndLine, g.EndColumn, g.Snippet.Text)
	}
}

// Each runtime, its line as the buildpack picks it: a declaration's newest matching version, project.toml's build
// environment before any manifest, the buildpack's default with none; PHP's date is Canyon's builder's, never PHP's
// own end of support. A line the data holds and still supports has no finding at all, never a could-not-check.
func TestRuntimeEachFamilyItsLine(t *testing.T) {
	for name, c := range map[string]struct {
		files map[string]string
		want  string // the problem, "" for no result
	}{
		"a Node 22 app":                 {map[string]string{"package.json": `{"name": "a", "engines": {"node": "22.x"}}`, "server.js": ""}, ""},
		"a Node app naming no version":  {map[string]string{"package.json": `{"name": "a"}`}, ""},
		"a Node 20 app":                 {map[string]string{"package.json": `{"name": "a", "engines": {"node": "^20.10"}}`}, "Node.js 20 support ended on 30 Apr 2026: move to Node.js 26"},
		"a Node range, its newest line": {map[string]string{"package.json": `{"name": "a", "engines": {"node": ">=18"}}`}, ""},
		"an .nvmrc":                     {map[string]string{"package.json": `{"name": "a"}`, ".nvmrc": "v18.20.8\n"}, "Canyon's builder no longer ships Node.js 18: move to Node.js 26"},
		"a Node 18 range":               {map[string]string{"package.json": `{"name": "a", "engines": {"node": "^18"}}`}, "Canyon's builder no longer ships Node.js 18: move to Node.js 26"},
		"a Node 18 range it can't name": {map[string]string{"package.json": `{"name": "a", "engines": {"node": "~18.2"}}`}, "could not check: Canyon's builder ships no Node.js that ~18.2 names"},
		"project.toml before package.json": {map[string]string{"package.json": `{"name": "a", "engines": {"node": "22"}}`,
			"project.toml": "[[io.buildpacks.build.env]]\nname = \"BP_NODE_VERSION\"\nvalue = \"20.*\"\n"}, "Node.js 20 support ended on 30 Apr 2026: move to Node.js 26"},
		"a PHP 8.3 app":             {map[string]string{"composer.json": `{"require": {"php": "8.3.*"}}`}, "Canyon's builder stops shipping PHP 8.3 on 23 Nov 2026: move to PHP 8.5"},
		"a PHP app, ^8.3":           {map[string]string{"composer.json": `{"require": {"php": "^8.3"}}`}, ""},
		"a Python app, its default": {map[string]string{"requirements.txt": "flask==3.1.0\n"}, ""},
		"a Python 3.10 app": {map[string]string{"requirements.txt": "flask==3.1.0\n", "project.toml": "[[build.env]]\nname = \"BP_CPYTHON_VERSION\"\nvalue = \"3.10.*\"\n"},
			"Python 3.10 support ended on 1 Oct 2026: move to Python 3.15"},
		"a Python 3.9 app": {map[string]string{"requirements.txt": "flask==3.1.0\n", "project.toml": "[[build.env]]\nname = \"BP_CPYTHON_VERSION\"\nvalue = \"3.9.*\"\n"},
			"Canyon's builder no longer ships Python 3.9: move to Python 3.15"},
		"a .NET 9 app": {map[string]string{"api.csproj": "<Project><PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>"},
			"Canyon's builder no longer ships .NET 9: move to .NET 11"},
		"Ruby builds first":            {map[string]string{"Gemfile": "source 'https://rubygems.org'\n", "package.json": `{"engines": {"node": "18"}}`}, ""},
		"Python builds before Node.js": {map[string]string{"requirements.txt": "", "package.json": `{"engines": {"node": "18"}}`}, ""},
		"a Go app":                     {map[string]string{"go.mod": "module a\n"}, ""},
		"a Node line Canyon's builder ships none of": {map[string]string{"package.json": `{"engines": {"node": ">=30"}}`},
			"could not check: Canyon's builder ships no Node.js that >=30 names"},
		"a project file that does not parse": {map[string]string{"api.csproj": "<Project><PropertyGroup>"},
			"could not check: api.csproj does not parse, so Canyon can't tell which .NET it builds on"},
		".NET Framework": {map[string]string{"api.csproj": "<Project><PropertyGroup><TargetFramework>net48</TargetFramework></PropertyGroup></Project>"},
			"could not check: Canyon's builder ships no .NET that net48 names"},
	} {
		results := runtimeScan(t, c.files)
		var got string
		if len(results) > 1 {
			t.Errorf("%s: %d results, want one at most", name, len(results))
		}
		if len(results) == 1 {
			got = results[0].Properties.Canyon.Problem
		}
		if got != c.want {
			t.Errorf("%s: %q, want %q", name, got, c.want)
		}
	}
}

// The line a run records is the line the rule resolves, whatever the rule's state: a declaration's newest matching
// version, project.toml's build environment before any manifest, the buildpack's default with none. A runtime the rule
// reads no date for, a line the builder no longer ships or never shipped, and a declaration Canyon can't read record
// nothing, never a guess (#400).
func TestRuntimeLineIsTheLineTheRuleResolves(t *testing.T) {
	for name, c := range map[string]struct {
		files        map[string]string
		family, line string
	}{
		"a Node 22 app":                {map[string]string{"package.json": `{"name": "a", "engines": {"node": "22.x"}}`}, "node", "22"},
		"a Node 20 app, past its date": {map[string]string{"package.json": `{"name": "a", "engines": {"node": "^20.10"}}`}, "node", "20"},
		"a Node app naming no version": {map[string]string{"package.json": `{"name": "a"}`}, "node", "26"},
		"project.toml before package.json": {map[string]string{"package.json": `{"name": "a", "engines": {"node": "22"}}`,
			"project.toml": "[[io.buildpacks.build.env]]\nname = \"BP_NODE_VERSION\"\nvalue = \"20.*\"\n"}, "node", "20"},
		"a PHP 8.3 app": {map[string]string{"composer.json": `{"require": {"php": "8.3.*"}}`}, "php", "8.3"},
		"a Python 3.10 app": {map[string]string{"requirements.txt": "flask==3.1.0\n", "project.toml": "[[build.env]]\nname = \"BP_CPYTHON_VERSION\"\nvalue = \"3.10.*\"\n"},
			"python", "3.10"},
		"a .NET 10 app":                      {map[string]string{"api.csproj": "<Project><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>"}, "dotnet", "10"},
		"a line the builder no longer ships": {map[string]string{"package.json": `{"engines": {"node": "^18"}}`}, "", ""},
		"a line the builder never shipped":   {map[string]string{"package.json": `{"engines": {"node": ">=30"}}`}, "", ""},
		"a project file that does not parse": {map[string]string{"api.csproj": "<Project><PropertyGroup>"}, "", ""},
		"Ruby builds first":                  {map[string]string{"Gemfile": "source 'https://rubygems.org'\n", "package.json": `{"engines": {"node": "22"}}`}, "", ""},
		"a Go app":                           {map[string]string{"go.mod": "module a\n"}, "", ""},
	} {
		dir := t.TempDir()
		for file, body := range c.files {
			if err := os.WriteFile(filepath.Join(dir, file), []byte(body), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		tree, err := Walk(dir)
		if err != nil {
			t.Fatal(err)
		}
		if family, line := RuntimeLine(tree); family != c.family || line != c.line {
			t.Errorf("%s: %q %q, want %q %q", name, family, line, c.family, c.line)
		}
	}
}

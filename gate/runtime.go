package gate

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pelletier/go-toml/v2"

	"github.com/getcanyon-ai/canyon/gate/finding"
	"github.com/getcanyon-ai/canyon/gate/policy"
	"github.com/getcanyon-ai/canyon/gate/runtimes"
)

// RuntimeRule is the rule the scanners' run reads from the package's runtime manifests itself, no tool filling it
// (contracts/finding.md, stack.runtime-supported; #211).
const RuntimeRule = "stack.runtime-supported"

// now is the review's time, which a support date is read against; a variable so a test can move it.
var now = time.Now

// declared is where an app names its runtime's version: the file, the span of the name, and the constraint; a
// zero declared is no file naming one, which builds the buildpack's default.
type declared struct {
	file       string
	at         finding.Span
	constraint string
	where      string // the declaration in words, for the fix: "BP_NODE_VERSION in project.toml"
	unread     string // why the file names no version Canyon can read, its could-not-check reason; "" when it does
	manifest   string // with no file naming a version, the family's manifest, which a finding sits on, at its first line
}

// Runtime is stack.runtime-supported over tree: while the rule is on, the result of an app whose runtime line —
// the one its builder's order builds first, at the version its declaration or the buildpack's default picks — is past
// the day the pinned buildpack stops supporting it, older than every line the builder still ships, or unknown to the
// data (contracts/finding.md).
func Runtime(tree Tree, snap policy.Snapshot) ([]finding.Result, error) {
	i := slices.IndexFunc(snap.Rules, func(r policy.Rule) bool { return r.ID == RuntimeRule })
	if i < 0 || !snap.Rules[i].On() {
		return nil, nil
	}
	rule := snap.Rules[i]
	family, decl, err := builtRuntime(tree)
	if err != nil || family == "" {
		return nil, err
	}
	data, loadErr := runtimes.Load()
	f := runtimes.Families[family]
	r, held := data.Of(family)
	var line runtimes.Line
	known := false
	if loadErr == nil && held && decl.unread == "" {
		line, known = r.Resolve(decl.constraint)
	}
	at := decl.at
	if decl.file == "" { // the buildpack's default: at the family's manifest, its first line
		if at, err = firstLine(tree, decl.manifest); err != nil {
			return nil, err
		}
	}
	src, err := tree.Read(at.URI)
	if err != nil {
		return nil, err
	}
	hidden := !utf8.Valid(src) // a file with no line to show is named at the placeholder, hidden whole (contracts/finding.md)
	if hidden {
		at = finding.Span{URI: at.URI, StartLine: 1, StartColumn: 1, EndLine: 1, EndColumn: 2, Lines: []string{"•"}}
	}
	next, ok := r.Next(now())
	nextName := "a line its vendor still supports"
	if !f.Vendor {
		nextName = "a line Canyon's builder still ships"
	}
	if ok {
		nextName = f.Name + " " + next
	}
	if !known && decl.unread == "" && loadErr == nil && held && ok {
		if gone, dropped := r.Dropped(decl.constraint); dropped {
			title := "Canyon's builder no longer ships " + f.Name + " " + gone
			return result(rule, finding.Input{Title: title,
				Problem:          title + ": move to " + nextName,
				Fix:              fix(decl, nextName),
				RequiredEndState: "The app builds on " + nextName + ".",
				DoNot:            []string{"remove the version from " + decl.where + " just to get past this finding"},
				Location:         at, Hidden: hidden})
		}
	}
	if !known || line.Ends.IsZero() {
		why := decl.unread
		switch {
		case why != "":
		case known:
			why = "Canyon's builder names no support date for " + f.Name + " " + line.Name
		case decl.constraint != "":
			why = "Canyon's builder ships no " + f.Name + " that " + decl.constraint + " names"
		default:
			why = "Canyon's builder names no support date for " + f.Name + " at its default version"
		}
		return result(rule, finding.Input{Title: "Canyon could not check " + f.Name + "'s support date",
			Problem:          "could not check: " + why,
			Fix:              "Name a " + f.Name + " version Canyon's builder ships, such as " + nextName + ", in " + decl.where + ".",
			RequiredEndState: "The app builds on a " + f.Name + " line Canyon's builder names a support date for.",
			DoNot:            []string{"remove the version from " + decl.where + " just to get past this finding"},
			Location:         at, Hidden: hidden})
	}
	if line.Ends.After(now()) {
		return nil, nil
	}
	ended := f.Name + " " + line.Name + " support ended on " + line.Ends.Format("2 Jan 2006")
	if !f.Vendor {
		ended = "Canyon's builder stops shipping " + f.Name + " " + line.Name + " on " + line.Ends.Format("2 Jan 2006")
	}
	return result(rule, finding.Input{Title: ended,
		Problem:          ended + ": move to " + nextName,
		Fix:              fix(decl, nextName),
		RequiredEndState: "The app builds on " + nextName + ".",
		DoNot:            []string{"pin an older " + f.Name + " " + line.Name + " version to quiet this finding"},
		Location:         at, Hidden: hidden})
}

// RuntimeLine is the runtime the builder builds tree with and the line Runtime resolves it to, whether or not the rule
// is on: what a run records (contracts/routes.md, runtimes_seen). Both "" when Runtime would resolve none — a runtime it
// reads no date for, a declaration it cannot read, a version no line of the builder's matches, or data or a file that
// does not read — never a guess.
func RuntimeLine(tree Tree) (family, line string) {
	family, decl, err := builtRuntime(tree)
	if err != nil || family == "" || decl.unread != "" {
		return "", ""
	}
	data, err := runtimes.Load()
	r, held := data.Of(family)
	if err != nil || !held {
		return "", ""
	}
	l, known := r.Resolve(decl.constraint)
	if !known {
		return "", ""
	}
	return family, l.Name
}

func result(rule policy.Rule, in finding.Input) ([]finding.Result, error) {
	in.Rule, in.Severity = finding.Rule{ID: rule.ID, Name: rule.Name}, finding.High
	res, err := finding.New(in)
	if err != nil {
		return nil, err
	}
	return []finding.Result{res}, nil
}

// fix is the finding's fix: the declaration changed to next, or, on the buildpack's default, next named where the
// buildpack reads a version.
func fix(d declared, next string) string {
	if d.file == "" {
		return "Name " + next + " in " + d.where + ", then deploy again."
	}
	return "Change " + d.where + " to " + next + ", then deploy again."
}

// families is the builder's order over the runtimes Canyon builds, as deploy/k8s/builds.yaml's ClusterBuilder lists
// them, each with the root files its buildpack detects: the first whose files the package holds is the app's runtime,
// and one Canyon reads no date for (Ruby, Go, Java) ends the search with none (contracts/finding.md).
var families = []struct {
	runtime string // "" for one the rule reads no date for
	files   []string
	env     string
}{
	{files: []string{"Gemfile"}},
	{runtime: "dotnet", env: "BP_DOTNET_FRAMEWORK_VERSION"},
	{files: []string{"go.mod"}},
	{runtime: "python", files: []string{"requirements.txt", "setup.py", "Pipfile", "pyproject.toml", "environment.yml"}, env: "BP_CPYTHON_VERSION"},
	{runtime: "php", files: []string{"composer.json"}, env: "BP_PHP_VERSION"},
	{files: []string{"pom.xml", "build.gradle", "build.gradle.kts"}},
	{runtime: "node", files: []string{"package.json", ".nvmrc", ".node-version"}, env: "BP_NODE_VERSION"},
}

// builtRuntime is the runtime the builder builds the package with, and where its version is named; "" for one the rule
// reads no date for. A project.toml's build environment names a version before any manifest, as Paketo reads it.
func builtRuntime(tree Tree) (string, declared, error) {
	env, envAt, err := buildEnv(tree)
	if err != nil {
		return "", declared{}, err
	}
	root := map[string]bool{}
	for _, f := range tree.Files() {
		if !strings.Contains(f, "/") {
			root[f] = true
		}
	}
	for _, fam := range families {
		holds := fam.env != "" && env[fam.env] != "" || slices.ContainsFunc(fam.files, func(f string) bool { return root[f] })
		if fam.runtime == "dotnet" {
			holds = holds || slices.ContainsFunc(tree.Files(), dotnetProject)
		}
		if !holds {
			continue
		}
		if fam.runtime == "" {
			return "", declared{}, nil
		}
		if v, ok := env[fam.env]; ok && v != "" {
			at := envAt[fam.env]
			return fam.runtime, declared{file: "project.toml", at: at, constraint: v, where: fam.env + " in project.toml"}, nil
		}
		d, err := manifestVersion(tree, fam.runtime, root)
		return fam.runtime, d, err
	}
	return "", declared{}, nil
}

// dotnetProject is a project file at the package's root, as the .NET buildpack builds one.
func dotnetProject(f string) bool {
	return !strings.Contains(f, "/") && slices.Contains([]string{".csproj", ".fsproj", ".vbproj"}, path.Ext(f))
}

// manifestVersion is where runtime's manifest names its version, as its buildpack reads it, zero for none: the default.
func manifestVersion(tree Tree, runtime string, root map[string]bool) (declared, error) {
	switch runtime {
	case "dotnet":
		for _, f := range tree.Files() {
			if dotnetProject(f) {
				return targetFramework(tree, f)
			}
		}
	case "node":
		if root["package.json"] {
			d, err := jsonVersion(tree, "package.json", "engines", "node", "engines.node in package.json")
			if err != nil || d.file != "" {
				return d, err
			}
		}
		for _, f := range []string{".nvmrc", ".node-version"} {
			if root[f] {
				return firstLineVersion(tree, f)
			}
		}
		return declared{where: "engines.node in package.json", manifest: firstOf(root, families[6].files)}, nil
	case "php":
		d, err := jsonVersion(tree, "composer.json", "require", "php", "require.php in composer.json")
		if err != nil || d.file != "" {
			return d, err
		}
		return declared{where: "require.php in composer.json", manifest: "composer.json"}, nil
	case "python":
		return declared{where: "BP_CPYTHON_VERSION in project.toml", manifest: firstOf(root, families[3].files)}, nil
	}
	return declared{}, errors.New("gate: no manifest of " + runtime)
}

// buildEnv is a root project.toml's build environment, each name's value and span, from either version of the project
// descriptor ([[io.buildpacks.build.env]], or [[build.env]] before it). None without the file.
func buildEnv(tree Tree) (map[string]string, map[string]finding.Span, error) {
	if !slices.Contains(tree.Files(), "project.toml") {
		return nil, nil, nil
	}
	src, err := tree.Read("project.toml")
	if err != nil {
		return nil, nil, err
	}
	type env struct{ Name, Value string }
	var doc struct {
		IO struct {
			Buildpacks struct {
				Build struct {
					Env []env `toml:"env"`
				} `toml:"build"`
			} `toml:"buildpacks"`
		} `toml:"io"`
		Build struct {
			Env []env `toml:"env"`
		} `toml:"build"`
	}
	if toml.Unmarshal(src, &doc) != nil {
		return nil, nil, nil // a project.toml that does not parse names nothing here: Paketo refuses it before any version
	}
	vals, spans := map[string]string{}, map[string]finding.Span{}
	for _, e := range append(doc.Build.Env, doc.IO.Buildpacks.Build.Env...) {
		vals[e.Name] = e.Value
		if i := bytes.Index(src, []byte(e.Name)); i >= 0 {
			spans[e.Name] = spanOf("project.toml", src, i, i+len(e.Name))
		}
	}
	return vals, spans, nil
}

// targetFramework is the TargetFramework a .NET project file names, as an XML parser reads it, the newest of its
// TargetFrameworks when it names several: "net8.0" is the line 8. A file the parser refuses, or one naming none,
// names no version Canyon can read.
func targetFramework(tree Tree, f string) (declared, error) {
	src, err := tree.Read(f)
	if err != nil {
		return declared{}, err
	}
	where := "the TargetFramework in " + f
	dec := xml.NewDecoder(bytes.NewReader(src))
	var best declared
	bestMajor := -1
	for {
		start := dec.InputOffset()
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return declared{file: f, at: firstSpan(f, src), where: where, unread: f + " does not parse, so Canyon can't tell which .NET it builds on"}, nil
		}
		el, ok := tok.(xml.StartElement)
		if !ok || el.Name.Local != "TargetFramework" && el.Name.Local != "TargetFrameworks" {
			continue
		}
		var text string
		if dec.DecodeElement(&text, &el) != nil {
			continue
		}
		at := spanOf(f, src, int(start), int(dec.InputOffset()))
		for _, tfm := range strings.Split(text, ";") {
			tfm = strings.TrimSpace(tfm)
			major, ok := tfmMajor(tfm)
			if !ok {
				if bestMajor < 0 && best.file == "" {
					best = declared{file: f, at: at, constraint: tfm, where: where}
				}
				continue
			}
			if major > bestMajor {
				best, bestMajor = declared{file: f, at: at, constraint: strconv.Itoa(major) + ".*", where: where}, major
			}
		}
	}
	if best.file == "" {
		return declared{file: f, at: firstSpan(f, src), where: where, unread: f + " names no TargetFramework, so Canyon can't tell which .NET it builds on"}, nil
	}
	return best, nil
}

// tfmMajor is a target framework moniker's runtime major: net8.0 and netcoreapp3.1 name theirs; anything else (net48,
// netstandard2.0) is no .NET Canyon's builder ships.
func tfmMajor(tfm string) (int, bool) {
	rest, ok := strings.CutPrefix(tfm, "netcoreapp")
	if !ok {
		rest, ok = strings.CutPrefix(tfm, "net")
	}
	major, _, dotted := strings.Cut(rest, ".")
	n, err := strconv.Atoi(major)
	return n, ok && dotted && err == nil && n > 0
}

// jsonVersion is the string at object.key in file, as a JSON decoder reads it, located at object's key.
func jsonVersion(tree Tree, file, object, key, where string) (declared, error) {
	src, err := tree.Read(file)
	if err != nil {
		return declared{}, err
	}
	var doc map[string]json.RawMessage
	if json.Unmarshal(src, &doc) != nil || doc == nil {
		return declared{file: file, at: firstSpan(file, src), where: where, unread: file + " is not valid JSON, so Canyon can't tell which version it names"}, nil
	}
	var inner map[string]json.RawMessage
	var v string
	if json.Unmarshal(doc[object], &inner) != nil || json.Unmarshal(inner[key], &v) != nil {
		return declared{}, nil
	}
	return declared{file: file, at: keySpan(file, src, object), constraint: v, where: where}, nil
}

// firstLineVersion is a version file's first line: .nvmrc, .node-version.
func firstLineVersion(tree Tree, f string) (declared, error) {
	src, err := tree.Read(f)
	if err != nil {
		return declared{}, err
	}
	line, _, _ := bytes.Cut(src, []byte("\n"))
	return declared{file: f, at: firstSpan(f, src), constraint: strings.TrimSpace(string(line)), where: f}, nil
}

// firstOf is the first of files the package's root holds.
func firstOf(root map[string]bool, files []string) string {
	i := slices.IndexFunc(files, func(f string) bool { return root[f] })
	if i < 0 {
		return ""
	}
	return files[i]
}

func firstLine(tree Tree, f string) (finding.Span, error) {
	src, err := tree.Read(f)
	if err != nil {
		return finding.Span{}, err
	}
	return firstSpan(f, src), nil
}

func firstSpan(f string, src []byte) finding.Span {
	end := bytes.IndexByte(src, '\n')
	if end < 0 {
		end = len(src)
	}
	return spanOf(f, src, 0, max(end, min(1, len(src))))
}

// keySpan is the span of object's top-level key in src, quotes included, else of its opening brace, as the JSON
// decoder reads them.
func keySpan(f string, src []byte, object string) finding.Span {
	dec := json.NewDecoder(bytes.NewReader(src))
	_, _ = dec.Token()
	start, end := int(dec.InputOffset())-1, int(dec.InputOffset())
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			break
		}
		if key == object {
			end = int(dec.InputOffset())
			start = bytes.LastIndexByte(src[:end-1], '"')
			break
		}
		var skip json.RawMessage
		if dec.Decode(&skip) != nil {
			break
		}
	}
	return spanOf(f, src, start, end)
}

// spanOf is src's bytes start to end as a span on start's line, the snippet that line.
func spanOf(f string, src []byte, start, end int) finding.Span {
	start = max(0, min(start, len(src)))
	lineStart := bytes.LastIndexByte(src[:start], '\n') + 1
	lineEnd := len(src)
	if n := bytes.IndexByte(src[start:], '\n'); n >= 0 {
		lineEnd = start + n
	}
	end = max(start+1, min(end, lineEnd))
	n := bytes.Count(src[:start], []byte("\n")) + 1
	col := len([]rune(string(src[lineStart:start]))) + 1
	return finding.Span{URI: f, StartLine: n, StartColumn: col, EndLine: n, EndColumn: col + len([]rune(string(src[start:min(end, len(src))]))),
		Lines: []string{strings.TrimSuffix(string(src[lineStart:lineEnd]), "\r")}}
}

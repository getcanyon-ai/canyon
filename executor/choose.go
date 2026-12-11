package executor

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// The Node builder's first condition (contracts/executor.md, A Node app builds on Canyon's Node builder): the tree and
// its build environment carry nothing that could make a buildpack group the full builder orders before nodejs pass.
// Every entry below was read from those groups' detect code at the pins chosenFor names (#174, #165): entry names and
// globs, and build variables set at all, never their values. It is a superset: a tree it can't rule out builds on
// canyon-builder, which then decides as it always did. It never names the app's language.

// chosenFor is what the lists below were read for: the full builder's pin (its order) and each buildpack group's,
// ruby to java before nodejs, and nodejs's own, as executor/builder.Dockerfile and deploy/k8s/builds.yaml pin them.
// Written without their repository, so the Paketo bump never moves them: a test fails while any pin differs, until
// the detect code is read again at the new one and these are moved by hand.
var chosenFor = map[string]string{
	"ubuntu-noble-builder": "sha256:c5da00d7630811108a306c3b9aaf0c56164f4a20968a7874fa698ac4632815a0",
	"ruby":                 "sha256:b449e452e220274ccb19071229d51db57d7f95bdc1d872c0e127dc986acf4d4f", // 3.6.1
	"dotnet-core":          "sha256:e79451c3bd3f88d866520a4c218adcee52b548a2086c9c56b15cb73dc2f2849a", // 4.15.5
	"go":                   "sha256:1624f4125ea124ff0fd5303e2cf32c5eaa862a313f54dfe835358fa79b7fe149", // 4.23.7
	"python":               "sha256:263b1756567a51f8b42d9241951d79d83dc9d5f9eb50c9a48d5af0748f517cf5", // 2.71.0
	"php":                  "sha256:0dff91b117be7dcfaa8f3ef27ef0c75dc79404225fcaa48ecab3288234d9488c", // 3.8.4
	"web-servers":          "sha256:5b75e1a2ae81ab4a9c8247b1a1eaa0f94463994410636b64dc6cc0c2e742c312", // 4.19.0
	"java-native-image":    "sha256:78ad53d260de9704480768a43d82b37203ed48b833aab584396369bd0974bf15", // 14.16.1
	"java":                 "sha256:a6f0337c55bde1a2e3fbc2d4a8500065e646f24eab2a4d697e46ccb882daa43b", // 22.12.0
	"nodejs":               "sha256:a77214610ca931ef519b731c883961d8e935458a89dc1c2e39733dd64fc87652", // 10.18.1
}

// rootNames are entries at the tree's root, of any type, whose name alone can make an earlier group pass.
var rootNames = map[string]string{
	"Gemfile": "ruby", "Rakefile": "ruby", "Rakefile.rb": "ruby", "rakefile": "ruby", "rakefile.rb": "ruby",
	"requirements.txt": "python", "pyproject.toml": "python", "Pipfile.lock": "python", "uv.lock": "python",
	"environment.yml": "python", "pixi.lock": "python", "package-list.txt": "python",
	"nginx.conf": "web-servers", "httpd.conf": "web-servers",
	"pom.xml": "java", "build.gradle": "java", "build.gradle.kts": "java", "settings.gradle": "java",
	"settings.gradle.kts": "java", "project.clj": "java", "deps.edn": "java", "build.sbt": "java",
	"WEB-INF": "java", "META-INF": "java", "usr": "java", "wlp": "java",
}

// rootGlobs are patterns over the root's entry names, as path.Match reads them.
var rootGlobs = map[string]string{
	"*.runtimeconfig.json": "dotnet-core", "*.csproj": "dotnet-core", "*.fsproj": "dotnet-core", "*.vbproj": "dotnet-core",
	"*.go": "go", "*.py": "python", "*.php": "php", "*.war": "java", "*.ear": "java",
}

// buildVariables are the build variables whose being set at all can make an earlier group pass, or names a path
// detect reads; and the executor's own two, which only --env can replace (the Node builder carries them).
var buildVariables = map[string]string{
	"BP_DOTNET_PROJECT_PATH": "dotnet-core", "BP_GO_TARGETS": "go", "BP_GO_WORKDIR": "go", "BP_PHP_WEB_DIR": "php",
	"BP_PHP_SERVER": "php", "BP_NGINX_CONF_LOCATION": "web-servers", "BP_WEB_SERVER": "web-servers",
	"BP_MAVEN_POM_FILE": "java", "BP_GRADLE_BUILD_FILE": "java", "BP_EXECUTABLE_JAR_LOCATION": "java",
	"BP_APPLICATION_SCRIPT": "java", "BP_TOMEE_EAR_ENABLED": "java",
	"NODE_ENV": "the Node builder's own", "NEXT_PRIVATE_OUTPUT_TRACE_ROOT": "the Node builder's own",
}

// buildNames is every variable the build in dir sets: its build values, and the build environment of the project.toml
// Canyon reads. why is "" unless that project.toml can't be read or names buildpacks, and then says which.
func (e *Executor) buildNames(ctx context.Context, dir string, values map[string]string) (names map[string]bool, why string) {
	names = map[string]bool{}
	for k := range values {
		names[k] = true
	}
	switch b, err := os.ReadFile(filepath.Join(dir, "project.toml")); { //nolint:gosec // dir is the build's own
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return names, "project.toml can't be read"
	default:
		var w written
		if err := e.read(ctx, b, "", &w); err != nil { // with no builder it reads the file alone
			return names, "project.toml can't be read: " + err.Error()
		}
		if w.named {
			return names, "project.toml names buildpacks"
		}
		if w.IO.Buildpacks.Build != nil {
			for _, v := range w.IO.Buildpacks.Build.Env {
				names[v.Name] = true
			}
		}
	}
	return names, ""
}

// ownBuilderFor is whether a build on canyon-builder may build on ownBuilder: CANYON_BUILDER and CANYON_IMAGE_RUN
// unset, and nothing in the build naming either of the executor's own two build variables, which ownBuilder's own
// build environment would override. A project.toml that can't be read, or names buildpacks, builds as before.
func (e *Executor) ownBuilderFor(ctx context.Context, dir string, values map[string]string) bool {
	if e.Builder != "" || e.RunImage != "" {
		return false
	}
	names, why := e.buildNames(ctx, dir, values)
	if why != "" {
		return false
	}
	for name := range BuildEnv(nil) {
		if names[name] {
			return false
		}
	}
	return true
}

// fullBuilderFor is why the tree in dir, with its build values and its project.toml's build environment, builds on
// canyon-builder: "" when nothing rules the Node builder out, else the entry or variable that did and the group it
// came from. An entry that can't be read rules it out. The tree holds directories and regular files alone (untar), so
// no link leads detect outside what this reads.
func (e *Executor) fullBuilderFor(ctx context.Context, dir string, values map[string]string) string {
	names, why := e.buildNames(ctx, dir, values)
	if why != "" {
		return why
	}
	for name := range names {
		if group, ok := buildVariables[name]; ok {
			return name + " is set (" + group + ")"
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "the tree can't be read"
	}
	for _, d := range entries {
		if group, ok := rootNames[d.Name()]; ok {
			return d.Name() + " (" + group + ")"
		}
		for glob, group := range rootGlobs {
			if ok, _ := path.Match(glob, d.Name()); ok {
				return d.Name() + " (" + group + ")"
			}
		}
	}
	walked := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		parts := strings.Split(filepath.ToSlash(rel), "/")
		switch {
		case !d.IsDir() && strings.HasSuffix(d.Name(), ".jar"):
			why = rel + " (java)" // executable-jar walks the whole tree for one with a Main-Class
		case len(parts) == 3 && parts[1] == "bin":
			why = rel + " (java)" // dist-zip's */bin/*, as filepath.Glob matches it from the root
		case !d.IsDir() && parts[0] == "cmd" && strings.HasSuffix(d.Name(), ".go"):
			why = rel + " (go)" // go-build walks cmd/ for a *.go at any depth
		}
		if why != "" {
			return fs.SkipAll
		}
		return nil
	})
	if walked != nil {
		return "the tree can't be read"
	}
	return why
}

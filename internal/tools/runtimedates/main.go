// Command runtimedates writes gate/runtimes/support.json: each runtime line the Paketo buildpacks Canyon pins ship,
// its versions and the date each buildpack stops supporting it (its deprecation_date), and each buildpack's default
// version, read from the buildpackages deploy/k8s/builds.yaml pins by digest, the same ones Canyon's Docker builder
// and Node builder carry (paketobump checks they agree). stack.runtime-supported reads it (#211). It fails closed: a
// pin it cannot read, a buildpack the package does not hold or a buildpack.toml that does not parse ends it with an
// error and nothing written.
//
//	go run ./internal/tools/runtimedates          # from the repository's root: rewrites gate/runtimes/support.json
package main

import (
	"archive/tar"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path"
	"slices"
	"strings"

	"github.com/Masterminds/semver/v3"
	"github.com/google/go-containerregistry/pkg/crane"
	v1 "github.com/google/go-containerregistry/pkg/v1"
	"github.com/pelletier/go-toml/v2"
	"sigs.k8s.io/yaml"

	"github.com/getcanyon-ai/canyon/gate/runtimes"
)

// stack is the stack Canyon's builders build on (scripts/builder-node.sh, deploy/k8s/builds.yaml's ClusterStack).
const stack = "io.buildpacks.stacks.noble"

// families is each runtime family the rule reads: the buildpackage deploy/k8s/builds.yaml pins, by its name there,
// and the buildpack in it whose buildpack.toml lists the runtime's versions.
var families = []struct{ runtime, pack, buildpack string }{
	{"dotnet", "dotnet-core", "paketo-buildpacks/dotnet-core-sdk"},
	{"node", "nodejs", "paketo-buildpacks/node-engine"},
	{"php", "php", "paketo-buildpacks/php-dist"},
	{"python", "python", "paketo-buildpacks/cpython"},
}

func main() {
	log.SetFlags(0)
	pins, err := storePins("deploy/k8s/builds.yaml")
	if err != nil {
		log.Fatalf("runtimedates: %v", err)
	}
	out := runtimes.Data{}
	for _, f := range families {
		ref, ok := pins[f.pack]
		if !ok {
			log.Fatalf("runtimedates: deploy/k8s/builds.yaml pins no paketobuildpacks/%s", f.pack)
		}
		r, err := read(ref, f.buildpack)
		if err != nil {
			log.Fatalf("runtimedates: %s: %v", ref, err)
		}
		r.Runtime, r.Package = f.runtime, ref
		out.Runtimes = append(out.Runtimes, r)
	}
	raw, err := json.MarshalIndent(out, "", "  ")
	if err == nil {
		err = os.WriteFile("gate/runtimes/support.json", append(raw, '\n'), 0o600)
	}
	if err != nil {
		log.Fatalf("runtimedates: %v", err)
	}
}

// storePins is the ClusterStore's sources in file, each paketobuildpacks/<name> image by its name.
func storePins(file string) (map[string]string, error) {
	raw, err := os.ReadFile(file) //nolint:gosec // the repository's own manifest
	if err != nil {
		return nil, err
	}
	pins := map[string]string{}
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
			return nil, err
		}
		if store.Kind != "ClusterStore" {
			continue
		}
		for _, s := range store.Spec.Sources {
			name, _, ok := strings.Cut(strings.TrimPrefix(s.Image, "docker.io/paketobuildpacks/"), "@sha256:")
			if !ok || name == s.Image {
				return nil, fmt.Errorf("%s: a source %q that is not a paketobuildpacks image by digest", file, s.Image)
			}
			pins[name] = s.Image
		}
	}
	return pins, nil
}

// read is buildpack's runtime as the buildpackage at ref holds it: its buildpack.toml, from the layer the package's
// io.buildpacks.buildpack.layers label names for it.
func read(ref, buildpack string) (runtimes.Runtime, error) {
	img, err := crane.Pull(ref)
	if err != nil {
		return runtimes.Runtime{}, err
	}
	cfg, err := img.ConfigFile()
	if err != nil {
		return runtimes.Runtime{}, err
	}
	var layers map[string]map[string]struct {
		LayerDiffID string `json:"layerDiffID"`
	}
	if err := json.Unmarshal([]byte(cfg.Config.Labels["io.buildpacks.buildpack.layers"]), &layers); err != nil {
		return runtimes.Runtime{}, fmt.Errorf("io.buildpacks.buildpack.layers: %w", err)
	}
	versions := layers[buildpack]
	if len(versions) != 1 {
		return runtimes.Runtime{}, fmt.Errorf("the package holds %d versions of %s, want one", len(versions), buildpack)
	}
	for version, l := range versions {
		diff, err := v1.NewHash(l.LayerDiffID)
		if err != nil {
			return runtimes.Runtime{}, err
		}
		layer, err := img.LayerByDiffID(diff)
		if err != nil {
			return runtimes.Runtime{}, err
		}
		raw, err := file(layer, path.Join("cnb/buildpacks", strings.ReplaceAll(buildpack, "/", "_"), version, "buildpack.toml")) // the lifecycle writes an id's / as _
		if err != nil {
			return runtimes.Runtime{}, err
		}
		r, err := runtimeOf(raw)
		r.Buildpack = buildpack + "@" + version
		return r, err
	}
	return runtimes.Runtime{}, errors.New("unreachable")
}

// file is name's bytes in layer's tar.
func file(layer v1.Layer, name string) ([]byte, error) {
	rc, err := layer.Uncompressed()
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }()
	tr := tar.NewReader(rc)
	for {
		h, err := tr.Next()
		if err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		if strings.TrimPrefix(h.Name, "/") == name {
			return io.ReadAll(io.LimitReader(tr, 4<<20))
		}
	}
}

// runtimeOf is a buildpack.toml's runtime: each version, once, of the dependency it installs for the app's runtime on
// stack, with its deprecation_date, in semver order, and the default version.
func runtimeOf(raw []byte) (runtimes.Runtime, error) {
	var bp struct {
		Metadata struct {
			DefaultVersions map[string]string `toml:"default-versions"`
			Dependencies    []struct {
				ID              string   `toml:"id"`
				Version         string   `toml:"version"`
				DeprecationDate string   `toml:"deprecation_date"`
				Stacks          []string `toml:"stacks"`
			} `toml:"dependencies"`
		} `toml:"metadata"`
	}
	if err := toml.Unmarshal(raw, &bp); err != nil {
		return runtimes.Runtime{}, fmt.Errorf("buildpack.toml: %w", err)
	}
	var r runtimes.Runtime
	for id, v := range bp.Metadata.DefaultVersions {
		r.Dependency, r.Default = id, v
	}
	if len(bp.Metadata.DefaultVersions) != 1 {
		return r, fmt.Errorf("buildpack.toml: %d default versions, want one", len(bp.Metadata.DefaultVersions))
	}
	ends := map[string]string{} // one per version: Paketo lists a version once per architecture
	for _, d := range bp.Metadata.Dependencies {
		if d.ID != r.Dependency || !slices.ContainsFunc(d.Stacks, func(s string) bool { return s == "*" || s == stack }) {
			continue
		}
		if was, seen := ends[d.Version]; seen && was != d.DeprecationDate {
			return r, fmt.Errorf("buildpack.toml: %s %s ends on %q and on %q", r.Dependency, d.Version, was, d.DeprecationDate)
		}
		ends[d.Version] = d.DeprecationDate
	}
	if len(ends) == 0 {
		return r, fmt.Errorf("buildpack.toml: no version of %s for %s", r.Dependency, stack)
	}
	for v, e := range ends {
		if _, err := semver.StrictNewVersion(v); err != nil {
			return r, fmt.Errorf("buildpack.toml: %s %q: %w", r.Dependency, v, err)
		}
		r.Versions = append(r.Versions, runtimes.Version{Version: v, Ends: e})
	}
	slices.SortFunc(r.Versions, func(a, b runtimes.Version) int {
		return semver.MustParse(a.Version).Compare(semver.MustParse(b.Version))
	})
	return r, nil
}

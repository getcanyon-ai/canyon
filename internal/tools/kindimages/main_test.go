package main

import (
	"slices"
	"strings"
	"testing"
)

// Every container's image, at any depth of any document, each once and sorted, and the Postgres image CloudNativePG's
// operator setting names; a schema's containers property, a mapping, runs nothing; "-" reads standard input (#311).
func TestTheImagesTheObjectsRun(t *testing.T) {
	got, err := imagesOf([]string{"testdata/objects.yaml", "-"}, strings.NewReader("kind: Pod\nspec:\n  containers:\n    - {image: example.test/stdin:1}\n"))
	want := []string{
		"example.test/app@sha256:0000000000000000000000000000000000000000000000000000000000000000",
		"example.test/migrate:1.0", "example.test/postgresql:18-minimal", "example.test/proxy:3.4", "example.test/shell:1", "example.test/stdin:1", "example.test/web:2.1",
	}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("got %q (%v), want %q", got, err, want)
	}
}

// A file that isn't YAML is an error, never a list missing what it holds.
func TestAFileThatIsNotYAMLFails(t *testing.T) {
	if got, err := imagesOf([]string{"-"}, strings.NewReader("containers: [\n")); err == nil {
		t.Errorf("got %q and no error", got)
	}
}

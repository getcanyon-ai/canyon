package runs

import (
	"strings"
	"testing"
)

// An app's stack is the first buildpack its build ran that Canyon's table knows, Static site for a web server, then
// " · Postgres" with a ready postgres resource; none where the table knows none, database or not (#283).
func TestTheStackIsTheFirstBuildpackTheTableKnows(t *testing.T) {
	for _, c := range []struct {
		ids      string
		postgres bool
		want     string
	}{
		{"paketo-buildpacks/ca-certificates paketo-buildpacks/node-engine paketo-buildpacks/npm-install paketo-buildpacks/npm-start", false, "Node.js"},
		{"paketo-buildpacks/ca-certificates paketo-buildpacks/cpython paketo-buildpacks/pip-install", true, "Python · Postgres"},
		{"paketo-buildpacks/ca-certificates paketo-buildpacks/nginx paketo-buildpacks/source-removal", false, "Static site"},
		{"paketo-buildpacks/php-dist paketo-buildpacks/httpd paketo-buildpacks/php-start", true, "PHP · Postgres"},
		{"paketo-buildpacks/procfile", true, ""},
		{"", false, ""},
	} {
		if got := StackName(strings.Fields(c.ids), c.postgres); got != c.want {
			t.Errorf("%q, postgres %v: %q, want %q", c.ids, c.postgres, got, c.want)
		}
	}
}

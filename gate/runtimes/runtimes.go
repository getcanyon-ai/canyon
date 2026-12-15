// Package runtimes is stack.runtime-supported's data: each runtime line the Paketo buildpacks Canyon pins ship and
// the date each stops supporting it (contracts/finding.md, stack.runtime-supported; #211). internal/tools/runtimedates
// writes support.json from the pins, and nothing else does: no date is kept by hand.
package runtimes

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Masterminds/semver/v3"
)

// Data is support.json.
type Data struct {
	Runtimes []Runtime `json:"runtimes"`
}

// Runtime is one family's buildpack as the pinned package holds it.
type Runtime struct {
	Runtime    string    `json:"runtime"`    // dotnet, node, php, python
	Package    string    `json:"package"`    // the buildpackage it was read from, by digest
	Buildpack  string    `json:"buildpack"`  // <id>@<version> in it
	Dependency string    `json:"dependency"` // the dependency it installs for the runtime
	Default    string    `json:"default"`    // its default version, a constraint as the buildpack writes it
	Versions   []Version `json:"versions"`
}

// Version is one version the buildpack ships and the day it stops supporting it, "" where it names none.
type Version struct {
	Version string `json:"version"`
	Ends    string `json:"ends,omitempty"`
}

//go:embed support.json
var raw []byte

// Family is how a runtime is named and its lines cut: Name its name, a line its major version (.NET, Node.js) or its
// major and minor (Python, PHP), and Vendor whether the buildpack's date is the vendor's own end of support. Where it
// is not, the date is when Canyon's builder stops shipping the line, and the finding says so (#211).
type Family struct {
	Name   string
	minor  bool
	Vendor bool
}

// Families are the runtimes the rule reads. PHP's dates are Paketo's, three years from a line's release, where PHP's own
// security support runs to 31 December two years after its active support ends (8.3: 23 Nov 2026 against 31 Dec 2027).
var Families = map[string]Family{
	"dotnet": {Name: ".NET", Vendor: true},
	"node":   {Name: "Node.js", Vendor: true},
	"php":    {Name: "PHP", minor: true},
	"python": {Name: "Python", minor: true, Vendor: true},
}

// Load is the data the build embeds, refused whole when any of it does not read: a family the rule does not name, a
// version that is not semver, or a date that is not a day.
func Load() (Data, error) { return Parse(raw) }

// Parse is Load over b.
func Parse(b []byte) (Data, error) {
	var d Data
	if err := json.Unmarshal(b, &d); err != nil {
		return Data{}, err
	}
	if len(d.Runtimes) == 0 {
		return Data{}, errors.New("runtimes: no runtime")
	}
	for _, r := range d.Runtimes {
		if _, ok := Families[r.Runtime]; !ok {
			return Data{}, fmt.Errorf("runtimes: %q is no runtime the rule reads", r.Runtime)
		}
		if _, err := semver.NewConstraint(r.Default); err != nil {
			return Data{}, fmt.Errorf("runtimes: %s's default %q: %w", r.Runtime, r.Default, err)
		}
		for _, v := range r.Versions {
			if _, err := semver.StrictNewVersion(v.Version); err != nil {
				return Data{}, fmt.Errorf("runtimes: %s %q: %w", r.Runtime, v.Version, err)
			}
			if _, err := day(v.Ends); v.Ends != "" && err != nil {
				return Data{}, fmt.Errorf("runtimes: %s %s's date %q: %w", r.Runtime, v.Version, v.Ends, err)
			}
		}
	}
	return d, nil
}

func day(s string) (time.Time, error) { return time.Parse(time.RFC3339, s) }

// Of is runtime's data, false when the data holds none.
func (d Data) Of(runtime string) (Runtime, bool) {
	i := slices.IndexFunc(d.Runtimes, func(r Runtime) bool { return r.Runtime == runtime })
	if i < 0 {
		return Runtime{}, false
	}
	return d.Runtimes[i], true
}

// Line is a runtime line as the buildpack builds it: its name ("8", "3.10"), and the day the buildpack stops
// supporting it, zero when it names none.
type Line struct {
	Name string
	Ends time.Time
}

// Resolve is the line the buildpack builds for constraint, as it picks a version: the newest it ships that the
// constraint allows, its default's when constraint is "". False when no version it ships matches, or the constraint
// does not parse: the line is unknown, never supported.
func (r Runtime) Resolve(constraint string) (Line, bool) {
	c, err := semver.NewConstraint(cmpOr(strings.TrimPrefix(strings.TrimSpace(constraint), "v"), r.Default))
	if err != nil {
		return Line{}, false
	}
	var best *semver.Version
	var ends string
	for _, v := range r.Versions {
		sv := semver.MustParse(v.Version)
		if c.Check(sv) && (best == nil || sv.GreaterThan(best)) {
			best, ends = sv, v.Ends
		}
	}
	if best == nil {
		return Line{}, false
	}
	l := Line{Name: r.line(best)}
	if ends != "" {
		l.Ends, _ = day(ends)
	}
	return l, true
}

// Next is the newest line the buildpack still supports at now, other than the line given; false when none is.
func (r Runtime) Next(now time.Time) (string, bool) {
	var best *semver.Version
	for _, v := range r.Versions {
		sv := semver.MustParse(v.Version)
		if t, err := day(v.Ends); err == nil && t.After(now) && (best == nil || sv.GreaterThan(best)) {
			best = sv
		}
	}
	if best == nil {
		return "", false
	}
	return r.line(best), true
}

// Oldest is the oldest line the data holds whose date is after now: what an app on a line the builder no longer ships
// moves to (contracts/finding.md, stack.runtime-supported).
func (r Runtime) Oldest(now time.Time) (string, bool) {
	var best *semver.Version
	for _, v := range r.Versions {
		sv := semver.MustParse(v.Version)
		if t, err := day(v.Ends); err == nil && t.After(now) && (best == nil || sv.LessThan(best)) {
			best = sv
		}
	}
	if best == nil {
		return "", false
	}
	return r.line(best), true
}

// Dropped is the line a constraint no version the data holds matches names, when that line is older than every line
// the data holds: a line the builder no longer ships. It is the line of the version the constraint names exactly, else
// the newest older line whose first version the constraint allows; false when the constraint names neither.
func (r Runtime) Dropped(constraint string) (string, bool) {
	s := strings.TrimPrefix(strings.TrimSpace(constraint), "v")
	c, err := semver.NewConstraint(s)
	if s == "" || err != nil || len(r.Versions) == 0 {
		return "", false
	}
	if _, ok := r.Resolve(constraint); ok {
		return "", false
	}
	var oldest *semver.Version
	for _, v := range r.Versions {
		if sv := semver.MustParse(v.Version); oldest == nil || sv.LessThan(oldest) {
			oldest = sv
		}
	}
	minor := Families[r.Runtime].minor
	older := func(v *semver.Version) bool {
		if v.Major() != oldest.Major() {
			return v.Major() < oldest.Major()
		}
		return minor && v.Minor() < oldest.Minor()
	}
	if v, err := semver.NewVersion(s); err == nil {
		if older(v) && c.Check(v) {
			return r.line(v), true
		}
		return "", false
	}
	var best *semver.Version
	for major := uint64(0); major <= oldest.Major(); major++ {
		for m := uint64(0); m == 0 || (minor && major == oldest.Major() && m < oldest.Minor()); m++ {
			if v := semver.New(major, m, 0, "", ""); older(v) && c.Check(v) {
				best = v
			}
		}
	}
	if best == nil {
		return "", false
	}
	return r.line(best), true
}

func (r Runtime) line(v *semver.Version) string {
	if Families[r.Runtime].minor {
		return strconv.FormatUint(v.Major(), 10) + "." + strconv.FormatUint(v.Minor(), 10)
	}
	return strconv.FormatUint(v.Major(), 10)
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

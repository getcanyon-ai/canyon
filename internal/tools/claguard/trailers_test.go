package main

import (
	"math/rand/v2"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// gitTrailers is what git itself reads: `git interpret-trailers --parse --no-divider`, outside any repository and
// with no configuration but git's defaults.
func gitTrailers(t *testing.T, msg string) string {
	t.Helper()
	cmd := exec.Command("git", "interpret-trailers", "--parse", "--no-divider")
	cmd.Dir = t.TempDir()
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_COUNT=0")
	cmd.Stdin = strings.NewReader(msg)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("git interpret-trailers: %v", err)
	}
	return string(out)
}

func ours(msg string, urls bool) string {
	var b strings.Builder
	for _, tr := range trailers(msg, urls) {
		b.WriteString(tr.token + ": " + tr.value + "\n")
	}
	return b.String()
}

// Messages whose trailers git reads in ways a pattern would not: only the last paragraph, never the title, a
// quarter rule that needs a line git writes itself, continuations, comments, URLs and what is not the message.
var trailerMessages = []string{
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\n",
	"Co-authored-by: Bob <b@example.com>\n",
	"Fix it\nCo-authored-by: Bob <b@example.com>\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\n\nMore prose after it.\n",
	"Fix it\n\nSome prose\nCo-authored-by: Bob <b@example.com>\n",
	"Fix it\n\nSome prose\nmore prose\nCo-authored-by: Bob <b@example.com>\nSigned-off-by: A <a@example.com>\n",
	"Fix it\n\nSome prose\nmore prose\nyet more\nstill more\nCo-authored-by: Bob <b@example.com>\nSigned-off-by: A <a@example.com>\n",
	"Fix it\n\nco-AUTHORED-by: Bob <b@example.com>\nCo-authored-by : Carol <c@example.com>\n",
	"Fix it\n\nCo-authored-by: Bob\n  <b@example.com>\nReviewed-by: X\n",
	"Fix it\n\n# a comment\nCo-authored-by: Bob <b@example.com>\n# another\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\n\n# Please enter the commit message\n#\n",
	"Fix it\r\n\r\nCo-authored-by: Bob <b@example.com>\r\n",
	"Fix it\n\nSee https://example.com/x\nCo-authored-by: Bob <b@example.com>\n",
	"Fix it\n\nhttps://example.com/x\nCo-authored-by: Bob <b@example.com>\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\nConflicts:\n\tmain.go\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\n# ------------------------ >8 ------------------------\nCo-authored-by: Eve <e@example.com>\n",
	"Fix it\n\n---\nCo-authored-by: Bob <b@example.com>\n",
	"Fix it\n\nCo‐authored-by: Unicode Hyphen <u@example.com>\n",
	"Fix it\n\nCo-authored-by:Bob <b@example.com>\n\n\n\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\n\nCo-authored-by: Carol <c@example.com>\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>\n \nCo-authored-by: Carol <c@example.com>\n",
	"Fix it\n\n(cherry picked from commit abc)\nprose\nprose\nprose\nCo-authored-by: Bob <b@example.com>\n",
	"Fix it\n\n  Co-authored-by: Indented <i@example.com>\n",
	"Fix it\n\nCo-authored-by:\nCo-authored-by: <>\nCo-authored-by: Name <  spaced@example.com  >\n",
	"Fix it\n\nCo-authored-by: Bob <b@example.com>",
	"\n\nCo-authored-by: Bob <b@example.com>\n",
	"",
	// git's own byte classes: \v and \f are no whitespace, so a line of either is no blank line.
	"t\n\nCo-authored-by: A <a@x>\n\f\nSigned-off-by: me <m@x>\n",
	"t\n\nCo-authored-by: A <a@x>\n\v\nSigned-off-by: me <m@x>\n",
	"t\n\nCo-authored-by: A\n\f<b@x>\n",
	"t\n\nCo-authored-by: A <\va@x\f>\n",
}

func TestTrailersReadAsGitReadsThem(t *testing.T) {
	// Newer gits read a line like "https://..." as no trailer; older ones as one. This git decides which to match.
	urls := gitTrailers(t, "x\n\nhttps://example.com/x\n") == ""
	t.Logf("this git reads a URL line as a trailer: %t", !urls)
	for _, msg := range trailerMessages {
		if want, got := gitTrailers(t, msg), ours(msg, urls); got != want {
			t.Errorf("message %q: git reads\n%s\nclaguard reads\n%s", msg, want, got)
		}
	}
	// And messages built from lines a trailer parser trips on, a few hundred, the same every run.
	lines := []string{
		"Fix it", "", " ", "prose", "more prose", "Co-authored-by: Bob <b@example.com>", "co-authored-by:Carol <c@example.com>",
		"Signed-off-by: A <a@example.com>", "(cherry picked from commit abc)", "  folded", "\tfolded", "# comment",
		"Key: value", "Key : value", "Bug #42", "https://example.com/x", "Conflicts:", "\tmain.go", "---",
		"# ------------------------ >8 ------------------------", "Co-authored-by", "-: dash", "x:", "\r", "\f", "\v", " \v",
	}
	r := rand.New(rand.NewPCG(257, 39)) //nolint:gosec // a fixed seed: the same messages every run
	for range 400 {
		var b strings.Builder
		for range r.IntN(9) {
			b.WriteString(lines[r.IntN(len(lines))])
			b.WriteByte('\n')
		}
		msg := b.String()
		if r.IntN(4) == 0 {
			msg = strings.TrimSuffix(msg, "\n")
		}
		if want, got := gitTrailers(t, msg), ours(msg, urls); got != want {
			t.Errorf("message %q: git reads\n%s\nclaguard reads\n%s", msg, want, got)
		}
	}
}

// A URL line can decide whether a paragraph is a trailer block: the check takes the co-authors of both readings.
func TestCoAuthorsAreReadAsOldAndNewGitsReadThem(t *testing.T) {
	msg := "Fix it\n\nhttps://example.com/x\nCo-authored-by: Bob <b@example.com>\n"
	if len(trailers(msg, true)) != 0 || len(trailers(msg, false)) != 2 {
		t.Fatalf("new git reads %q, old git %q", trailers(msg, true), trailers(msg, false))
	}
	if got := coAuthors(msg); len(got) != 1 || got[0] != "b@example.com" {
		t.Errorf("coAuthors = %q, want Bob's, whom an older git reads", got)
	}
}

func TestCoAuthorsAreTheEmailsOfTheTrailers(t *testing.T) {
	msg := "Fix it\n\nCo-authored-by: Bob <b@example.com>\nco-authored-by: no email here\nCo-authored-by: Carol <c@example.com> <d@example.com>\nReviewed-by: Eve <e@example.com>\n"
	got := coAuthors(msg)
	want := []string{"b@example.com", "", "c@example.com"}
	if strings.Join(got, ",") != strings.Join(want, ",") || len(got) != len(want) {
		t.Errorf("coAuthors = %q, want %q", got, want)
	}
}

// A trailer followed by a million continuation lines is read in about the time it takes to read it: one commit
// must not hold the check, and a runner, for hours.
func TestALongTrailerIsReadInLinearTime(t *testing.T) {
	msg := "t\n\nCo-authored-by: A <a@x>\n" + strings.Repeat(" x\n", 1<<20)
	start := time.Now()
	if got := coAuthors(msg); len(got) != 1 {
		t.Fatalf("coAuthors = %q", got)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Errorf("4 MB of continuation lines took %s", d)
	}
}

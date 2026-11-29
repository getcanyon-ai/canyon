package main

import "strings"

// trailer is one trailer of a commit message: its token and its value, trimmed, continuation lines unfolded.
type trailer struct{ token, value string }

// trailers reads a commit message's trailers by git's rules: trailer.c's trailer_block_get and parse_trailers, as
// `git log --format=%(trailers:only,unfold)` reads a commit, with no "---" divider, git's default configuration
// (the ':' separator, '#' comments, no configured tokens) and git's own byte classes (sane_ctype: space, tab,
// newline and carriage return are whitespace; letters and digits are ASCII). The block is the message's last
// paragraph, never its first: one whose lines are all trailers or continuations, or one at least a quarter
// trailers holding a line git writes itself ("Signed-off-by: ", "(cherry picked from commit "). Trailing comment
// and blank lines, an old "Conflicts:" block and everything below a scissors line are not the message. With urls,
// a line like "https://..." is no trailer, as newer gits read it; older ones read it as one.
// TestTrailersReadAsGitReadsThem holds it to `git interpret-trailers --parse --no-divider`.
func trailers(msg string, urls bool) []trailer {
	if i := strings.IndexByte(msg, 0); i >= 0 { // git reads a message as a C string
		msg = msg[:i]
	}
	if msg != "" && !strings.HasSuffix(msg, "\n") { // as git stores a commit's message, its last line ended
		msg += "\n"
	}
	msg = msg[:len(msg)-ignoredBytes(msg)]
	start := blockStart(msg, urls)
	var lines [][2]int // each trailer and the continuation lines after it, which are next to it in msg
	last := -1
	for i := start; i < len(msg); {
		j := nextLine(msg, i)
		if last >= 0 && isSpace(msg[i]) {
			lines[last][1] = j
		} else {
			lines = append(lines, [2]int{i, j})
			last = -1
			if separator(msg[i:j], 0, urls) >= 1 {
				last = len(lines) - 1
			}
		}
		i = j
	}
	var out []trailer
	for _, span := range lines {
		line := msg[span[0]:span[1]]
		sep := separator(line, 0, urls)
		if strings.HasPrefix(line, "#") || sep < 1 {
			continue
		}
		out = append(out, trailer{token: trim(line[:sep]), value: unfold(trim(line[sep+1:]))})
	}
	return out
}

// coAuthors is the email of each Co-authored-by trailer, "" for one that names none: git's ident rule, what lies
// between the first '<' and the first '>' after it. It reads the message as gits old and new do, and takes both:
// a URL line can decide whether a paragraph is a trailer block at all.
func coAuthors(msg string) []string {
	var emails []string
	seen := map[string]bool{}
	for _, t := range append(trailers(msg, false), trailers(msg, true)...) {
		if !strings.EqualFold(t.token, "Co-authored-by") || seen[t.value] {
			continue
		}
		seen[t.value] = true
		email := ""
		if lt := strings.IndexByte(t.value, '<'); lt >= 0 {
			if gt := strings.IndexByte(t.value[lt+1:], '>'); gt >= 0 {
				email = trim(t.value[lt+1 : lt+1+gt])
			}
		}
		emails = append(emails, email)
	}
	return emails
}

// blockStart is find_trailer_block_start: where the trailer block begins, or len(msg) with none.
func blockStart(msg string, urls bool) int {
	n := len(msg)
	title := 0 // the first paragraph is the title, and cannot be trailers
	for title < n {
		if !strings.HasPrefix(msg[title:], "#") && blank(msg, title) {
			break
		}
		title = nextLine(msg, title)
	}
	onlySpaces, recognized := true, false
	trailerLines, otherLines, continuations := 0, 0, 0
	for l := lastLine(msg, n); l >= title; l = lastLine(msg, l) {
		switch {
		case strings.HasPrefix(msg[l:], "#"):
			otherLines += continuations
			continuations = 0
		case blank(msg, l):
			if onlySpaces {
				continue
			}
			otherLines += continuations
			if recognized && trailerLines*3 >= otherLines || trailerLines > 0 && otherLines == 0 {
				return nextLine(msg, l)
			}
			return n
		case strings.HasPrefix(msg[l:], "Signed-off-by: ") || strings.HasPrefix(msg[l:], "(cherry picked from commit "):
			onlySpaces, recognized = false, true
			trailerLines++
			continuations = 0
		case separator(msg, l, urls) >= 1 && !isSpace(msg[l]):
			onlySpaces = false
			trailerLines++
			continuations = 0
		case isSpace(msg[l]):
			onlySpaces = false
			continuations++
		default:
			onlySpaces = false
			otherLines += 1 + continuations
			continuations = 0
		}
	}
	return n
}

// ignoredBytes is commit.c's ignored_log_message_bytes: the trailing comment and blank lines, an old "Conflicts:"
// block, and everything from a scissors line on.
func ignoredBytes(msg string) int {
	n := len(msg)
	cutoff := n
	const scissors = "\n# ------------------------ >8 ------------------------\n"
	if strings.HasPrefix(msg, scissors[1:]) {
		cutoff = 0
	} else if i := strings.Index(msg, scissors); i >= 0 {
		cutoff = min(cutoff, i+1)
	}
	boc, conflicts := 0, false
	for bol := 0; bol < cutoff; bol = nextLine(msg, bol) {
		switch {
		case strings.HasPrefix(msg[bol:cutoff], "#") || msg[bol] == '\n':
			if boc == 0 {
				boc = bol
			}
		case strings.HasPrefix(msg[bol:], "Conflicts:\n"):
			conflicts = true
			if boc == 0 {
				boc = bol
			}
		case conflicts && msg[bol] == '\t':
		case boc != 0:
			boc, conflicts = 0, false
		}
	}
	if boc != 0 {
		return n - boc
	}
	return n - cutoff
}

// separator is find_separator: where a line from i has its ':' after a token of letters, digits and '-' and
// optional blanks, or -1. With urls, a "://" straight after the token is a URL, not a trailer.
func separator(s string, i int, urls bool) int {
	blanks := false
	for c := i; c < len(s); c++ {
		ch := s[c]
		if ch == ':' {
			if urls && !blanks && strings.HasPrefix(s[c:], "://") {
				return -1
			}
			return c - i
		}
		if !blanks && (isAlnum(ch) || ch == '-') {
			continue
		}
		if c != i && (ch == ' ' || ch == '\t') {
			blanks = true
			continue
		}
		break
	}
	return -1
}

// unfold is unfold_value: each newline and the whitespace after it become one space.
func unfold(v string) string {
	var b strings.Builder
	for i := 0; i < len(v); {
		c := v[i]
		i++
		if c == '\n' {
			for i < len(v) && isSpace(v[i]) {
				i++
			}
			c = ' '
		}
		b.WriteByte(c)
	}
	return trim(b.String())
}

func nextLine(s string, i int) int {
	if j := strings.IndexByte(s[i:], '\n'); j >= 0 {
		return i + j + 1
	}
	return len(s)
}

// lastLine is where the last line of s[:n] begins, its final newline its own: -1 for nothing.
func lastLine(s string, n int) int {
	if n == 0 {
		return -1
	}
	for i := n - 2; i >= 0; i-- {
		if s[i] == '\n' {
			return i + 1
		}
	}
	return 0
}

func blank(s string, i int) bool {
	for i < len(s) && s[i] != '\n' && isSpace(s[i]) {
		i++
	}
	return i == len(s) || s[i] == '\n'
}

func trim(s string) string { return strings.Trim(s, " \t\n\r") }

func isSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' }

func isAlnum(c byte) bool {
	return 'a' <= c && c <= 'z' || 'A' <= c && c <= 'Z' || '0' <= c && c <= '9'
}

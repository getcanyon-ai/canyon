package main

import (
	"context"
	"io"
	"net/http"
	neturl "net/url"
	"strings"
	"testing"
	"time"

	"github.com/getcanyon-ai/canyon/events"
)

// revokeCall is a client's POST /oauth/revoke (RFC 7009), answering its status, Cache-Control and body.
func revokeCall(t *testing.T, ctx context.Context, base string, form neturl.Values) (int, string, string) {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/oauth/revoke", strings.NewReader(form.Encode()))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(resp.Body)
	lastBody = string(raw)
	return resp.StatusCode, resp.Header.Get("Cache-Control"), string(raw)
}

// A client's sign-out ends the session it holds (design/AUTH.md §4.7; contracts/routes.md, POST /oauth/revoke): its
// refresh token, or its access token, ends the session and both tokens with it, as the person's own disconnect, via
// MCP, the reason its client's sign-out. Revoking it again, or an unknown token, is answered alike and writes nothing.
func TestOAuthAClientsSignOutEndsItsSession(t *testing.T) {
	base, pool, ctx, gina := oauthHost(t)
	const redirect = "https://claude.ai/cb"
	id := register(t, base, redirect)
	const live = "SELECT count(*) FROM sessions WHERE flow = 'oauth' AND revoked_at IS NULL"
	const signedOut = `SELECT count(*) FROM audit_events WHERE action = 'disconnect agent' AND actor_kind = 'person' AND actor_subject = 'sub-gina'
		AND via = 'mcp' AND session LIKE 'ses_%' AND detail->>'session' = session AND detail->>'flow' = 'oauth' AND detail->>'client' = 'Claude Code'
		AND detail->>'reason' = 'signed out by its client' AND NOT detail ? 'subject'`
	for i, which := range []string{"refresh", "access"} {
		access, refresh := signedInOver(t, base, gina, id, redirect)
		token := map[string]string{"refresh": refresh, "access": access}[which]
		status, cache, body := revokeCall(t, ctx, base, neturl.Values{"token": {token}, "client_id": {id}, "token_type_hint": {"refresh_token"}})
		if status != 200 || cache != "no-store" || body != "" || countRows(t, ctx, pool, live) != 0 {
			t.Fatalf("revoking its %s token: %d %q %q, %d live, want 200, no-store, no body and the session ended", which, status, cache, body, countRows(t, ctx, pool, live))
		}
		if status, _ := tokenCall(t, base, neturl.Values{"grant_type": {"refresh_token"}, "refresh_token": {refresh}, "client_id": {id}}); status != 400 {
			t.Errorf("%s revoked, the refresh: %d %s", which, status, lastBody)
		}
		if code, _, _ := mcpCall(t, base, access, `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`, nil); code != http.StatusUnauthorized {
			t.Errorf("%s revoked, its access token on /mcp: %d", which, code)
		}
		if n := countRows(t, ctx, pool, signedOut); n != i+1 {
			t.Errorf("%s revoked: %d rows of gina's agent signing out, want %d", which, n, i+1)
		}
		if status, _, _ := revokeCall(t, ctx, base, neturl.Values{"token": {token}, "client_id": {id}}); status != 200 || countRows(t, ctx, pool, signedOut) != i+1 {
			t.Errorf("its %s token revoked again: %d, %d rows; want 200 and no second row", which, status, countRows(t, ctx, pool, signedOut))
		}
	}
	rows := countRows(t, ctx, pool, "SELECT count(*) FROM audit_events")
	if status, _, _ := revokeCall(t, ctx, base, neturl.Values{"token": {strings.Repeat("u", 43)}, "client_id": {id}}); status != 200 || countRows(t, ctx, pool, "SELECT count(*) FROM audit_events") != rows {
		t.Errorf("an unknown token: %d %s, want 200 and no row", status, lastBody)
	}
	for _, form := range []neturl.Values{{"token": {"t"}}, {"client_id": {id}}, {"token": {""}, "client_id": {id}}} {
		if status, _, _ := revokeCall(t, ctx, base, form); status != 400 || !strings.Contains(lastBody, `"invalid_request"`) {
			t.Errorf("%v: %d %s, want 400 invalid_request", form, status, lastBody)
		}
	}
}

// A token ends only the session of the client it was issued to: another client holding it is refused and ends nothing.
func TestOAuthARevokeIsBoundToItsClient(t *testing.T) {
	base, pool, ctx, gina := oauthHost(t)
	const redirect = "https://claude.ai/cb"
	mine, other := register(t, base, redirect), register(t, base, redirect)
	_, refresh := signedInOver(t, base, gina, mine, redirect)
	status, cache, _ := revokeCall(t, ctx, base, neturl.Values{"token": {refresh}, "client_id": {other}})
	if status != 400 || cache != "no-store" || !strings.Contains(lastBody, `"unauthorized_client"`) {
		t.Errorf("another client revoking it: %d %q %s, want 400 unauthorized_client", status, cache, lastBody)
	}
	if countRows(t, ctx, pool, "SELECT count(*) FROM sessions WHERE flow = 'oauth' AND revoked_at IS NULL") != 1 ||
		countRows(t, ctx, pool, "SELECT count(*) FROM audit_events WHERE action = 'disconnect agent'") != 0 {
		t.Error("another client's revoke ended the session, or wrote a row")
	}
	if status, _ := tokenCall(t, base, neturl.Values{"grant_type": {"refresh_token"}, "refresh_token": {refresh}, "client_id": {mine}}); status != 200 {
		t.Errorf("its own client's refresh after another's revoke: %d %s", status, lastBody)
	}
}

// A refresh token the session already rotated away, revoked, ends the session as POST /oauth/token's reuse does: Canyon's
// row, refresh token reused, and never the person's own sign-out. So does the pair a retry replaced.
func TestOAuthRevokingARotatedTokenEndsTheSessionAsReuse(t *testing.T) {
	base, pool, ctx, gina := oauthHost(t)
	const redirect = "https://claude.ai/cb"
	id := register(t, base, redirect)
	refreshed := func(token string) map[string]any {
		t.Helper()
		status, body := tokenCall(t, base, neturl.Values{"grant_type": {"refresh_token"}, "refresh_token": {token}, "client_id": {id}})
		if status != 200 {
			t.Fatalf("the refresh: %d %s", status, lastBody)
		}
		return body
	}
	const reused = `SELECT count(*) FROM audit_events WHERE action = 'disconnect agent' AND actor_kind = 'canyon' AND detail = '{"reason": "refresh token reused", "subject": "sub-gina"}'`
	_, first := signedInOver(t, base, gina, id, redirect)
	refreshed(first)
	_, firstLost := signedInOver(t, base, gina, id, redirect)
	lost := refreshed(firstLost)["refresh_token"].(string)
	refreshed(firstLost) // the retry, honoured once: the pair it replaced, lost, is the tripwire
	for i, token := range []string{first, lost} {
		if status, _, _ := revokeCall(t, ctx, base, neturl.Values{"token": {token}, "client_id": {id}}); status != 200 {
			t.Fatalf("revoking a rotated token: %d %s", status, lastBody)
		}
		if n := countRows(t, ctx, pool, reused); n != i+1 {
			t.Errorf("a rotated token revoked: %d rows of refresh token reused, want %d", n, i+1)
		}
	}
	if countRows(t, ctx, pool, "SELECT count(*) FROM sessions WHERE flow = 'oauth' AND revoked_at IS NULL") != 0 ||
		countRows(t, ctx, pool, "SELECT count(*) FROM audit_events WHERE detail->>'reason' = 'signed out by its client'") != 0 {
		t.Error("a rotated token's revoke left a session live, or wrote the person's sign-out")
	}
}

// A token that matches no live session is answered from one read, before the lock every audited write takes: a
// browser's or the CLI's session value, an unknown token, and another client's, while that lock is held elsewhere.
func TestOAuthUnknownTokensDoNotWaitForTheWriteLock(t *testing.T) {
	base, pool, ctx, gina := oauthHost(t)
	const redirect = "https://claude.ai/cb"
	id := register(t, base, redirect)
	_ = cliIn(t, ctx, pool, base, "sub-gina", "gina@meridian.example")
	_, refresh := signedInOver(t, base, gina, id, redirect)
	var browser, cli string
	if err := pool.QueryRow(ctx, "SELECT (SELECT id FROM sessions WHERE flow = 'browser' AND actor_subject = 'sub-gina' LIMIT 1), (SELECT id FROM sessions WHERE flow = 'device' AND actor_subject = 'sub-gina' LIMIT 1)").Scan(&browser, &cli); err != nil {
		t.Fatal(err)
	}
	held, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = held.Rollback(ctx) }()
	if err := events.LockTx(ctx, held); err != nil {
		t.Fatal(err)
	}
	for name, form := range map[string]neturl.Values{
		"a browser's session":  {"token": {browser}, "client_id": {id}},
		"the CLI's session":    {"token": {cli}, "client_id": {id}},
		"an unknown token":     {"token": {strings.Repeat("u", 43)}, "client_id": {id}},
		"another client's ask": {"token": {refresh}, "client_id": {"https://elsewhere.example/client.json"}},
	} {
		asking, cancel := context.WithTimeout(ctx, 3*time.Second)
		status, _, _ := revokeCall(t, asking, base, form)
		cancel()
		if want := map[bool]int{true: 400, false: 200}[name == "another client's ask"]; status != want {
			t.Errorf("%s, the write lock held elsewhere: %d %s, want %d", name, status, lastBody, want)
		}
	}
	if err := held.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, ctx, pool, "SELECT count(*) FROM sessions WHERE actor_subject = 'sub-gina' AND revoked_at IS NULL AND flow IN ('browser', 'device', 'oauth')"); n < 3 {
		t.Errorf("%d of gina's sessions live, want her browser's, the CLI's and the agent's", n)
	}
}

// No token reaches the server's log: not a revoked one, not another client's, not a rotated one.
func TestOAuthARevokeLogsNoToken(t *testing.T) {
	base, _, ctx, gina, logs := oauthHostLogged(t)
	const redirect = "https://claude.ai/cb"
	id, other := register(t, base, redirect), register(t, base, redirect)
	access, first := signedInOver(t, base, gina, id, redirect)
	status, renewed := tokenCall(t, base, neturl.Values{"grant_type": {"refresh_token"}, "refresh_token": {first}, "client_id": {id}})
	if status != 200 {
		t.Fatalf("the refresh: %d %s", status, lastBody)
	}
	revokeCall(t, ctx, base, neturl.Values{"token": {renewed["refresh_token"].(string)}, "client_id": {other}})
	revokeCall(t, ctx, base, neturl.Values{"token": {renewed["access_token"].(string)}, "client_id": {id}})
	revokeCall(t, ctx, base, neturl.Values{"token": {first}, "client_id": {id}})
	_, again := signedInOver(t, base, gina, id, redirect)
	revokeCall(t, ctx, base, neturl.Values{"token": {again}, "client_id": {id}})
	for _, token := range []string{access, first, renewed["access_token"].(string), renewed["refresh_token"].(string), again} {
		if strings.Contains(logs.String(), token) {
			t.Errorf("a token is in the log:\n%s", logs.String())
		}
	}
	if !strings.Contains(logs.String(), "ended: signed out by its client") {
		t.Errorf("no line says the session ended:\n%s", logs.String())
	}
}

// A revoke that may not have ended the session is never answered as if it had: 503, with a time to try again, and the
// session live; asked again, it ends.
func TestOAuthARevokeThatDidNotEndIsNotSaidToHave(t *testing.T) {
	base, pool, ctx, gina := oauthHost(t)
	const redirect = "https://claude.ai/cb"
	id := register(t, base, redirect)
	_, refresh := signedInOver(t, base, gina, id, redirect)
	for _, q := range []string{
		`CREATE FUNCTION refuse_the_end() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the end is refused'; END $$`,
		"CREATE TRIGGER refuse_the_end BEFORE INSERT ON audit_events FOR EACH ROW WHEN (NEW.action = 'disconnect agent') EXECUTE FUNCTION refuse_the_end()",
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, base+"/oauth/revoke", strings.NewReader(neturl.Values{"token": {refresh}, "client_id": {id}}.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable || resp.Header.Get("Retry-After") == "" ||
		countRows(t, ctx, pool, "SELECT count(*) FROM sessions WHERE flow = 'oauth' AND revoked_at IS NULL") != 1 {
		t.Errorf("the end refused: %d, Retry-After %q; want 503, a time to try again and the session live", resp.StatusCode, resp.Header.Get("Retry-After"))
	}
	if _, err := pool.Exec(ctx, "DROP TRIGGER refuse_the_end ON audit_events"); err != nil {
		t.Fatal(err)
	}
	if status, _, _ := revokeCall(t, ctx, base, neturl.Values{"token": {refresh}, "client_id": {id}}); status != 200 ||
		countRows(t, ctx, pool, "SELECT count(*) FROM sessions WHERE flow = 'oauth' AND revoked_at IS NULL") != 0 {
		t.Errorf("asked again: %d %s, want the session ended", status, lastBody)
	}
}

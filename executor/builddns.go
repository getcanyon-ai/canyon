package executor

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"strings"
)

// BuildDNS refuses a daemon whose resolvers a build can't reach (contracts/executor.md, A build reaches no private or
// link-local address, DNS; #10): Docker asks a resolver from its dns setting from inside the build's namespace, where
// the floor refuses it whatever its address, so every build's lookups would fail. It runs one container on
// canyon-builds and reads the resolvers Docker hands it from the resolv.conf Docker writes; anything but host
// resolvers, none, or none read, is an error of one line for the executor to exit on.
func (e *Executor) BuildDNS(ctx context.Context) error {
	if _, err := e.buildSubnet(ctx); err != nil {
		return unreadDNS(err.Error())
	}
	var stderr strings.Builder
	cmd := child(ctx, e.docker(), "run", "--rm", "--network", buildNetwork, "--label", "canyon.build", "--cap-drop", "ALL",
		"--security-opt", "no-new-privileges", "--read-only", "--memory", "16m", cmp.Or(e.Busybox, busyboxImage), "cat", "/etc/resolv.conf")
	cmd.Stderr = &stderr
	conf, err := cmd.Output()
	if err != nil {
		return unreadDNS(fmt.Sprintf("%v: %s", err, stderr.String()))
	}
	return handedResolvers(string(conf))
}

// handedResolvers judges a resolv.conf Docker wrote: each entry of its "# ExtServers: [...]" lines must be a host
// resolver, host(…), which Docker asks from the host's namespace.
func handedResolvers(conf string) error {
	var servers []string
	for _, line := range strings.Split(conf, "\n") {
		list, ok := strings.CutPrefix(strings.TrimSpace(line), "# ExtServers:")
		if !ok {
			continue
		}
		inner, open := strings.CutPrefix(strings.TrimSpace(list), "[")
		inner, closed := strings.CutSuffix(inner, "]")
		if !open || !closed {
			return unreadDNS(fmt.Sprintf("its ExtServers line is %q, not a bracketed list", strings.TrimSpace(line)))
		}
		servers = append(servers, strings.Fields(inner)...)
	}
	if len(servers) == 0 {
		return errors.New(`canyon-executor: Docker names no resolver for a build's lookups (no "# ExtServers:" entry in the resolv.conf it writes), so Canyon can't tell whether they would be answered: run Docker 28.0 or later with "dns" unset in /etc/docker/daemon.json`)
	}
	var refused []string
	for _, s := range servers {
		if !strings.HasPrefix(s, "host(") || !strings.HasSuffix(s, ")") {
			refused = append(refused, s)
		}
	}
	if len(refused) > 0 {
		return refusedDNS(strings.Join(refused, ", "))
	}
	return nil
}

// refusedDNS is the line for resolvers a build can't reach, as Docker wrote them.
func refusedDNS(resolvers string) error {
	return fmt.Errorf(`canyon-executor: Docker's dns setting names %s, which a build can't reach, so every build's lookups would fail: remove "dns" from /etc/docker/daemon.json (or dockerd's --dns) and restart Docker`, resolvers)
}

// unreadDNS is the line for resolvers that could not be read, and why, docker's words included, on the one line.
func unreadDNS(why string) error {
	return fmt.Errorf("canyon-executor: the resolvers Docker hands a build can't be read: %s", strings.Join(strings.Fields(why), " "))
}

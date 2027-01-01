import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Finding as FindingRead } from "../api";
import type { RunRead } from "../api";
import { S } from "../strings";
import { Finding, forAgent } from "./Finding";
import { RailContext } from "./Rail";
import { verdict } from "./Verdict";

const golden = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/finding/claims-portal.sarif.json"), "utf8")) as { runs: [{ results: [] }, { results: [FindingRead, FindingRead, FindingRead] }, { results: [FindingRead] }] }).runs;
const [advisory] = golden[1].results; // the reviewer's routes and refetch; gitleaks' key is golden[2]
// a blocking finding of Canyon's own: the golden's first route finding, under a snapshot where its rule blocks
const blocking: FindingRead = { ...advisory, entry: 0, properties: { canyon: { ...advisory.properties.canyon, blocks: true } } };
const [imported] = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/finding/imported-semgrep.sarif.json"), "utf8")) as { runs: [{ results: [FindingRead] }] }).runs[0].results;
// The code the imported finding's region hides, read from the fixture app it points into (line 8, columns 51–84).
const context = "const onlyTheToolSaysThis = 1;"; // what a tool's own context region might carry
const clipboard = (writeText: (text: string) => Promise<void>) => Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
const copy = () => fireEvent.click(screen.getByRole("button", { name: "Copy for your agent" }));

afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
});

describe("Finding", () => {
  // A finding that doesn't block is one line, folded (#366; the second pass, 2026-12-02): Warning as an amber pill, its
  // severity quiet, bars and the word, its title on one line cut short with the whole of it on hover, and under it, folded or
  // open, why it only warns in the words of the rule that decides it: a High one's rule the org set to Warn, named and linked
  // to its row on Rules for every member (#396); a Medium one never blocks; checkov's Dockerfile checks never apply.
  it("folds a finding that doesn't block to one line, with a quiet severity and why it only warns under it", () => {
    const [high, , medium] = golden[1].results;
    for (const admin of [true, false]) {
      const { container } = render(<RailContext.Provider value={{ org: null, viewer: null, admin }}><Finding finding={high} app="claims-portal" /></RailContext.Provider>);
      const fold = container.querySelector("[data-disclosure]")!;
      const button = fold.querySelector("button")!;
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(button.textContent).toBe(`${S.warning}High${high.properties.canyon.title}apps/web/src/app/api/admin/policies/route.ts:8`);
      expect(screen.getByText(S.warning).parentElement!.className).toMatch(/border-amber/); // the pill, around its words
      expect(screen.getByText("High").className).toMatch(/text-text-dim/);
      expect(screen.getByText("High").querySelector("svg")).not.toBeNull(); // its bars
      const title = screen.getByTitle(high.properties.canyon.title);
      expect(title.parentElement!.className).toMatch(/truncate/);
      expect(title.parentElement!.className).toMatch(/text-base font-semibold/);
      // folded, the reason stands under the head, the rule a link to its row
      const reason = screen.getByText((_, el) => el?.tagName === "P" && el.textContent === 'Warns only: your org set "Every route needs sign-in" to Warn');
      expect(reason.closest("[hidden]")).toBeNull();
      expect(screen.getByRole("link", { name: "Every route needs sign-in" }).getAttribute("href")).toBe("#/guardrails/rules?rule=auth.unauthenticated-route");
      cleanup();
    }
    const unnamed = { ...high, properties: { ...high.properties, canyon: { ...high.properties.canyon, policy_name: undefined } } };
    render(<Finding finding={unnamed} app="claims-portal" />);
    expect(screen.getByRole("link", { name: "this rule" }).closest("p")!.textContent).toBe(S.warnsSetThis);
    cleanup();
    render(<Finding finding={medium} app="claims-portal" />);
    expect(screen.getByText("Warns only: only High and Critical findings block").closest("[hidden]")).toBeNull();
    cleanup();
    const docker = { ...high, ruleId: "iac.misconfig.checkov.CKV_DOCKER_2" };
    render(<Finding finding={docker} app="claims-portal" />);
    expect(screen.getByText("Warns only: Canyon builds without a Dockerfile, so this check doesn't apply")).toBeDefined();
    cleanup();
    // a finding that blocks stays open, its severity in colour, and says no reason to warn
    const { container: open } = render(<Finding finding={blocking} app="claims-portal" />);
    expect(open.querySelector("[data-disclosure]")).toBeNull();
    expect(screen.getByText("High").className).toMatch(/critical/);
    expect(screen.queryByText(/^Warns only/)).toBeNull();
  });

  // A title's backticked code reads as code, never as raw backticks; nothing else in it is read as markup (#366).
  it("draws a title's backticked code as code", () => {
    const titled = { ...advisory, properties: { canyon: { ...advisory.properties.canyon, title: "Unpatched `path-to-regexp` ReDoS in __proto__ *paths*" } } };
    const { container } = render(<Finding finding={titled} app="claims-portal" />);
    expect(container.querySelector("[data-disclosure] > button code")!.textContent).toBe("path-to-regexp");
    expect(container.querySelector("[data-disclosure] > button")!.textContent).toContain("Unpatched path-to-regexp ReDoS in __proto__ *paths*");
  });

  // Approving a secret's finding lets the version run with the key in its code: said above its Approve, never on another (#102).
  it("says above a secret's Approve that the key is still to be rotated", () => {
    const approve = { org: "Meridian", send: async () => {} };
    render(<Finding finding={golden[2].results[0]} app="claims-portal" approve={approve} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve with a reason" }));
    expect(screen.getByText(S.approveSecret)).toBeDefined();
    cleanup();
    render(<Finding finding={blocking} app="claims-portal" approve={approve} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve with a reason" }));
    expect(screen.queryByText(S.approveSecret)).toBeNull();
  });

  // A caret under the whole line points at nothing: a secret's masked snippet, ····, has none, and a finding that
  // points into its line keeps its caret (#102).
  it("draws a caret only under part of a line, never under a masked secret alone", () => {
    const key = golden[2].results[0];
    const { container } = render(<Finding finding={key} app="claims-portal" />);
    expect(container.querySelector("pre")?.textContent).toBe("\u2022\u2022\u2022\u2022");
    cleanup();
    const { container: pointed } = render(<Finding finding={imported} app="claims-portal" />);
    expect(pointed.querySelector("pre")?.textContent).toMatch(/\n *\^/);
  });

  // A custom rule's finding whose rule points at a playbook (contracts/finding.md, canyon.playbook): one more step after
  // the fix, on the card and in the block an agent gets, in canyon check --ai's words and place. One with none says none.
  it("names the playbook its rule points at, after the fix", () => {
    const [custom] = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../contracts/testdata/finding/custom-playbook.sarif.json"), "utf8")) as { runs: [{ results: [FindingRead] }] }).runs[0].results;
    render(<Finding finding={custom} app="claims-portal" />);
    expect(screen.getByText("Then")).toBeDefined();
    expect(screen.getByText("Read the playbook How Meridian writes a service: canyon playbook service-conventions")).toBeDefined();
    expect(forAgent(custom, "claims-portal")).toContain("then:\n  Read the playbook How Meridian writes a service: canyon playbook service-conventions\n\ndo not:");
    cleanup();
    render(<Finding finding={blocking} app="claims-portal" />);
    expect(screen.queryByText("Then")).toBeNull();
    expect(forAgent(blocking, "claims-portal")).not.toContain("playbook");
  });

  // A finding an earlier review made, carried while its code is unchanged (contracts/finding.md, A blocking finding an
  // earlier review made stays while its code stands): a tag, the line under its problem, and the agent's block says
  // what to do, as canyon check --ai does. A finding not carried says none of it.
  it("says a carried finding was found in an earlier review", () => {
    const carried: FindingRead = { ...blocking, properties: { canyon: { ...blocking.properties.canyon, carried_from: "gr_7d3e8f2a91c04b56" } } };
    render(<Finding finding={carried} app="claims-portal" />);
    expect(screen.getByText("Found in an earlier review")).toBeDefined();
    expect(screen.getByText("Canyon's AI review found this in an earlier review. This review didn't mention it, but the code hasn't changed, so it still blocks until the code changes or someone approves it.")).toBeDefined();
    expect(forAgent(carried, "claims-portal")).toContain("earlier review:\n  This was found in an earlier review and this review didn't report it.\n" +
      "  The code hasn't changed, so it still blocks: change the code so the rule\n  holds, or ask for an approval. Don't wait for another review to drop it.\n");
    cleanup();
    render(<Finding finding={blocking} app="claims-portal" />);
    expect(screen.queryByText("Found in an earlier review")).toBeNull();
    expect(forAgent(blocking, "claims-portal")).not.toContain("earlier review");
  });

  // A finding no Canyon policy covers keeps the tool's rule under sarif.<tool>: the block an agent gets reads
  // its title, then the tool's own rule under found by, never sarif.semgrep.… as if it were Canyon's (QA round 5).
  it("copies a finding no policy covers by its title and the tool's rule", () => {
    expect(forAgent(imported, "claims-portal").split("\n").slice(2, 4)).toEqual([
      "MEDIUM User input from the q search parameter reaches db.claims.search unvalidated",
      "found by: semgrep's rule typescript.nextjs.unvalidated-search-param"]);
  });

  // A tool's finding a policy covers reads as --ai's head reads it: the Canyon rule, then the tool's rule under
  // found by, never secrets.client-bundle.gitleaks.… (QA round 7); Canyon's own finding is its rule.
  it("copies a tool's finding by its Canyon rule and the tool's rule", () => {
    const key = { ...golden[2].results[0], tool: "sarif/gitleaks" };
    expect(forAgent(key, "claims-portal").split("\n").slice(2, 5)).toEqual([
      "CRITICAL secrets.client-bundle", "found by: gitleaks's rule stripe-access-token", "blocks: yes"]);
    expect(forAgent({ ...advisory, tool: "canyon-review" }, "claims-portal").split("\n")[2]).toBe("HIGH auth.unauthenticated-route");
  });

  // A check that couldn't finish is a short row, never a code finding: no severity, no file and line, no code
  // block; why, fix, and its digest behind Details. It still blocks, and a person can still approve it.
  it("draws a check that couldn't finish as a short row", () => {
    const unread: FindingRead = { ...blocking, ruleId: "gate.unreadable", properties: { canyon: { ...blocking.properties.canyon, severity: "high", title: "Canyon could not check this package with trivy",
      problem: "trivy did not finish in time.", fix: "Review it again." } },
      locations: [{ physicalLocation: { artifactLocation: { uri: "Gemfile" }, region: { startLine: 1, startColumn: 1, snippet: { text: "tree sha256:f832eb" } } } }] };
    const { container } = render(<Finding finding={unread} app="orders-api" approve={{ org: "Meridian", send: async () => {} }} />);
    expect(screen.getByText("couldn't finish")).toBeDefined();
    expect(screen.queryByText("High")).toBeNull();
    expect(container.querySelector("pre")).toBeNull();
    expect(screen.getByText("trivy did not finish in time.")).toBeDefined();
    expect(screen.getByText("Details").closest("[data-disclosure]")?.textContent).toContain("Gemfile · tree sha256:f832eb");
    expect(screen.getByRole("button", { name: "Approve with a reason" })).toBeDefined();
  });

  it("names an imported finding's tool and rule, and shows where it is and the code it flags, never the tool's own context", () => {
    // A tool's own context region is never read; Canyon shows the snippet it read from the package (contracts/finding.md).
    const { physicalLocation } = imported.locations[0];
    const carrying = { ...imported, locations: [{ physicalLocation: { ...physicalLocation, contextRegion: { snippet: { text: context } } } }] } as unknown as FindingRead;
    const { container } = render(<Finding finding={carrying} app="claims-portal" />);
    expect(screen.getByText("Found by semgrep · rule typescript.nextjs.unvalidated-search-param")).toBeDefined();
    expect(screen.getByText("apps/web/src/app/api/claims/route.ts:8")).toBeDefined();
    expect(container.querySelector("pre")?.textContent).toContain('await db.claims.search(req.nextUrl.searchParams.get("q") ?? "")');
    expect(container.textContent).not.toContain(context);
  });

  // A card names what found it, from the run read's tool, in the words the review list uses (the test cluster
  // audit: an AI finding couldn't be told from a scanner's on the card itself).
  it("says which tool found it, by the name Guardrails › Scanners gives it", () => {
    for (const [tool, said] of [["canyon-review", "Found by AI review"], ["sarif/opengrep", "Found by Opengrep"], ["sarif/trivy", "Found by Trivy"], ["sarif/checkov", "Found by Checkov"], ["sarif/eslint", "Found by ESLint"], ["sarif/gitleaks", "Found by Gitleaks"]] as const) {
      render(<Finding finding={{ ...blocking, tool }} app="claims-portal" />);
      expect(screen.getByText(said)).toBeDefined();
      cleanup();
    }
    render(<Finding finding={blocking} app="claims-portal" />);
    expect(screen.queryByText(/^Found by/)).toBeNull(); // a finding read from a log itself names no tool
  });

  // Why it matters and what to do, each under its own word, as the approved card reads.
  it("labels the problem Why and the fix Fix", () => {
    const { container } = render(<Finding finding={blocking} app="claims-portal" />);
    const terms = [...container.querySelectorAll("dt")].map((one) => one.textContent);
    expect(terms).toEqual(["Why", "Fix"]);
    expect(container.querySelectorAll("dd")[0]!.textContent).toBe(blocking.properties.canyon.problem);
    expect(container.querySelectorAll("dd")[1]!.textContent).toBe(blocking.properties.canyon.fix);
  });

  it("names no tool on a finding of Canyon's own", () => {
    const { container } = render(<Finding finding={blocking} app="claims-portal" />);
    expect(container.textContent).not.toContain(" · rule ");
  });

  it("copies the paste-ready block, with the end state and the wrong moves a blocking finding carries", async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    render(<Finding finding={blocking} app="claims-portal" />);
    copy();
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Copied");
    expect(writeText).toHaveBeenCalledWith(
      `Fix this finding from Canyon's review of claims-portal:

HIGH auth.unauthenticated-route
blocks: yes
apps/web/src/app/api/admin/policies/route.ts:8 — ${blocking.properties.canyon.problem}

${blocking.properties.canyon.fix}

required end state:
  /api/admin/policies answers only a request that carries a session: the middleware matcher covers it, or the handler returns before anything else when the session cookie is missing.

do not:
  - check a query parameter or header the caller sets instead of the session cookie
  - move the handler's logic to another route outside the matcher
  - add an ignore comment or suppression pragma
  Each of these produces the same finding on the next run.

Then run: canyon check
This runs the identical gate without deploying. It takes about 15 seconds.
If it prints RESULT: PASSED, run: canyon deploy

If canyon check still prints RESULT: BLOCKED after two full rounds of fixes,
stop and show the user the remaining findings. Do not keep looping.
`);
  });

  it("copies an advisory finding as one that does not block, with no wrong moves to avoid", async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    render(<Finding finding={advisory} app="claims-portal" />);
    fireEvent.click(screen.getByRole("button", { expanded: false })); // it doesn't block: open its fold first
    copy();
    await screen.findByRole("status");
    expect(writeText).toHaveBeenCalledWith(
      `Fix this finding from Canyon's review of claims-portal:

HIGH auth.unauthenticated-route
blocks: no
apps/web/src/app/api/admin/policies/route.ts:8 — ${advisory.properties.canyon.problem}

${advisory.properties.canyon.fix}

required end state:
  Not required: it's a warning.

Then run: canyon check
This runs the identical gate without deploying. It takes about 15 seconds.
If it prints RESULT: PASSED, run: canyon deploy

If canyon check still prints RESULT: BLOCKED after two full rounds of fixes,
stop and show the user the remaining findings. Do not keep looping.
`);
  });

  it("says the copy failed when the browser refuses, and never that it copied", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    render(<Finding finding={blocking} app="claims-portal" />);
    copy();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't copy. The browser did not allow it.");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says the copy failed on a host with no clipboard at all", async () => {
    render(<Finding finding={blocking} app="claims-portal" />);
    copy();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't copy. The browser did not allow it.");
  });

  // The one way to approve is on the finding's own card, and it approves that finding alone, with an
  // expiry that starts 30 days out (design/specs/screens.md, The approval).
  it("approves a blocking finding from its own card, with 30 days filled in", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-25T12:00:00Z"));
    const sent: unknown[] = [];
    render(<Finding finding={blocking} app="claims-portal" approve={{ org: "Meridian", send: async (body) => { sent.push(body); } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve with a reason" }));
    expect((screen.getByLabelText("Approval expires") as HTMLInputElement).value).toBe("2026-10-25");
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "  a test key  " } });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await vi.waitFor(() => expect(sent).toEqual([{ reason: "a test key", expires_at: "2026-10-25T23:59:59Z" }]));
    vi.useRealTimers();
  });

  // The picked day counts whole, and the server takes 90 days at most (contracts/routes.md, the approve row): the last day
  // offered, to its last second, is one it takes at any time of day, and the day after it never is.
  it("ends an approval with the picked day, inside the server's 90 days whatever the time", () => {
    for (const now of ["2026-09-25T00:00:00Z", "2026-09-25T12:00:00Z", "2026-09-25T23:59:58Z"]) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(now));
      render(<Finding finding={blocking} app="claims-portal" approve={{ org: "Meridian", send: async () => {} }} />);
      fireEvent.click(screen.getByRole("button", { name: "Approve with a reason" }));
      const field = screen.getByLabelText("Approval expires") as HTMLInputElement;
      const limit = Date.parse(now) + 90 * 86_400_000;
      expect(field.max).toBe("2026-12-23");
      expect(Date.parse(`${field.max}T23:59:59Z`)).toBeLessThanOrEqual(limit);
      expect(Date.parse("2026-12-24T23:59:59Z")).toBeGreaterThan(limit);
      cleanup();
      vi.useRealTimers();
    }
  });

  it("refuses a date outside them where it is typed, in words, and sends nothing", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-25T12:00:00Z"));
    const send = vi.fn(async () => {});
    render(<Finding finding={blocking} app="claims-portal" approve={{ org: "Meridian", send }} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve with a reason" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "a test key" } });
    for (const date of ["2026-09-25", "2026-12-24", "2030-01-01"]) {
      fireEvent.change(screen.getByLabelText("Approval expires"), { target: { value: date } });
      expect(screen.getByText("Pick a date from 26 Sept to 23 Dec."), date).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    }
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Approval expires"), { target: { value: "2026-12-23" } });
    expect(screen.queryByText(/^Pick a date/)).toBeNull();
    vi.useRealTimers();
  });

  it("says what an approval covers, to when, and that it stands if the problem comes back", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-25T12:00:00Z"));
    render(<Finding finding={blocking} app="claims-portal" approve={{ org: "Meridian", send: async () => {} }} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve with a reason" }));
    expect(screen.getByText("Covers this problem in every version of the app until the end of 25 Oct (UTC), production included, even if it's fixed and comes back.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Approval expires"), { target: { value: "2026-11-01" } });
    expect(screen.getByText(/until the end of 1 Nov \(UTC\)/)).toBeDefined();
    vi.useRealTimers();
  });

  it("offers no approval on an advisory finding, an approved one, or a card shown without it", () => {
    const approved: FindingRead = { ...blocking, approval: { reason: "r", expires_at: "2026-10-07T00:00:00Z", approved_by: { kind: "person", subject: "dana", display: "Dana" } } };
    for (const [one, approve] of [[advisory, true], [approved, true], [blocking, false]] as const) {
      render(<Finding finding={one} app="claims-portal" approve={approve ? { org: "Meridian", send: async () => {} } : undefined} />);
      expect(screen.queryByRole("button", { name: "Approve with a reason" })).toBeNull();
      cleanup();
    }
  });

  // An entry of several findings carries the highest severity among them, as the CLI's does (cli.md §3.3; #2013).
  it("an entry's card and its copy carry the highest severity of its findings", async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    const medium = { ...blocking, properties: { canyon: { ...blocking.properties.canyon, severity: "medium" as const } } };
    render(<Finding finding={medium} also={[{ ...blocking, properties: { canyon: { ...blocking.properties.canyon, severity: "critical" as const } } }]} app="claims-portal" />);
    expect(screen.getByText("Critical")).toBeDefined();
    copy();
    await screen.findByRole("status");
    expect(String((writeText.mock.calls[0] as unknown[])[0]).split("\n")[2]).toMatch(/^CRITICAL /);
  });

  // D1: a run every blocking finding of which carries an approval reads approved, never blocked or clean.
  it("a run whose every blocking finding is approved reads approved, by whom and until when", () => {
    vi.setSystemTime("2026-12-15T12:00:00Z"); // a date of this year is written without its year
    const by = (display: string, until: string) => ({ reason: "r", expires_at: until, approved_by: { kind: "person" as const, subject: display, display } });
    const run = (findings: FindingRead[]): RunRead => ({ id: "gr_8f2a", package: "pkg_9e40", state: "blocked", blocking: findings.filter((one) => one.properties.canyon.blocks).length, warnings: 0, findings });
    expect(verdict(run([advisory, { ...blocking, approval: by("Dana Whitfield", "2026-10-07T00:00:00Z") }]))).toBe("! Approved — 1 blocking finding, approved by Dana Whitfield until 7 Oct");
    const second = { ...blocking, entry: 1, properties: { canyon: { ...blocking.properties.canyon } } }; // another problem: its own entry
    expect(verdict(run([{ ...blocking, approval: by("Dana", "2026-10-07T00:00:00Z") }, { ...second, approval: by("Sam", "2026-11-01T00:00:00Z") }]))).toBe("! Approved — 2 blocking findings, each approved");
    expect(verdict(run([{ ...blocking, approval: by("Dana", "2026-10-07T00:00:00Z") }, second]))).toBe("✗ Blocked — 2 blocking findings");
    // The demo's session has no display: nobody signed in, never the subject as a name (#2696).
    const anonymous = { reason: "r", expires_at: "2026-10-07T00:00:00Z", approved_by: { kind: "person" as const, subject: "anonymous", display: "" } };
    expect(verdict(run([{ ...blocking, approval: anonymous }]))).toBe("! Approved — 1 blocking finding, approved by someone not signed in until 7 Oct");
  });
});

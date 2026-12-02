import { useRef, useState, type ReactNode } from "react";
import { said, type Finding as FindingRead, type PlaybookRef } from "../api";
import { S } from "../strings";
import { actorName } from "./Actor";
import { Button } from "./Button";
import { Chip } from "./Chip";
import { Disclosure } from "./Disclosure";
import { Icon } from "./Icon";
import { Titled } from "./Markdown";
import { Pill } from "./StatusPill";
import { shortDate } from "./Verdict";

// A producer in the words a person reads, the CLI's words (cli.md §3.1: plain names): the reviewer
// is the AI review, the custom-rules agent is the custom rules, Canyon's own scanners say so, and a
// tool is the tool — trivy finds more than dependencies, so it is never renamed for one of them.
// Each tool is named as Guardrails › Scanners names it (#329), one name everywhere.
const PLAIN: Record<string, string> = { "canyon-review": "AI review", "custom-rules": "custom rules", "canyon/scanners": "Canyon's scanners" };
const TOOL: Record<string, string> = { trivy: "Trivy", opengrep: "Opengrep", eslint: "ESLint", grype: "Grype", checkov: "Checkov", gitleaks: "Gitleaks" };
const toolName = (tool: string) => TOOL[tool] ?? tool;
export const plainName = (producer: string) => PLAIN[producer] ?? toolName(producer.startsWith("sarif/") ? producer.slice("sarif/".length) : producer);

const FIELD = "rounded-lg border border-border bg-surface px-2.5 py-1.5 text-base";
const LABEL = "mb-1 text-md font-medium text-text-dim"; // sentence case, as every form's label (#102)
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
// An approval ends with the day picked, UTC, as every screen says its date; the server takes one at most 90 days ahead
// (contracts/routes.md, the approve row), so the last day whose end it takes at any time of day is the 89th.
const LAST = 89;
const onDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export type ApproveBody = { reason: string; expires_at: string };
// One dependency's blocking findings, approved together (design/specs/screens.md, The approval).
export type Group = { name: string; version: string; tool: string; titles: string[] };

// The approval of one blocking finding, or of one dependency's together, under its card, or of a package only the built
// app holds under its go-live check (design/specs/screens.md, The approval): a reason, an expiry that starts 30 days out,
// and who will see it. id names its fields apart from every other form's: a finding's fingerprint, or the package's.
export function ApproveForm({ id: of, group, org, secret = false, send, close }: { id: string; group?: Group; org: string; secret?: boolean; send: (body: ApproveBody) => Promise<void>; close: () => void }) {
  const [reason, setReason] = useState("");
  const [expires, setExpires] = useState(day(30));
  const [failure, setFailure] = useState<string | null>(null);
  const sending = useRef(false);
  const submit = async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      await send({ reason: reason.trim(), expires_at: `${expires}T23:59:59Z` });
    } catch (err) {
      setFailure(said(err));
    }
    sending.current = false;
  };
  const id = `${group === undefined ? "" : "all-"}${of}`;
  const outside = expires < day(1) || expires > day(LAST); // ISO dates, so their order is the calendar's
  const approve = group === undefined ? "Approve" : `Approve all ${group.titles.length}`;
  return (
    <div className="mt-3 flex w-full flex-col gap-1.5">
      {group !== undefined && (
        <>
          <p className="text-base text-text-dim">{`Approves these ${group.titles.length} blocking findings of ${group.name} ${group.version}, found by ${plainName(group.tool)}:`}</p>
          <ul className="mb-1 list-disc pl-5 text-md text-text-dim">{group.titles.map((title, at) => <li key={at}>{title}</li>)}</ul>
        </>
      )}
      <label className={LABEL} htmlFor={`reason-${id}`}>Reason</label>
      <textarea id={`reason-${id}`} className={FIELD} maxLength={1024} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
      <label className={LABEL} htmlFor={`expires-${id}`}>Approval expires</label>
      <input id={`expires-${id}`} className={FIELD} type="date" min={day(1)} max={day(LAST)} value={expires} onChange={(event) => setExpires(event.target.value)} />
      {expires !== "" && (outside
        ? <p role="alert" className="text-md text-critical">{S.approveDates.replace("<first>", onDay(day(1))).replace("<last>", onDay(day(LAST)))}</p>
        : <p className="text-md text-text-dim">{(group === undefined ? S.approveCovers : S.approveCoversAll).replace("<date>", onDay(expires))}</p>)}
      <p className="text-md text-text-dim">{`After that date the ${group === undefined ? "problem comes" : "problems come"} back in the checklist.`}</p>
      <p className="text-md text-text-dim">{`Attributed to you · in the audit, visible to every ${org} admin`}</p>
      {failure !== null && <p className="text-base text-critical">{failure}</p>}
      {secret && <p className="text-md text-amber">{S.approveSecret}</p>}
      <span className="mt-1 flex flex-wrap items-start gap-2">
        {reason.trim() === "" ? <Button disabled reason="Needs a reason">{approve}</Button>
          : expires === "" || outside ? <Button disabled reason="Needs an expiry date">{approve}</Button>
          : <Button variant="primary" onClick={() => void submit()}>{approve}</Button>}
        <Button variant="ghost" onClick={close}>Cancel</Button>
      </span>
    </div>
  );
}

// imported is the tool and its own rule of a finding no Canyon policy covers, whose rule id is
// sarif.<tool>.<its rule> (contracts/finding.md, In: external SARIF); undefined for any other.
function imported(ruleId: string): { tool: string; rule: string } | undefined {
  const [space, tool, ...rule] = ruleId.split(".");
  return space === "sarif" && tool !== undefined && rule.length > 0 ? { tool, rule: rule.join(".") } : undefined;
}

// toolRule is a tool's finding's tool, its own rule and the policy its result is mapped to, <policy>.<tool>.<its
// rule>, with no policy where none covers it, sarif.<tool>.<its rule> (contracts/snapshot.md); undefined for Canyon's own.
function toolRule(finding: FindingRead): { tool: string; rule: string; policy?: string } | undefined {
  const from = imported(finding.ruleId);
  if (from !== undefined) return from;
  const tool = finding.tool?.startsWith("sarif/") ? finding.tool.slice("sarif/".length) : undefined;
  const at = tool === undefined ? -1 : finding.ruleId.indexOf(`.${tool}.`);
  return tool === undefined || at < 0 ? undefined : { tool, rule: finding.ruleId.slice(at + tool.length + 2), policy: finding.ruleId.slice(0, at) };
}
const rulesOf = (entry: FindingRead[]) => entry.map(toolRule).filter((one) => one !== undefined);

// named is an entry as --ai's head names it (cli.md §5.3): the Canyon rule its results are mapped to, or its
// title when no policy covers it, then every tool's rule that found it under found by, once each. Canyon's own
// finding is its rule.
function named(entry: FindingRead[]): string {
  const [first] = entry as [FindingRead];
  const from = toolRule(first);
  if (from === undefined) return first.ruleId;
  const credits = [...new Set(rulesOf(entry).map(({ tool, rule }) => `${tool}'s rule ${rule}`))];
  return `${from.policy ?? first.properties.canyon.title}\nfound by: ${credits.join(", ")}`;
}

// foundBy is an entry's found-by line when several of its tools' rules found it (cli.md §3.3): the tools in order,
// and how many of their rules agreed — `Found by Opengrep (2 rules)`, `Found by ESLint and Opengrep (3 rules)`.
function foundBy(entry: FindingRead[]): string {
  const rules = rulesOf(entry);
  const tools = [...new Set(rules.map((one) => toolName(one.tool)))];
  const agreed = new Set(rules.map((one) => `${one.tool}\u0000${one.rule}`)).size;
  return `Found by ${tools.length > 1 ? `${tools.slice(0, -1).join(", ")} and ${tools.at(-1)}` : tools[0]}${agreed > 1 ? ` (${agreed} rules)` : ""}`;
}

// The block a person pastes into their coding agent (design/specs/screens.md, "Copy for your
// agent"). Whether it blocks, the end state, the wrong moves and the steps after the fix are
// printed as `canyon check --ai` prints them (cli/ai.go), so an agent gets one instruction and
// never less from the browser than from the command line for the same finding.
export function forAgent(finding: FindingRead, app: string, also: FindingRead[] = []): string {
  const { blocks, problem, fix, required_end_state, do_not, carried_from, playbook } = finding.properties.canyon;
  const severity = highest([finding, ...also]);
  const { artifactLocation, region } = finding.locations[0].physicalLocation;
  const parts = [
    `Fix this finding from Canyon's review of ${app}:`,
    `${severity.toUpperCase()} ${named([finding, ...also])}\nblocks: ${blocks ? "yes" : "no"}\n${artifactLocation.uri}:${region.startLine} — ${problem}`,
    fix,
  ];
  if (carried_from !== undefined) parts.push(`earlier review:\n  ${CARRIED_FOR_AGENT.split("\n").join("\n  ")}`);
  const end = blocks ? required_end_state : "Not required: it's a warning.";
  if (end !== undefined) parts.push(`required end state:\n  ${end.split("\n").join("\n  ")}`);
  if (playbook !== undefined) parts.push(`then:\n  ${playbookStep(playbook)}`);
  if (blocks && do_not !== undefined) parts.push(`do not:\n${do_not.map((move) => `  - ${move}\n`).join("")}  Each of these produces the same finding on the next run.`);
  parts.push(AFTER);
  return `${parts.join("\n\n")}\n`;
}

// A finding an earlier review made, carried while its code is unchanged (contracts/finding.md, A blocking finding an
// earlier review made stays while its code stands; EXPERIENCE.md D5): its tag, the line under its problem, and what
// the agent's block says, as canyon check --ai says it (cli/ai.go).
export const CARRIED = "Found in an earlier review";
export const CARRIED_WHY = "Canyon's AI review found this in an earlier review. This review didn't mention it, but the code hasn't changed, so it still blocks until the code changes or someone approves it.";
const CARRIED_FOR_AGENT = "This was found in an earlier review and this review didn't report it.\n" +
  "The code hasn't changed, so it still blocks: change the code so the rule\n" +
  "holds, or ask for an approval. Don't wait for another review to drop it.";

// playbookStep is a finding's step after its fix where its custom rule points at a playbook, as canyon check --ai
// prints it (contracts/finding.md, canyon.playbook; EXPERIENCE.md D5).
export const playbookStep = (playbook: PlaybookRef) => S.playbookStep.replace("<name>", playbook.name).replace("<slug>", playbook.slug);

export const AFTER = "Then run: canyon check\n" +
  "This runs the identical gate without deploying. It takes about 15 seconds.\n" +
  "If it prints RESULT: PASSED, run: canyon deploy\n" +
  "\n" +
  "If canyon check still prints RESULT: BLOCKED after two full rounds of fixes,\n" +
  "stop and show the user the remaining findings. Do not keep looping.";

// Why a finding doesn't block, in the words of the rule that decides it (#366; gate/finding's Blocks): only a High or
// Critical finding of a blocking rule blocks, and never one of checkov's Dockerfile checks, since Canyon builds from none.
// So a Medium or Low one never blocks, and a High or Critical one that doesn't is its rule's choice: the org set the rule to
// Warn, the rule named and linked to its row on Rules for every member, who reads Guardrails (#396; the second pass).
const DOCKERFILE = ["iac.misconfig.checkov.CKV_DOCKER_", "iac.misconfig.checkov.CKV2_DOCKER_"];
export function WarnsOnly({ ruleId, policy, name, severity }: { ruleId: string; policy: string; name?: string; severity: string }) {
  const link = (words: string) => <a className="text-link no-underline hover:underline" href={`#/guardrails/rules?rule=${encodeURIComponent(policy)}`}>{words}</a>;
  const [before, after] = name === undefined ? S.warnsSetThis.split("this rule") : S.warnsSet.split("<rule>");
  const why = severity !== "high" && severity !== "critical" ? <>{S.warnsLow}</>
    : DOCKERFILE.some((prefix) => ruleId.startsWith(prefix)) ? <>{S.warnsDockerfile}</>
    : <>{before}{link(name ?? "this rule")}{after}</>;
  return <p className="mt-1 pl-5 text-md text-text-dim">{why}</p>;
}

// A finding's severity on a folded card: bars and the word, quiet, since a warning's severity decides nothing (the second pass).
export function Severity({ of }: { of: string }) {
  return <span className="inline-flex shrink-0 items-center gap-1 text-md text-text-dim">{(["critical", "high", "medium", "low"] as const).includes(of as "low") && <Icon name={of as "low"} size={14} />}{capital(of)}</span>;
}

// A folded card's head (the second pass, 2026-12-02): Warning as an amber pill, the severity quiet, then the title on one
// line, cut short with the whole of it on hover, and where it is.
export function QuietHead({ severity, title, where: at }: { severity: string; title: ReactNode; where: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Pill icon="alert" tone="amber">{S.warning}</Pill>
      <Severity of={severity} />
      <span className="min-w-0 flex-1 truncate text-base font-semibold">{title}</span>
      <span className="max-w-[30%] shrink-0 truncate font-mono text-sm text-text-faint" title={at}>{at}</span>
    </div>
  );
}

// A card that doesn't block folds to its head, one line, its reason under it, and opens on a click (#366); one that blocks
// stays open.
export function Folded({ quiet, head, reason, children }: { quiet: boolean; head: ReactNode; reason?: ReactNode; children: ReactNode }) {
  if (!quiet) return <>{head}{children}</>;
  return <Disclosure summary={head} lead={reason}>{children}</Disclosure>;
}

// The rule a finding is judged by, as Rules names it: a tool's result its policy, an imported one sarif.<tool>.
export const policyOf = (finding: FindingRead) => { const from = toolRule(finding); return from === undefined ? finding.ruleId : from.policy ?? `sarif.${from.tool}`; };

// One finding as the gate wrote it: its severity, whether it stops production, where it is, and
// the two paragraphs. Whether it blocks is the finding's own field — read, never worked out here
// from the severity (D6: the display cannot fail open). Approved is the finding's own field too: it
// stays on screen with a name, a date and a reason, and is never the word for resolved (screens.md).
// approve is given for a blocking finding of the newest run a person may still approve: its card
// carries the way to approve this entry and no other. also is the rest of its entry, the same Canyon rule on
// the same line found by other tools' rules (contracts/finding.md, One problem, one entry): one card, approved
// once every finding of it is. A dependency's findings are one DependencyCard instead.
// atProduction: the finding blocks before production (the run read's blocks_production), so a finding that
// does not block preview still blocks the promotion, and its card says both.
export function Finding({ finding, also = [], app, approve, atProduction = false, copies = true }: {
  finding: FindingRead; also?: FindingRead[]; app: string; approve?: { org: string; send: (body: ApproveBody) => Promise<void> }; atProduction?: boolean;
  copies?: boolean; // whether the reader deploys, so has an agent to copy the fix for: a responder off the team doesn't (#102)
}) {
  const { copy, copied } = useCopy(() => forAgent(finding, app, also));
  const [approving, setApproving] = useState(false);
  const { blocks, title, problem, fix, carried_from } = finding.properties.canyon;
  const severity = highest([finding, ...also]); // an entry's is the highest of its findings', as the CLI's (cli.md §3.3)
  const approval = also.every((other) => other.approval !== undefined) ? finding.approval : undefined;
  const { artifactLocation, region } = finding.locations[0].physicalLocation;
  const from = imported(finding.ruleId); // its snippet is the mask
  const [line = "", ...rest] = region.snippet.text.split("\n");
  // A masked or windowed snippet carries its own caret column (contracts/finding.md, canyon.shown).
  const start = finding.properties.canyon.shown?.startColumn ?? region.startColumn;
  const caret = Math.max(0, Math.min(start - 1, line.length));
  // A caret under the whole line points at nothing, a masked secret's ···· among them: it is drawn only under part of a line (#102).
  const end = finding.properties.canyon.shown?.endColumn ?? (region.endLine === undefined || region.endLine === region.startLine ? region.endColumn ?? line.length + 1 : line.length + 1);
  const pointed = !(caret === 0 && end - 1 >= line.length);
  // A secret's finding is named by where it is, and its scanner's sentence, its title, is its Why: the tool's own words
  // after it repeat what the card already says (#102). The block an agent copies keeps them all.
  const secret = finding.properties.canyon.secret_name !== undefined;
  const heading = secret ? S.secretIn.replace("<file>", () => artifactLocation.uri.split("/").pop() ?? artifactLocation.uri).replace("<line>", () => String(region.startLine)) : title;
  // A check that couldn't finish is no finding in the code (contracts/finding.md, gate.unreadable): it has
  // no severity to weigh and no line to point at, so it is a short row, its digest behind Details.
  const unread = finding.ruleId === "gate.unreadable";
  // What doesn't block, nobody approved and stops nothing: folded to its head, its severity neutral, and why it warns (#366).
  const quiet = approval === undefined && !unread && !blocks && !atProduction;
  const head = quiet ? <QuietHead severity={severity} title={<span title={heading}>{secret ? heading : <Titled text={heading} />}</span>} where={`${artifactLocation.uri}:${region.startLine}`} /> : (
    <div className="flex flex-wrap items-baseline gap-2">
      {approval !== undefined
        ? <Chip tone="approved">{`approved by ${actorName(approval.approved_by)} until ${shortDate(approval.expires_at)}`}</Chip>
        : unread ? <Chip tone="blocks">couldn't finish</Chip>
        : blocks ? <Chip tone="blocks">blocks</Chip> : atProduction ? <Chip tone="blocks">{S.blocksLive}</Chip> : <Chip tone="advisory">{S.warning}</Chip>}
      {!unread && <Chip tone={severity}>{capital(severity)}</Chip>}
      {carried_from !== undefined && <Chip tone="advisory">{CARRIED}</Chip>}
      <span className="text-lg font-semibold wrap-anywhere">{secret ? heading : <Titled text={heading} />}</span>
    </div>
  );
  return (
    <article aria-label={heading} className={`mt-2.5 min-w-0 rounded-xl border border-border bg-surface px-3.5 py-3 ${unread ? "border-l-[3px] border-l-critical" : ""}`}>
      <Folded quiet={quiet} head={head} reason={<WarnsOnly ruleId={finding.ruleId} policy={policyOf(finding)} name={finding.properties.canyon.policy_name} severity={severity} />}>
      {/* the short chip, the sentence under it: a chip that can't wrap stretched a phone's page (#102) */}
      {approval === undefined && !unread && !blocks && atProduction && <p className="mt-1.5 text-md text-text-dim">{S.blocksAtProduction}</p>}
      {approval !== undefined && <p className="mt-1.5 text-base text-text-dim">{approval.reason}</p>}
      {also.length > 0 ? <p className="mt-1.5 text-base text-text-dim">{foundBy([finding, ...also])}</p>
        : from !== undefined ? <p className="mt-1.5 text-base text-text-dim">{`Found by ${toolName(from.tool)} · rule ${from.rule}`}</p>
        : finding.tool !== undefined && <p className="mt-1.5 text-base text-text-dim">{`Found by ${plainName(finding.tool)}`}</p>}
      {!unread && (
        <>
          {!quiet && <p className="mt-1.5 font-mono text-sm wrap-anywhere text-text-faint">{artifactLocation.uri}:{region.startLine}</p>}
          <pre className="mt-1.5 overflow-x-auto rounded-lg bg-surface-2 px-3 py-2 font-mono text-sm">
            {(pointed ? [line, `${" ".repeat(caret)}^`, ...rest] : [line, ...rest]).join("\n")}
          </pre>
        </>
      )}
      <dl className="mt-2.5 grid grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-base">
        <dt className="text-text-faint">Why</dt>
        <dd className="text-text-dim">{secret ? title : problem}{carried_from !== undefined && <span className="mt-1 block">{CARRIED_WHY}</span>}</dd>
        <dt className="text-text-faint">Fix</dt><dd className="text-text-dim">{fix}</dd>
        {finding.properties.canyon.playbook !== undefined && <><dt className="text-text-faint">Then</dt><dd className="text-text-dim">{playbookStep(finding.properties.canyon.playbook)}</dd></>}
      </dl>
      {unread && (
        <Disclosure className="mt-2" summaryClass="text-md text-text-faint" summary="Details">
          <p className="mt-1 font-mono text-sm break-all text-text-faint">{`${artifactLocation.uri} · ${region.snippet.text}`}</p>
        </Disclosure>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
        {copies && <Button size="sm" onClick={copy}>Copy for your agent</Button>}
        {approve !== undefined && (blocks || atProduction) && approval === undefined && !approving && <Button variant="secondary" size="sm" onClick={() => setApproving(true)}>Approve with a reason</Button>}
        {copied}
      </div>
      {approve !== undefined && approving && approval === undefined && (
        <ApproveForm id={finding.partialFingerprints["canyon/v1"]} org={approve.org} secret={secret} send={async (body) => { await approve.send(body); setApproving(false); }} close={() => setApproving(false)} />
      )}
      </Folded>
    </article>
  );
}

// The blocked headline's step for whoever fixes it (#102): every open blocking finding's block for their coding agent, one
// after the other, as each card's Copy for your agent gives it.
export function CopyFix({ app, findings }: { app: string; findings: FindingRead[] }) {
  const { copy, copied } = useCopy(() => findings.map((one) => forAgent(one, app)).join("\n---\n\n"));
  if (findings.length === 0) return null;
  return <span className="inline-flex flex-wrap items-center gap-2"><Button variant="primary" onClick={copy}>{S.copyFix}</Button>{copied}</span>;
}

// useCopy copies what text gives to the clipboard on copy, and copied says how that went for two
// seconds. navigator.clipboard is absent outside a secure context, a plain-http host: that is a failure too.
export function useCopy(text: () => string) {
  const [state, setState] = useState<"yes" | "no" | null>(null);
  const copy = () => {
    Promise.resolve().then(() => navigator.clipboard.writeText(text())).then(
      () => { setState("yes"); setTimeout(() => setState(null), 2000); },
      () => setState("no"),
    );
  };
  const copied = state === "yes" ? <span role="status" className="text-md text-ok">Copied</span>
    : state === "no" ? <span role="alert" className="text-md text-critical">Couldn't copy. The browser did not allow it.</span> : null;
  return { copy, copied };
}

// where is a dependency finding's one line in place of its snippet, a lockfile entry hidden whole
// (design/specs/screens.md, The approval): its file and line, and the dependency.
export const where = (finding: FindingRead) => {
  const { artifactLocation, region } = finding.locations[0].physicalLocation;
  return `${artifactLocation.uri}:${region.startLine} · ${finding.dependency!.name} ${finding.dependency!.version}`;
};

// Advisory is a dependency finding's row in trivy's fields: its vulnerability, linked when the run read
// carries its https link, its severity and the versions that fix it — never trivy's message as a paragraph.
export function Advisory({ finding }: { finding: FindingRead }) {
  const { vulnerability, link, fixed } = finding.dependency!;
  const id = vulnerability ?? finding.ruleId;
  const { severity } = finding.properties.canyon;
  return (
    <>
      {link === undefined ? id : <a className="text-link no-underline hover:underline" href={link} target="_blank" rel="noopener noreferrer">{id}</a>}
      {` · ${capital(severity)} · ${fixed === undefined ? "no fixed version yet" : `fixed in ${fixed}`}`}
    </>
  );
}

export const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);
const SEVERITY = ["low", "medium", "high", "critical"];
// highest is the highest severity among an entry's findings: the one its card and its copy carry.
export const highest = (findings: FindingRead[]) => findings.map((one) => one.properties.canyon.severity).reduce((top, one) => (SEVERITY.indexOf(one) > SEVERITY.indexOf(top) ? one : top));
export const fileOf = (one: FindingRead) => one.locations[0].physicalLocation.artifactLocation.uri;

// The card's fix names the version that fixes them all, from the run read's fixed_in (cli.md §5.3's
// rule), and how many it fixes when some name no fix; with none, the first finding's own fix.
export function upgrade(findings: FindingRead[]): string {
  const [first] = findings as [FindingRead];
  const { name, fixed_in } = first.dependency!;
  if (fixed_in === undefined) return first.properties.canyon.fix;
  const n = findings.length;
  const k = findings.filter((one) => one.dependency?.fixed !== undefined).length;
  const fixes = n < 2 ? "" : k === n ? ` (fixes all ${n})` : ` (fixes ${k} of ${n}; ${n - k} with no fixed version yet)`;
  return `Upgrade ${name} to ${fixed_in}${fixes} and commit ${[...new Set(findings.map(fileOf))].join(", ")}.`;
}

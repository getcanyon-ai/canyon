import { useEffect, useRef, useState } from "react";
import { applyScanner, getCredential, getPolicies, getScannerData, removeCredential, said, setCredential, type Credential, type Policy, type PolicyState, type ScanDB, type ToolSettings } from "../api";
import { POLICY_STATE as WORD, S } from "../strings";
import { Actor } from "../ui/Actor";
import { Age } from "../ui/Age";
import { Button } from "../ui/Button";
import { Dial } from "../ui/Dial";
import { AskFirst } from "../ui/AskFirst";
import { SaveSection } from "../ui/SaveSection";
import { useUnsaved } from "../ui/Unsaved";
import { hashQuery } from "./query";

const LABEL = "mt-3 mb-1 block text-md font-semibold text-text-dim";
const FIELD = "max-w-[640px] rounded-lg border border-border bg-surface px-2.5 py-1.5 text-base";
const NOTE = "mt-1 max-w-[720px] text-md text-text-dim";
const CARD = "mt-1 rounded-xl border border-border bg-surface-2 px-3.5 py-3";
// A tool's row: what it is, then what its findings do and its Configure.
const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-6 gap-y-1.5 border-t border-border py-3.5 first:border-t-0 max-[1100px]:grid-cols-1";

// COMMUNITY is SIG's maintained fork of the community Opengrep rules, at a commit pinned here, and the
// folders of the three languages it adds: a rules repo an organisation may choose, never one Canyon
// ships (DECISIONS 2026-10-01, Commons Clause). The folders keep the repo's statistics YAML out.
const COMMUNITY = { repo: "https://github.com/Software-Improvement-Group/opengrep-community-rules", commit: "fd85cc8cdb2156123607afbe51005463f692389a", paths: ["java", "php", "ruby"] };

// The five tools Canyon runs through its executor and the settings each takes (contracts/routes.md, the policies
// row). Each is set up here; what its findings do is its rule's row on Rules, as every rule's is (#277).
type List = "skip_paths" | "frameworks" | "skip_checks";
const TOOLS: { id: string; name: string; about: string; lists: List[] }[] = [
  { id: "trivy", name: "Trivy", about: "Packages with known vulnerabilities, and misconfiguration", lists: ["skip_paths"] },
  { id: "opengrep", name: "Opengrep", about: "Injection, unsafe calls and other code patterns", lists: ["skip_paths"] },
  { id: "eslint", name: "ESLint", about: "Security rules for JavaScript and TypeScript", lists: ["skip_paths"] },
  { id: "grype", name: "Grype", about: "Packages with known vulnerabilities", lists: ["skip_paths"] },
  { id: "checkov", name: "Checkov", about: "Dockerfiles, Kubernetes and Terraform", lists: ["frameworks", "skip_checks", "skip_paths"] },
];
export const SCANNER_RULES = TOOLS.map((tool) => `sarif.${tool.id}`);
const LIST_LABEL: Record<List, string> = { skip_paths: "Paths to skip", frameworks: "What Checkov reads (frameworks)", skip_checks: "Checkov checks to skip, by id (such as CKV_AWS_20)" };
const TRIVY_SCANNERS = [["vuln", "Vulnerabilities"], ["misconfig", "Misconfiguration"], ["secret", "Secrets"]] as const;

// A list is typed one per line; blank lines are dropped, and an empty list is no key at all.
const lines = (text: string) => text.split("\n").map((one) => one.trim()).filter((one) => one !== "");

// Guardrails › Scanners, setup alone (#277): whether Canyon runs each tool on this host and its settings, saved
// together, and each scanner's data about to turn stale. The shapes and refusals are the server's.
// A member reads it (admin false, wave 2): each tool as words, and no read of the scanners' data, an admin's.
export function Scanners({ admin = true }: { admin?: boolean }) {
  const [rules, setRules] = useState<Policy[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const saved = (policy: Policy) => setRules((list) => list && (list.some((one) => one.id === policy.id) ? list.map((one) => (one.id === policy.id ? policy : one)) : [...list, policy]));
  useEffect(() => {
    let live = true;
    getPolicies().then((answer) => { if (live) setRules(answer.policies.filter((rule) => SCANNER_RULES.includes(rule.id))); }, (err: unknown) => { if (live) setFailure(said(err)); });
    return () => { live = false; };
  }, []);
  // A checklist row links a tool's rule as #/guardrails?rule=sarif.<tool>, and lands on its row once.
  const ready = rules !== null;
  useEffect(() => {
    const rule = new URLSearchParams(hashQuery()).get("rule");
    if (ready && rule !== null) document.getElementById(`rule-${rule}`)?.scrollIntoView();
  }, [ready]);
  return (
    <section aria-label="Scanners" className="grid gap-3">
      <p className={NOTE}>{S.scanners}</p>
      {admin && <ScannerData />}
      {failure !== null && <p className="text-base text-critical">{failure}</p>}
      {rules !== null && TOOLS.map((tool) => {
        const rule = rules.find((one) => one.id === `sarif.${tool.id}`);
        return admin ? <Tool key={tool.id} tool={tool} rule={rule} saved={saved} /> : <ToolRead key={tool.id} tool={tool} rule={rule} />;
      })}
    </section>
  );
}

// SCAN_DATA is each vulnerability database by the name a person knows it by, and the tool a review names (D5).
const SCAN_DATA: Record<string, [string, string]> = {
  "trivy": ["trivy's vulnerability data", "trivy"],
  "trivy-java": ["trivy's Java data", "trivy"],
  "grype": ["grype's vulnerability data", "grype"],
};

// staleWords is what an admin is told of a database that turns stale within a day of now, or is stale, as canyon
// status says it (D5; #2743): null for any other, one with no age and a tool this screen doesn't know.
export function staleWords(db: ScanDB, now: number): string | null {
  const names = SCAN_DATA[db.tool];
  const stale = db.stale_at === undefined ? NaN : Date.parse(db.stale_at);
  if (names === undefined || Number.isNaN(stale) || stale - now > DAY) return null;
  const said = (line: string) => line.replace("<data>", names[0]).replace("<tool>", names[1]);
  if (now >= stale) return said(S.scannerStale);
  const minutes = Math.round((stale - now) / 60_000);
  return said(S.scannerStaleSoon).replace("<left>", minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`);
}
const DAY = 24 * 60 * 60 * 1000;

// ScannerData warns an admin, first on Scanners, of each scanner's data about to turn stale or stale: a database
// more than 5 days old makes every review "could not check" with its tool (#2743). A read that fails says nothing,
// as an older host's does: the reviews themselves still say why they couldn't check.
function ScannerData() {
  const [dbs, setDbs] = useState<ScanDB[]>([]);
  useEffect(() => {
    let live = true;
    getScannerData().then((read) => { if (live) setDbs(read.databases ?? []); }, () => {});
    return () => { live = false; };
  }, []);
  const lines = dbs.map((db) => staleWords(db, Date.now())).filter((line): line is string => line !== null);
  if (lines.length === 0) return null;
  return (
    <section aria-label="Scanner data">
      {lines.map((line) => <p key={line} className="mt-1 text-md text-amber">{line}</p>)}
    </section>
  );
}

// ToolRead is a tool as a member reads it: what it does, where its findings are set, whether Canyon runs it and each of
// its settings, as words.
function ToolRead({ tool, rule }: { tool: (typeof TOOLS)[number]; rule?: Policy }) {
  const settings = rule?.settings ?? {};
  const set: [string, string[]][] = [
    ...(tool.id === "trivy" && settings.scanners !== undefined ? [["Check for", TRIVY_SCANNERS.filter(([key]) => settings.scanners!.includes(key)).map(([, word]) => word)] as [string, string[]]] : []),
    ...(settings.rules !== undefined ? [["Rules repo", [settings.rules.repo, settings.rules.commit, ...(settings.rules.paths ?? [])]] as [string, string[]]] : []),
    ...tool.lists.filter((key) => (settings[key] ?? []).length > 0).map((key) => [LIST_LABEL[key], settings[key]!] as [string, string[]]),
  ];
  return (
    <section aria-label={tool.name} className={ROW}>
      <span className="grid gap-0.5">
        <span className="text-base font-medium">{tool.name}</span>
        <span className="text-md text-text-dim">{tool.about}</span>
        <span className="text-md">{rule?.run === true ? `Canyon runs ${tool.name}` : S.scannerNotRun.replace("<tool>", tool.name)}</span>
        {set.map(([label, values]) => (
          <span key={label} className="text-md text-text-dim">{label}: {values.map((value, i) => <span key={value}>{i > 0 && ", "}<span className="font-mono text-sm text-text">{value}</span></span>)}</span>
        ))}
      </span>
      {rule !== undefined && <a className="self-start text-md text-link no-underline hover:underline" href={`#/guardrails/rules?rule=${encodeURIComponent(rule.id)}`}>{S.scannerOnRules.replace("<state>", WORD[rule.state])}</a>}
    </section>
  );
}

function Tool({ tool, rule, saved }: { tool: (typeof TOOLS)[number]; rule?: Policy; saved: (policy: Policy) => void }) {
  const settings = rule?.settings ?? {};
  // An added tool's findings change on Rules, as any rule's do. A tool not yet added has no row there, so what its
  // findings do rides with its own Save, which adds it.
  const [adding, setAdding] = useState<PolicyState>("off");
  const [run, setRun] = useState(rule?.run === true);
  const [scanners, setScanners] = useState<string[]>(settings.scanners ?? []);
  const [repo, setRepo] = useState(settings.rules?.repo ?? "");
  const [commit, setCommit] = useState(settings.rules?.commit ?? "");
  const [folders, setFolders] = useState((settings.rules?.paths ?? []).join("\n"));
  const [lists, setLists] = useState<Record<List, string>>({ skip_paths: "", frameworks: "", skip_checks: "", ...Object.fromEntries(tool.lists.map((key) => [key, (settings[key] ?? []).join("\n")])) });
  // A tool not yet added opens on its settings: there is nothing else to show.
  const [configuring, setConfiguring] = useState(rule === undefined);
  const id = (field: string) => `${tool.id}-${field}`;

  // Settings go whole: what the card holds replaces what was set, and nothing at all clears it. What was saved is
  // composed the same way, so the card differs from it only where a person changed something.
  const compose = (parts: { scanners: string[]; repo: string; commit: string; folders: string; lists: Record<List, string> }): ToolSettings => {
    const out: ToolSettings = {};
    if (tool.id === "trivy" && parts.scanners.length > 0) out.scanners = parts.scanners;
    if (tool.id === "opengrep" && (parts.repo.trim() !== "" || parts.commit.trim() !== "")) {
      out.rules = { repo: parts.repo.trim(), commit: parts.commit.trim(), ...(lines(parts.folders).length > 0 ? { paths: lines(parts.folders) } : {}) };
    }
    for (const key of tool.lists) if (lines(parts.lists[key]).length > 0) out[key] = lines(parts.lists[key]);
    return out;
  };
  const body = compose({ scanners, repo, commit, folders, lists });
  const stored = compose({ scanners: settings.scanners ?? [], repo: settings.rules?.repo ?? "", commit: settings.rules?.commit ?? "", folders: (settings.rules?.paths ?? []).join("\n"),
    lists: { skip_paths: "", frameworks: "", skip_checks: "", ...Object.fromEntries(tool.lists.map((key) => [key, (settings[key] ?? []).join("\n")])) } });
  // Its Save shows while the card differs from what is saved (D16): for a tool not yet added, once anything is chosen.
  const changed = rule === undefined ? adding !== "off" || run || JSON.stringify(body) !== "{}"
    : run !== (rule.run === true) || JSON.stringify(body) !== JSON.stringify(stored);
  // The answer is the rule as stored, and the card is redrawn from it.
  const save = () => applyScanner(`sarif.${tool.id}`, { ...(rule === undefined ? { state: adding } : {}), run, settings: body }).then((answer) => saved(answer.policy));

  // The settings stay folded until asked for (the redesign: "Settings go behind Configure").
  return (
    <section id={`rule-sarif.${tool.id}`} aria-label={tool.name} className={ROW}>
      <span className="grid gap-0.5">
        <span className="text-base font-medium">{tool.name}</span>
        <span className="text-md text-text-dim">{tool.about}</span>
      </span>
      <span className="flex flex-wrap items-center gap-3 self-start">
        {rule === undefined
          ? <Dial name={`${tool.name}'s findings`} value={adding} change={(state: PolicyState) => setAdding(state)} />
          : <a className="text-md text-link no-underline hover:underline" href={`#/guardrails/rules?rule=${encodeURIComponent(rule.id)}`}>{S.scannerOnRules.replace("<state>", WORD[rule.state])}</a>}
        <button type="button" aria-expanded={configuring} className="text-md font-medium text-link hover:underline aria-expanded:underline" onClick={() => setConfiguring(!configuring)}>Configure</button>
      </span>
      {configuring && <div className={`${CARD} col-span-full`}>
      <label className="flex items-center gap-2 text-base">
        <input type="checkbox" checked={run} onChange={(event) => setRun(event.target.checked)} />
        {`Canyon runs ${tool.name}`}
      </label>
      <p className={NOTE}>{S.runsWhile}</p>
      {tool.id === "trivy" && (
        <fieldset className="mt-3">
          <legend className="mb-1 block text-md font-semibold text-text-dim">Check for</legend>
          <span className="flex flex-wrap gap-3">
            {TRIVY_SCANNERS.map(([key, word]) => (
              <label key={key} className="flex items-center gap-1.5 text-base">
                <input type="checkbox" checked={scanners.includes(key)} onChange={(event) => setScanners(event.target.checked ? [...scanners, key] : scanners.filter((one) => one !== key))} />
                {word}
              </label>
            ))}
          </span>
          <p className={NOTE}>{S.trivyDefault}</p>
        </fieldset>
      )}
      {tool.id === "opengrep" && (
        <>
          <p className={NOTE}>{S.bundledRules}</p>
          <label className={LABEL} htmlFor={id("repo")}>Rules repo</label>
          <input id={id("repo")} className={`${FIELD} w-full`} value={repo} placeholder="https://github.com/your-org/rules" onChange={(event) => setRepo(event.target.value)} />
          <label className={LABEL} htmlFor={id("commit")}>Commit</label>
          <input id={id("commit")} className={`${FIELD} w-full font-mono`} value={commit} onChange={(event) => setCommit(event.target.value)} />
          <label className={LABEL} htmlFor={id("folders")}>Rules folders, one per line</label>
          <textarea id={id("folders")} className={`${FIELD} w-full font-mono`} rows={2} value={folders} onChange={(event) => setFolders(event.target.value)} />
          <p className={NOTE}>{S.rulesFolders}</p>
          <p className={NOTE}>{S.communityRules}</p>
          <Button size="sm" onClick={() => { setRepo(COMMUNITY.repo); setCommit(COMMUNITY.commit); setFolders(COMMUNITY.paths.join("\n")); }}>Use the community rules</Button>
        </>
      )}
      {tool.lists.map((key) => (
        <div key={key}>
          <label className={LABEL} htmlFor={id(key)}>{`${LIST_LABEL[key]}, one per line`}</label>
          <textarea id={id(key)} className={`${FIELD} w-full font-mono`} rows={2} value={lists[key]} onChange={(event) => setLists({ ...lists, [key]: event.target.value })} />
          {key === "skip_paths" && <p className={NOTE}>{S.skipBlinds}</p>}
        </div>
      ))}
      <SaveSection label={`Save ${tool.name}`} changed={changed} save={save} />
      {tool.id === "opengrep" && <OpengrepCredential repo={settings.rules?.repo} />}
      </div>}
    </section>
  );
}

// The credential for the saved rules repo, read on its own route: it says one is set, for which
// repo, by whom and when, never the username or the token. Read only while a repo is saved, and
// again whenever it changes, since an apply that changes the repo removes it.
function OpengrepCredential({ repo }: { repo?: string }) {
  const [credential, setRead] = useState<Credential | null | undefined>(undefined);
  const [failure, setFailure] = useState<string | null>(null);
  // A refused set or remove keeps the form and the button: it is said beside them, and cleared by the next try.
  const [refusal, setRefusal] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [token, setToken] = useState("");
  const sending = useRef(false);
  // The control that replaces the one just clicked takes the keyboard once the read lands.
  const moved = useRef(false);
  const remove = useRef<HTMLButtonElement>(null);
  const user = useRef<HTMLInputElement>(null);
  const read = () => getCredential().then(({ credential: answer }) => { setRead(answer); setFailure(null); }, (err: unknown) => setFailure(said(err)));
  // Removing it can't simply be put back, and a private repo can't be fetched without it, so it asks first (D16).
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = useRef(false); // a Cancel hands the keyboard back to Remove
  useEffect(() => {
    if (asking || !back.current) return;
    back.current = false;
    remove.current?.focus();
  }, [asking]);
  // What is typed and not saved asks before the page is left (D16).
  useUnsaved(username !== "" || token !== "");
  useEffect(() => { if (repo !== undefined) void read(); }, [repo]);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (credential ? remove : user).current?.focus();
  }, [credential]);

  const send = async (write: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setRefusal(null);
    setBusy(true);
    try {
      await write();
      setUsername("");
      setToken("");
      setAsking(false);
      moved.current = true;
      await read();
    } catch (err) {
      setRefusal(said(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  if (repo === undefined) return null;
  if (failure !== null) return <p className="mt-3 text-base text-critical">{failure}</p>;
  if (credential === undefined) return null;
  const refused = refusal !== null && <span className="text-base text-critical">{refusal}</span>;
  if (credential !== null) {
    return (
      <div className="mt-3">
        <span className="flex flex-wrap items-center gap-2 text-base">
          <span>{S.credentialSet.replace("<repo>", () => credential.repo)}</span>
          <span className="text-text-dim"><Actor actor={credential.set_by} /> · <Age at={credential.set_at} /></span>
          {!asking && <Button ref={remove} variant="ghost" size="sm" label="Remove the credential" onClick={() => { setRefusal(null); setAsking(true); }}>Remove</Button>}
        </span>
        {asking && (
          <AskFirst question={S.credentialRemoveAsk.replace("<repo>", () => credential.repo)} yes={S.credentialRemoveYes} danger busy={busy}
            onYes={() => void send(removeCredential)} onNo={() => { setAsking(false); setRefusal(null); back.current = true; }}>
            <p className="text-md">{S.credentialRemoveMeans}</p>
            {refused}
          </AskFirst>
        )}
      </div>
    );
  }
  return (
    <div className="mt-3">
      <p className={NOTE}>{S.credentialAsk}</p>
      <span className="mt-1.5 flex flex-wrap items-end gap-2">
        <span className="grid gap-1">
          <label className="text-md font-semibold text-text-dim" htmlFor="opengrep-username">Username</label>
          <input id="opengrep-username" ref={user} className={FIELD} autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} />
        </span>
        <span className="grid gap-1">
          <label className="text-md font-semibold text-text-dim" htmlFor="opengrep-token">Token</label>
          <input id="opengrep-token" type="password" className={FIELD} autoComplete="new-password" value={token} onChange={(event) => setToken(event.target.value)} />
        </span>
        {(username !== "" || token !== "") && <Button size="sm" onClick={() => void send(() => setCredential({ repo: repo ?? "", username, token }))}>Save credential</Button>}
        {refused}
      </span>
    </div>
  );
}
